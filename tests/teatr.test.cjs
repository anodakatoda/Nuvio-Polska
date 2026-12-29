'use strict';
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const assert=require('node:assert/strict'),test=require('node:test');
const src=fs.readFileSync(path.join(__dirname,'../teatr/providers/teatr.js'),'utf8');
const item={id:2058008,type:'VOD',title:'Zemsta',mainCategory:{id:202},payable:false,video:true,loginRequired:false,externalUid:'123'};
const hls='https://s.tvp.pl/hls/video.m3u8';
function setup(changes={},playlist={sources:{HLS:[{src:hls}]}},media='#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=2000\nvariant.m3u8'){
 const log=[], calls=[];const box={module:{exports:{}},console:{log:s=>log.push(s)},fetch:async(url,params)=>{
  calls.push(url);assert.equal(params.headers.Referer,'https://vod.tvp.pl/');
  let data=url.includes('/vods/')?{...item,...changes}:url.includes('/videos/playlist')?playlist:media;
  if(url.endsWith('/missing.m3u8'))data=403;
  if(url.endsWith('/variant.m3u8'))data='#EXTM3U\n#EXTINF:4,\npart1.ts';
  if(typeof data==='number')return {ok:false,status:data};
  return {ok:true,status:200,json:()=>Promise.resolve(data),text:()=>Promise.resolve(data)};
 }};
 vm.runInNewContext(src,box,{timeout:1000});
 return {calls,log,run:(id='920220202058008',type='movie')=>box.module.exports.getStreams(id,type)};
}
test('exact product, no web redirects or persisted source URLs',async()=>{
 const p=setup();const [s]=await p.run();
 assert.equal(s.url,hls);assert.equal(s.externalUrl,undefined);assert.equal(s.title,'Zemsta');assert.equal(p.calls.length,4);
 assert.equal(p.calls[0],'https://vod.tvp.pl/api/products/vods/2058008?lang=pl&platform=BROWSER');
 await p.run();assert.equal(p.calls.length,8);
});
test('unrelated request never queries TVP',async()=>{
 const p=setup();for(const id of ['603','2058008','tt123','920220200000000','920220202058008x',null])assert.equal((await p.run(id)).length,0);
 assert.equal((await p.run(undefined,'tv')).length,0);assert.equal(p.calls.length,0);
});
test('wrong category, id, type, login, paid, DRM, no video',async()=>{
 for(const delta of [{mainCategory:{id:201}},{type:'SERIAL'},{id:44},{video:false},{payable:true},{loginRequired:true},{hidden:true},{drm:{licenseUrl:'x'}},{payable:undefined}]){
 const p=setup(delta);assert.equal((await p.run()).length,0);assert.equal(p.calls.length,1);}
});
test('rejects malformed, protected and mismatched playlists',async()=>{
 for(const data of [{sources:{HLS:'https://vod.tvp.pl/teatr-telewizji,202/test,1'}},{sources:{HLS:'https://s.tvp.pl.example/video.m3u8'}},{sources:{HLS:hls},externalVideo:{externalUid:'9'}},{drm:true,sources:{HLS:hls}},{sources:{HLS:[{src:hls,loginRequired:true}]}}]){
 const p=setup({},data);assert.equal((await p.run()).length,0);assert.equal(p.calls.length,2);}
});
test('no links for a refusal or unsupported media, no log of temporary addresses',async()=>{
 for(const val of [403,401,429,'<html>no</html>','#EXTM3U\n#EXT-X-KEY:METHOD=AES-128\n#EXTINF:4\na.ts']){
 const p=setup({},undefined,val);assert.equal((await p.run()).length,0);assert.equal(p.calls.length,3);assert.ok(!p.log.join().includes('https:'));}
});
test('one refresh at most for an expired link',async()=>{
 const p=setup({},undefined,410);assert.equal((await p.run()).length,0);assert.equal(p.calls.length,5);
});
test('clear DASH only if available, no encrypted MPD',async()=>{
 const dash={sources:{DASH:'https://s.tvp.pl/video.mpd'}};
 assert.equal((await setup({},dash,'<MPD><Representation/></MPD>').run())[0].quality,'DASH');
 assert.equal((await setup({},dash,'<MPD><ContentProtection/><Representation/></MPD>').run()).length,0);
});
test('shared manifest points to a JS provider and a matching meta namespace',()=>{
 const m=require('../teatr/manifest.json');
 assert.equal(m.scrapers[0].filename,'providers/teatr.js');
 assert.equal(m.scrapers[0].version,m.version);
 assert.equal(m.catalogs[0].type,m.scrapers[0].supportedTypes[0]);
 assert.ok(m.resources.includes('catalog'));
 assert.equal(m.resources[1].name,'meta');
 assert.equal(m.idPrefixes[0],'9202202');
 assert.equal(m.resources[1].idPrefixes[0],m.idPrefixes[0]);
 assert(!/chatgpt\.site|externalUrl|https?:\/\//i.test(JSON.stringify(m)));
});
test('a denied highest video variant cannot be shown as playable',async()=>{
 const p=setup({},undefined,'#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=2000\nvariant.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=8000\nmissing.m3u8');
 assert.equal((await p.run()).length,0);
 assert.equal(p.calls.at(-1),'https://s.tvp.pl/hls/missing.m3u8');
});
