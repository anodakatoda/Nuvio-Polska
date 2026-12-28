'use strict';
// Uruchom w katalogu repozytorium poleceniem node tests/audyt-tvpvod.cjs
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
    if(u.includes('api.themoviedb.org')) response=movie?{title,original_title:opts.original,release_date:year+'-01-10'}:{name:title,original_name:opts.original,first_air_date:year+'-02-01'};
    else if(u.includes('www.themoviedb.org')) response=opts.htmlContent||'<meta property="og:title" content="'+title+' ('+year+')">';
    else if(u.includes('/vods/search/')){
      const offset=Number(new URL(u).searchParams.get('firstResult')||0);
      response={items:[entry]};
      if(opts.pages)response=opts.pages(offset,entry);
      if(opts.nullSearch && calls.filter(x=>x.includes('/vods/search/')).length===1)response=null;
      if(opts.searchStatus && calls.filter(x=>x.includes('/vods/search/')).length===1)status=opts.searchStatus;
    } else if(u.includes('/episodes?')) response=opts.episodePages?opts.episodePages(u):opts.episodes||list(s);
    else if(u.includes('/seasons?')) response=opts.seasons||seasons;
    else if(u.includes('/vods/serials/')) {response=opts.serialDetail||entry; status=opts.detailStatus||200;}
    else if(u.includes('/vods/12?')) {response=opts.detail||{year};status=opts.detailStatus||200;}
    else if(u.includes('/videos/playlist')){
      selected.push(Number(u.match(/\/(\d+)\/videos/)[1]));
      response={sources:{HLS:opts.hls||[main]},...opts.playlist};
    } else if(u.startsWith(cdn)){
      response=u===main.src?(opts.body??media):media;
      if(u!==main.src && opts.variantBody)response=opts.variantBody;
      status=u===main.src?(opts.status||200):(opts.altStatus||200);
      if(opts.failFirst && u===cdn+'v.m3u8')status=404;
    } else {errors.push(u);throw Error('Nieobsługiwane zapytanie');}
    return {url:opts.redirect && u===main.src?opts.redirect:u,ok:status>=200&&status<300,status,headers:{get:name=>name.toLowerCase()==='retry-after'?opts.retryAfter:null},json:async()=>response,text:async()=>response};
  };
  const ctx={module:{exports:{}},console:{log:x=>logs.push(x)},fetch};
  const waits=[];
  if(opts.timers)ctx.setTimeout=(fn,ms)=>{waits.push(ms);fn();};
  if(!opts.html)ctx.TMDB_API_KEY='mock';
  vm.runInNewContext(code,ctx,{timeout:2000});
  const streams=await ctx.module.exports.getStreams('123',opts.mediaType||(movie?'movie':'tv'),s,e);
  if(errors.length)throw Error(errors.join(', '));
  return {selected,streams,calls,logs,waits};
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
  await check('S19E05 • słowo Serial w nazwie sezonu',{seasons:[{id:3319076,title:'Serial komediowy',number:19},seasons[1]]},'3387765');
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
  // Scenariusze integracji Nuvio i uproszczone odpowiedzi TVP.
  const unknown = {id:3319076,title:'Serial komediowy',number:19};
  const anchored = [unknown,seasons[1]];
  const gap = list(19).filter(x=>x.number!==314);
  await check('S19E05 • brak pierwszego odcinka i zakresu, znany koniec S18',{seasons:anchored,episodes:gap},'3387765');
  await check('S19E05 • bez zakresu i bez początku listy',{seasons:[unknown],episodes:gap},'brak');
  await check('S19E05 • bez dowodu początku numeracji',{seasons:[unknown]},'brak');
  await check('S19E05 • bez 318 i zakresu, znany koniec S18',{seasons:anchored,episodes:gap.filter(x=>x.number!==318)},'brak');
  await check('S02E01 • krótki pierwszy sezon',{s:2,e:1,seasons:[{id:1,number:1,display:'3 - 1'},{id:2,number:2}],
    episodes:[4,5,6,7,8].map(n=>({id:n,number:n}))},'4');
  await check('S19E05 • sprzeczne numery lokalny i globalny',{episodes:[{id:319,number:319,seasonEpisodeNumber:5}]},'brak');
  await check('S19E05 • sprzeczne pola lokalne',{episodes:[{id:318,number:318,seasonEpisodeNumber:5,season_episode_number:6}]},'brak');
  await check('S19E05 • błędny numer w tytule',{episodes:[{id:318,number:318,seasonEpisodeNumber:5,title:'odc. 319'}]},'brak');
  await check('S19E05 • odcinek specjalny',{episodes:[{id:57,seasonNumber:0,seasonEpisodeNumber:5}]},'brak');
  await check('S00E01 • poprawne wywołanie specjalne',{s:0,e:1,seasons:[{id:7,number:0,title:'Specjalne'}],
    episodes:[{id:58,seasonNumber:0,seasonEpisodeNumber:1}]},'58');
  await check('Nuvio • series i parametry tekstowe',{mediaType:'series',s:'19',e:'5',episodes:list(19)},'3387765');
  await check('Nuvio • obiekt źródła i nagłówek TVP',{},true,r=>r.streams.length===1 &&
    r.streams[0].name==='TVP VOD PL' && r.streams[0].url===main.src &&
    r.streams[0].headers.Referer==='https://vod.tvp.pl/' && !!r.streams[0].quality && !!r.streams[0].title);
  await check('Serial • inny rok w wyszukiwarce',{entry:{year:1980}},'brak');
  await check('Serial • inny rok w szczegółach',{serialDetail:{year:1980}},'brak');
  await check('Serial • jedno pobranie szczegółów',{},1,r=>r.calls.filter(u=>u.includes('/vods/serials/274700?')).length);
  await check('Film • rok zwiastuna zamiast filmu',{movie:true,entry:{year:null,trailer:{year:2020}},detail:{year:1980}},'brak');
  await check('Film • tylko rok zwiastuna w szczegółach',{movie:true,entry:{year:null},detail:{trailer:{year:2020}}},'brak');
  await check('Film • płatny mimo zgodnego roku w wynikach',{movie:true,detail:{year:2020,payable:true}},'brak');
  await check('Film • wymagane logowanie w szczegółach',{movie:true,detail:{year:2020,loginRequired:true}},'brak');
  await check('Film • brak potwierdzenia szczegółów',{movie:true,detailStatus:404},'brak');
  await check('Film • UNPAID',{movie:true,entry:{accessType:'UNPAID'}},'12');
  await check('HLS • HTML zamiast adresu wariantu',{body:master(720).replace('v.m3u8','<html>error</html>')},'brak',returned);
  await check('HLS • brak adresu drugiego wariantu',{body:master(720)+'\n#EXT-X-STREAM-INF:BANDWIDTH=4000000'},'brak',returned);
  await check('HLS • segment bez poprawnego czasu',{body:'#EXTM3U\n#EXTINF:abc,\nx.ts'},'brak',returned);
  await check('HLS • względna ścieżka z parametrami',{body:master(720).replace('v.m3u8','../v/hi.m3u8?a=1&b=2')},'main',returned);
  await check('HLS • adres bezwzględny i CRLF',{body:media.replace('x.ts',cdn+'x.ts').replaceAll('\n','\r\n')},'main',returned);
  const attempts = r=>r.calls.filter(u=>u.includes('/vods/search/')).length;
  await check('HTTP 429 • brak timerów w TV',{searchStatus:429,retryAfter:'3'},true,
    r=>!r.streams.length && attempts(r)===1 && r.logs.some(x=>x.includes('TVP_RATE_LIMIT')));
  await check('HTTP 429 • dozwolone natychmiastowe ponowienie',{searchStatus:429,retryAfter:'0'},'3387765');
  await check('HTTP 429 • krótki limit i timer',{searchStatus:429,retryAfter:'2',timers:true},true,
    r=>attempts(r)===2 && r.waits[0]===2000 && r.selected[0]===3387765);
  await check('HTTP 429 • długi limit',{searchStatus:429,retryAfter:'30',timers:true},1,attempts);
  await check('S02E04 • numery 4–8 bez początku i potwierdzenia',{s:2,e:4,seasons:[{id:2,number:2}],
    episodes:[4,5,6,7,8].map(n=>({id:n,number:n,title:'odc. '+n}))},'brak');
  await check('S02E04 • globalny numer 7, zakres S01 potwierdzony',{s:2,e:4,seasons:[{id:1,number:1,display:'3 - 1'},{id:2,number:2}],
    episodes:[4,5,6,7,8].map(n=>({id:n,number:n,title:'odc. '+n}))},'7');
  await check('S19E05 • jawny numer lokalny, tytuł globalny',{seasons:[unknown],
    episodes:[{id:318,number:318,title:'odc. 318',seasonEpisodeNumber:5}]},'318');
  await check('S19E05 • sprzeczny sezon zero na liście',{seasons:[{id:19,title:'Sezon 19',number:0}],
    episodes:[{id:318,seasonEpisodeNumber:5}]},'brak');
  await check('S02E04 • pojedynczy numer globalny bez potwierdzenia',{s:2,e:4,seasons:[{id:2,number:2}],
    episodes:[{id:4,number:4,title:'odc. 4'}]},'brak');
  await check('TMDB • polski tytuł niedostępny, film z oryginalnym tytułem',
    {movie:true,original:'Original title',tvpTitle:'Original title'},'12');
  await check('TMDB • alternatywny tytuł serialu',
    {title:'Tytuł alternatywny',original:'rodzinka.pl',tvpTitle:'rodzinka.pl'},'3387765');
  await check('TMDB • zachowanie zgodności roku po zmianie tytułu',
    {movie:true,original:'Original title',tvpTitle:'Original title',entry:{year:1980}},'brak');
  await check('TMDB • rok w tytule bez roku produkcji',
    {movie:true,html:true,htmlContent:'<title>1917 — The Movie Database (TMDB)</title>',title:'1917',year:1917},'brak');
  await check('TMDB • pojedyncze cudzysłowy',
    {movie:true,html:true,htmlContent:"<meta content='Film próbny (2020)' property='og:title'>"},'12');
  await check('Tytuł • końcówka pl wewnątrz słowa',{movie:true,title:'A',tvpTitle:'APL'},'brak');
  await check('Tytuł • końcówka .pl',{title:'Rodzinka',tvpTitle:'Rodzinka.pl'},'3387765');
  await check('TVP • ponowienie po null z json() w Nuvio TV',{nullSearch:true},'3387765');
  await check('TVP • limit ponowień błędnej odpowiedzi',{pages:()=>null},2,attempts);
  await check('TVP • dopasowanie na drugiej stronie',{pages:(offset,item)=>({
    meta:{firstResult:offset,totalCount:2},items:offset===1?[item]:[{id:20,title:'Inny'}]})},'3387765');
  await check('TVP • identyczna kolejna strona',{pages:()=>({
    meta:{firstResult:0,totalCount:8},items:[{id:20,title:'Inny'}]})},2,attempts);
  await check('TVP • limit stron',{pages:offset=>({
    meta:{firstResult:offset,totalCount:1000},items:[{id:20+offset,title:'Inny'}]})},8,attempts);
  await check('TVP • druga strona odcinków',{episodePages:u=>{
    const start=Number(new URL(u).searchParams.get('firstResult')||0);
    return {items:list(19).slice(start,start+8),meta:{totalCount:13,firstResult:start}};
  }},'3387765');
  await check('HLS • potwierdzony wariant przy przekierowaniu',{body:master(720),redirect:cdn+'m/index.m3u8'},
    true,r=>r.calls.includes(cdn+'m/v.m3u8') && r.streams.length===1 && !r.calls.some(u=>u.endsWith('.ts')));
  await check('HLS • niedostępna playlista wariantu',{body:master(720),altStatus:404},'brak',returned);
  await check('HLS • HTML zamiast playlisty wariantu',{body:master(720),variantBody:'<html>error</html>'},'brak',returned);
  await check('HLS • drugi wariant działa po awarii pierwszego',{
    body:master(720)+'\n#EXT-X-STREAM-INF:BANDWIDTH=4000000\nworking.m3u8',failFirst:true},'main',returned);
  await check('HLS • numeryczna flaga DRM wyłączona',{playlist:{drm:0}},'main',returned);
  const protectedMedia='#EXTM3U\n#EXT-X-KEY:METHOD=SAMPLE-AES,KEYFORMAT="com.apple.streamingkeydelivery",URI="skd://example.invalid/x"\n#EXTINF:6,\nx.ts';
  await check('HLS • DRM w playliście',{body:protectedMedia},'brak',returned);
  await check('HLS • DRM wewnątrz wariantu',{body:master(720),variantBody:protectedMedia},'brak',returned);
  const failures=results.filter(x=>x[0]!=='OK').length;
  console.log('| Wynik | Scenariusz | Oczekiwano | Otrzymano |\n|---|---|---|---|');
  for(const r of results)console.log('| '+r.join(' | ')+' |');
  console.log('\nŁącznie '+results.length+' prób. Zgodne z oczekiwaniami '+(results.length-failures)+', rozbieżności '+failures+'.');
  if(failures) process.exitCode=1;
}
audit().catch(e=>{console.error(e);process.exitCode=2});
