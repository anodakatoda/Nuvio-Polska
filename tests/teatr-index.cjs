const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const dir=path.join(__dirname,'..','teatr');
const value=file=>JSON.parse(fs.readFileSync(path.join(dir,file),'utf8'));
const m=value('manifest.json'),prefix=m.idPrefixes[0],ids=new Set();
let skip=0;
for(let page=0;page<52;page++){
 const {metas}=value('catalog/movie/teatr'+(skip?'/skip='+skip:'')+'.json');
 if(!metas.length)break;
 assert(metas.length<=100);
 for(const x of metas){
  assert.equal(x.id.length,15);assert.ok(x.id.startsWith(prefix));
  assert.equal(x.type,'movie');assert.ok(x.name.length);
  assert(!ids.has(x.id));ids.add(x.id);
  assert.equal(new URL(x.poster).hostname,'s.tvp.pl');
  assert.equal(value('meta/movie/'+x.id+'.json').meta.name,x.name);
  assert(!/chatgpt\.site|externalUrl|https:\/\/vod\.tvp\.pl|\.m3u8|\.mpd\b/i.test(JSON.stringify(x)));
 }
 skip+=metas.length;
}
assert(ids.size>=100);
assert.equal(ids.size,fs.readdirSync(path.join(dir,'meta/movie')).length);
const files=fs.readdirSync(path.join(dir,'catalog/movie/teatr')).filter(f=>f.startsWith('search='));
assert(files.length>100);
for(const file of files)for(const card of value('catalog/movie/teatr/'+file).metas)assert(ids.has(card.id));
console.log('Kontrola katalogu OK',ids.size,'kart,',files.length,'haseł');
