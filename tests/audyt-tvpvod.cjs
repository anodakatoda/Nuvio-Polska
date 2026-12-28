'use strict';
// Uruchom w katalogu repozytorium poleceniem node audyt-tvpvod.cjs
// Można podać ścieżkę do lokalnego tvpvod.js jako pierwszy argument.
// Bez połączeń z siecią. Kod dostawcy musi pochodzić z zaufanego repozytorium.
const fs = require('node:fs');
const vm = require('node:vm');
const code = fs.readFileSync(process.argv[2] || './providers/tvpvod.js','utf8');
const ids19=[3275524,3330741,3349171,3369651,3387765,3416768,3427362,3452162,3472300,3497927,3522027,3545095,3565291];
const ids18=[2743324,2769705,2790204,2804484,2821395,2842041,2853355,2879630,2896471,2924358,2940091,2961910,2976068];
const seasons=[{id:3319076,title:'Sezon 19',number:19,display:'326 - 314'},{id:2743323,title:'Sezon 18',number:18,display:'313 - 301'}];
// Zredukowane dane TVP z 28.12.2026. Numery, identyfikatory i kolejność z API.
// Skrócone tytuły. Metadane TMDB i wszystkie treści HLS są symulowane.
function list(s) {
  return (s===19?ids19:ids18).map((id,i)=>{
    const number=(s===19?314:301)+i;
    return {number,id,title:'odc. '+number+({318:' – Śledzik',319:' – Nowa narzeczona',310:' – Supermoce'}[number]||''),
      payable:false,season:{number:s}};
  }).reverse();
}
const media='#EXTM3U\n#EXT-X-TARGETDURATION:6\n#EXTINF:6,\nx.ts\n#EXT-X-ENDLIST';
const master=h=>'#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=2000000,RESOLUTION=1280x'+h+'\nv.m3u8';
const cdn='https://cdn.invalid/';
const main={src:cdn+'main.m3u8'};
const alt={src:cdn+'alt.m3u8',label:'1080p'};
const bad={...alt,label:'2160p'};
async function run(opts={}) {
  const calls=[], selected=[], errors=[], logs=[];
  const {s=19,e=5,movie=false,title=movie?'Film próbny':'Rodzinka.pl', year=movie?2020:2011}=opts;
  const entry={id:movie?12:274700,title:opts.tvpTitle||title,year,...opts.entry};
  const fetch=async u=>{
    calls.push(u);
    let response, status=200;
    if(u.includes('api.themoviedb.org')) response=movie?{title,release_date:year+'-01-10'}:{name:title,first_air_date:year+'-02-01'};
    else if(u.includes('www.themoviedb.org')) response='<meta property="og:title" content="'+title+' ('+year+')">';
    else if(u.includes('/vods/search/')){
      response={items:[entry]};
      if(opts.searchStatus && calls.filter(x=>x.includes('/vods/search/')).length===1)status=opts.searchStatus;
    } else if(u.includes('/episodes?')) response=opts.episodes||list(s);
    else if(u.includes('/seasons?')) response=opts.seasons||seasons;
    else if(u.includes('/vods/serials/')) {response=entry; status=opts.detailStatus||200;}
    else if(u.includes('/vods/12?')) response=opts.detail||{year};
    else if(u.includes('/videos/playlist')){
      selected.push(Number(u.match(/\/(\d+)\/videos/)[1]));
      response={sources:{HLS:opts.hls||[main]},...opts.playlist};
    } else if(u.startsWith(cdn)){
      response=u===main.src?(opts.body??media):media;
      status=u===main.src?(opts.status||200):(opts.altStatus||200);
    } else {errors.push(u);throw Error('Nieobsługiwane zapytanie');}
    return {ok:status>=200&&status<300,status,json:async()=>response,text:async()=>response};
  };
  const ctx={module:{exports:{}},console:{log:x=>logs.push(x)},fetch};
  if(!opts.html)ctx.TMDB_API_KEY='mock';
  vm.runInNewContext(code,ctx,{timeout:2000});
  const streams=await ctx.module.exports.getStreams('123',movie?'movie':'tv',s,e);
  if(errors.length)throw Error(errors.join(', '));
  return {selected,streams,calls,logs};
}
const results=[];
async function check(name,opts,expected,read=r=>r.selected.join(', ')||'brak'){
  const r=await run(opts);
  const actual=read(r);
  const ok=actual===expected;
  results.push([ok?'OK':'BŁĄD',name,expected,actual]);
  if(process.env.TRACE)console.error(name,r.logs.join('\n'),r.streams);
}
const returned=r=>Array.from(r.streams,x=>x.url.slice(cdn.length).split('.')[0]).join(', ')||'brak';
async function audit(){
  for(const [s,ids] of [[19,ids19],[18,ids18]]){
    for(let i=0;i<ids.length;i++)await check('S'+s+'E'+String(i+1).padStart(2,'0')+' • pełna lista TVP',{s,e:i+1},String(ids[i]));
  }
  await check('S19E05 • metadane z HTML',{html:true},'3387765');
  await check('S19E05 • brak 317, dostępny zakres sezonu',{episodes:list(19).filter(x=>x.number!==317)},'3387765');
  await check('S19E05 • brak 318, dostępny zakres sezonu',{episodes:list(19).filter(x=>x.number!==318)},'brak');
  await check('S19E05 • tylko numery 1, 2, 3, 4, 6 i jawne tytuły',{episodes:[1,2,3,4,6].map(number=>({number,id:number,title:'S19E0'+number}))},'brak');
  await check('S19E01 • tytuł z innego sezonu',{e:1,episodes:[{id:51,number:1,title:'S18E01'}]},'brak');
  await check('S19E05 • tylko tytuł odc. 5',{episodes:[{id:52,title:'odc. 5'}]},'52');
  await check('S19E05 • tylko tytuł Sezon 19 odc. 5',{episodes:[{id:53,title:'Sezon 19 odc. 5'}]},'53');
  await check('S19E05 • niepełne dane o numerach lokalnych',{episodes:[{id:54,seasonEpisodeNumber:1},{id:55,title:'S19E05'}]},'55');
  await check('S19E05 • słowo Serial w nazwie sezonu',{seasons:[{id:3319076,title:'Serial komediowy',number:19}]},'3387765');
  await check('S19E05 • TVP zgłasza płatny odcinek',{episodes:list(19).map(x=>({...x,payable:x.number===318}))},'brak');
  await check('S19E05 • TVP wymaga logowania',{episodes:list(19).map(x=>({...x,loginRequired:x.number===318}))},'brak');
  await check('Serial płatny już w wyszukiwarce',{entry:{payable:true}},'brak');
  await check('Film z innym rokiem',{movie:true,entry:{year:1988}},'brak');
  await check('Film zgodny z metadanymi',{movie:true},'12');
  await check('Film • Łódź i Lodz',{movie:true,title:'Łódź',tvpTitle:'Lodz'},'12');
  await check('Film • Łódź i Odź to różne tytuły',{movie:true,title:'Łódź',tvpTitle:'Odź'},'brak');
  await check('Film • płatność widoczna dopiero w szczegółach',{movie:true,entry:{year:null},detail:{year:2020,payable:true}},'brak');
  await check('S19E05 • ponowienie wyszukiwania po 503',{searchStatus:503},'3387765');
  await check('S19E05 • filtry HTTPS i duplikatów',{hls:[main,main,{src:'http://cdn.invalid/test.m3u8'}]},'main',returned);
  await check('Rozpoznane DRM',{playlist:{drmProtected:true}},'brak',returned);
  for(const status of [403,404,500])await check('HLS • HTTP '+status,{status},'brak',returned);
  await check('HLS • HTML zamiast playlisty',{body:'<html>Nie znaleziono</html>'},'brak',returned);
  await check('HLS • pusta odpowiedź',{body:''},'brak',returned);
  await check('HLS • 404 dla 2160p obok sprawnego 1080p',{hls:[{...main,label:'1080p'},bad],altStatus:404},'main',returned);
  await check('HLS • preferencja adaptive 720p wobec stałego 1080p',{hls:[alt,main],body:master(720)},'main, alt',returned);
  await check('HLS • wariant 720x576 poniżej 720p',{hls:[{...main,resolution:'720x576'},{...alt,label:'720p'}]},'alt, main',returned);
  const failures=results.filter(x=>x[0]!=='OK').length;
  console.log('| Wynik | Scenariusz | Oczekiwano | Otrzymano |\n|---|---|---|---|');
  for(const r of results)console.log('| '+r.join(' | ')+' |');
  console.log('\nŁącznie '+results.length+' prób. Zgodne z oczekiwaniami '+(results.length-failures)+', rozbieżności '+failures+'.');
  if(failures) process.exitCode=1;
}
audit().catch(e=>{console.error(e);process.exitCode=2});
