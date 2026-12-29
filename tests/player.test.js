const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const script=fs.readFileSync(__dirname+'/../providers/player.js','utf8');
test('Two individually addressable Nuvio providers',()=>{
  const m=require('../manifest.json');
  assert.deepEqual(m.scrapers.map(x=>x.id),['tvp-vod-pl','player-pl']);
  for(const p of m.scrapers)assert.ok(p.enabled && fs.existsSync(__dirname+'/../'+p.filename));
});
function run(tv,mode='clear'){
  const paths=[],logs=[];
  const item={id:10,title:'Próba',year:2021,type:tv?'SERIAL':'VOD',active:true,payable:false};
  const ep={...item,id:12,type:'EPISODE',episode:2,season:{number:1,id:11,serial:{id:10}}};
  const id=tv?12:10;
  const src='https://r.dcs.redcdn.pl/hls/master.m3u8';
  const env={module:{exports:{}},TMDB_API_KEY:'mock',console:{log(message){logs.push(message);}},fetch:async url=>{
    const p=new URL(url).pathname.replace('/playerapi','');paths.push(p);
    let value;
    if(mode==='401'&&p==='/item/search')return {ok:false,status:401};
    if(mode==='403'&&p==='/item/search')return {ok:false,status:403};
    if(p.startsWith('/3/'))value={id:1,title:item.title,name:item.title,release_date:'2021-01-01',first_air_date:'2021-01-01'};
    else if(p==='/item/search')value=[{type:item.type,element:item}];
    else if(p==='/product/vod/serial/10/season/list')value=[{type:'SEASON',number:1,id:11}];
    else if(p==='/product/vod/serial/10/season/11/episode/list')value=[ep];
    else if(p==='/product/vod/'+id)value={...(tv?ep:item),loginRequired:mode==='unknownLogin'?undefined:mode==='login',payable:mode==='paid',video:true,movie:true};
    else if(p==='/product/'+id+'/player/configuration')value={mandatoryAdvertising:mode==='unknown'?undefined:mode==='ads'};
    else if(p==='/item/'+id+'/playlist')value={movie:{custom:{product:{id}},video:{is_trailer:mode==='trailer',is_protected:mode==='drm',sources:{hls:{url:src}}}}};
    else if(p==='/hls/master.m3u8') value='#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=4000\nvariant.m3u8';
    else if(p==='/hls/variant.m3u8')value=mode==='broken'?'html':'#EXTM3U\n#EXTINF:4,\nx.ts';
    else throw Error('unexpected path');
    return {ok:true,url,json:async()=>value,text:async()=>value};
  }};
  vm.runInNewContext(script,env);
  return env.module.exports.getStreams(1,tv?'tv':'movie',1,2).then(streams=>({paths,streams,src,logs}));
}
for(const tv of [true,false])test('Direct HLS and restricted cases for '+(tv?'episodes':'movies'),async()=>{
  const {streams,src}=await run(tv);
  assert.equal(streams.length,1);assert.equal(streams[0].url,src);
  for(const mode of ['login','paid','ads','drm','trailer','broken','401','403','unknown','unknownLogin']){
    const r=await run(tv,mode);
    assert.equal(r.streams.length,0);
    const expected={login:'PLAYER_LOGIN_REQUIRED',paid:'PLAYER_PAYMENT_REQUIRED',ads:'PLAYER_ADS_REQUIRED',
      drm:'PLAYER_DRM_REQUIRED',trailer:'PLAYER_PLAYLIST_INVALID',broken:'PLAYER_HLS_VARIANT',
      '401':'PLAYER_LOGIN_REQUIRED','403':'PLAYER_ACCESS_DENIED',
      unknown:'PLAYER_CONFIGURATION_REQUIRED',unknownLogin:'PLAYER_ACCESS_UNKNOWN'}[mode];
    assert.ok(r.logs.some(line=>line.includes(expected)),mode+' '+r.logs);
    if(['login','paid','ads','401','403','unknown','unknownLogin'].includes(mode))assert.ok(!r.paths.some(x=>x.endsWith('/playlist')));
  }
});

test('Settings explain account status without requesting credentials or networking',async()=>{
  const env={module:{exports:{}},console:{log(){}},fetch(){throw Error('Unexpected request')}};
  vm.runInNewContext(script,env);
  const fields=await env.module.exports.onSettings();
  assert.ok(fields.length>0);
  assert.ok(fields.every(f=>['header','info'].includes(f.type)));
  assert.equal(require('../manifest.json').scrapers[1].hasSettings,true);
  assert.equal((await env.module.exports.getStreams(1,'movie')).length,0);
});
