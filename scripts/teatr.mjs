import {mkdir,readFile,writeFile,rm} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {resolve,dirname} from 'node:path';
import assert from 'node:assert/strict';
const dir=resolve(dirname(fileURLToPath(import.meta.url)),'../teatr');
const prefix='9202202';
const pageSize=100;
const clean=s=>String(s||'').replace(/<[^>]*>/g,' ').replace(/&nbsp;/g,' ').replace(/&amp;/g,'&').replace(/&quot;/g,'"').replace(/\s+/g,' ').trim();
const fold=s=>s.replace(/Ł/g,'L').replace(/ł/g,'l').normalize('NFD').replace(/[\u0300-\u036f]/g,'');
const compact=s=>s.toLowerCase().replace(/\s+/g,' ').trim();
const image=(x,shape)=>{
 const src=x.images?.[shape]?.[0]?.url;
 if(!src)return undefined;
 const u=new URL(src,'https://s.tvp.pl/');
 if(u.origin!=='https://s.tvp.pl'||u.username||u.password||u.search||u.hash||!u.pathname.startsWith('/images/'))return undefined;
 return u.href;
};
function card(x){
 const name=clean(x.title),year=Number(x.year),genres=['Teatr Telewizji',...(x.genres||[]).map(g=>clean(g.name)).filter(Boolean)];
 assert(name&&Number.isSafeInteger(x.id)&&x.id>0&&x.id<=99999999);
 const id=prefix+String(x.id).padStart(8,'0'),poster=image(x,'3x4'),background=image(x,'16x9');
 const m={id,type:'movie',name,poster:poster||background,posterShape:poster?'poster':'landscape',background,genres};
 if(year>0)m.releaseInfo=String(year);
 if(x.duration>0)m.runtime=Math.round(x.duration/60)+' min';
 const words=clean(x.lead).replace(/https?:\/\/\S+/gi,'').split(/\s+/);
 m.description=words[0]?words.slice(0,20).join(' ')+(words.length>20&&!/[.!?…]$/.test(words[19])?'…':''):[...genres,m.releaseInfo,m.runtime].filter(Boolean).join(' · ');
 return m;
}
async function page(offset){
 if(process.env.TEATR_FIXTURES)return JSON.parse(await readFile(resolve(process.env.TEATR_FIXTURES,offset?'b'+offset/100:'a0'),'utf8'));
 const response=await fetch('https://vod.tvp.pl/api/products/vods?lang=pl&platform=BROWSER&mainCategoryId%5B%5D=202&maxResults=100&firstResult='+offset,
   {redirect:'error',headers:{Accept:'application/json'},signal:AbortSignal.timeout(25000)});
 assert.equal(response.status,200);return response.json();
}
const metas=[],allIds=new Set();let total=0;
do{
 const d=await page(allIds.size);
 assert.equal(d.meta.firstResult,allIds.size);
 if(!total)total=d.meta.totalCount;
 assert(total>=100&&total<=5000&&d.meta.totalCount===total&&d.items.length>0&&d.items.length<=pageSize);
 for(const x of d.items){
  assert(x.mainCategory?.id===202&&!allIds.has(x.id));
  allIds.add(x.id);
  if(x.type==='VOD'&&x.payable===false&&!x.hidden&&!x.loginRequired&&!x.premium&&!x.isPaid)metas.push(card(x));
 }
}while(allIds.size<total);
assert(allIds.size===total&&metas.length>=100&&metas.every(m=>m.poster));
const titles=new Map();
for(const m of metas){
 const main=m.name.replace(/\s*\(\d{4}\)\s*$/,'');
 const aliases=new Set([m.name,main,fold(main),fold(m.name)]);
 for(const word of main.split(/[^\p{L}0-9]+/u)){
  if(word.length>=4&&/^\p{Lu}/u.test(word)){aliases.add(word);aliases.add(fold(word));}
 }
 for(const s of [...aliases])aliases.add(compact(s));
 for(const term of aliases){
  if(!term||/[\x00-\x1f<>:"/\\|?*#&%+]/.test(term)||Buffer.byteLength(term)>160)continue;
  if(!titles.has(term))titles.set(term,[]);
  titles.get(term).push(m);
 }
}
const payloads=new Map();
const put=(key,v)=>{
 const raw=JSON.stringify(v)+'\n';
 assert(!/externalUrl|chatgpt\.site|https:\/\/vod\.tvp\.pl|\.m3u8|\.mpd\b/i.test(raw));
 payloads.set(key,raw);
};
for(const m of metas)put('meta/movie/'+m.id+'.json',{meta:m});
const catalog='catalog/movie/teatr';
put(catalog+'.json',{metas:metas.slice(0,pageSize)});
for(let i=0;i<metas.length;i+=pageSize)put(catalog+'/skip='+i+'.json',{metas:metas.slice(i,i+pageSize)});
for(const n of [metas.length,Math.ceil(metas.length/pageSize)*pageSize])put(catalog+'/skip='+n+'.json',{metas:[]});
for(const [term,items] of titles)put(catalog+'/search='+term+'.json',{metas:items});
for(const sub of ['catalog','meta'])await rm(resolve(dir,sub),{recursive:true,force:true});
for(const [key,raw] of payloads){
 const dest=resolve(dir,key);await mkdir(dirname(dest),{recursive:true});await writeFile(dest,raw);
}
console.log('Teatr TVP',metas.length,'| hasła',titles.size,'| pliki',payloads.size);
