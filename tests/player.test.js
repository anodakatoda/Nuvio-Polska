const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const script=fs.readFileSync(__dirname+'/../providers/player.js','utf8');
test('Two individually addressable Nuvio providers',()=>{
  const m=require('../manifest.json');
  assert.deepEqual(m.scrapers.map(x=>x.id),['tvp-vod-pl','player-pl']);
  for(const p of m.scrapers)assert.ok(p.enabled && fs.existsSync(__dirname+'/../'+p.filename));
});
function run(tv,mode='clear'){
  const paths=[];
  const item={id:10,title:'Próba',year:2021,type:tv?'SERIAL':'VOD',active:true,payable:false};
  const ep={...item,id:12,type:'EPISODE',episode:2,season:{number:1,id:11,serial:{id:10}}};
  const id=tv?12:10;
  const src='https://r.dcs.redcdn.pl/hls/master.m3u8';
  const env={module:{exports:{}},TMDB_API_KEY:'mock',console:{log(){}},fetch:async url=>{
    const p=new URL(url).pathname.replace('/playerapi','');paths.push(p);
    let value;
    if(p.startsWith('/3/'))value={id:1,title:item.title,name:item.title,release_date:'2021-01-01',first_air_date:'2021-01-01'};
    else if(p==='/item/search')value=[{type:item.type,element:item}];
    else if(p==='/product/vod/serial/10/season/list')value=[{type:'SEASON',number:1,id:11}];
    else if(p==='/product/vod/serial/10/season/11/episode/list')value=[ep];
    else if(p==='/product/vod/'+id)value={...(tv?ep:item),loginRequired:mode==='login',payable:mode==='paid',video:true,movie:true};
    else if(p==='/product/'+id+'/player/configuration')value={mandatoryAdvertising:mode==='ads'};
    else if(p==='/item/'+id+'/playlist')value={movie:{custom:{product:{id}},video:{is_trailer:mode==='trailer',is_protected:mode==='drm',sources:{hls:{url:src}}}}};
    else if(p==='/hls/master.m3u8') value='#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=4000\nvariant.m3u8';
    else if(p==='/hls/variant.m3u8')value=mode==='broken'?'html':'#EXTM3U\n#EXTINF:4,\nx.ts';
    else throw Error('unexpected path');
    return {ok:true,url,json:async()=>value,text:async()=>value};
  }};
  vm.runInNewContext(script,env);
  return env.module.exports.getStreams(1,tv?'tv':'movie',1,2).then(streams=>({paths,streams,src}));
}
for(const tv of [true,false])test('Direct HLS and restricted cases for '+(tv?'episodes':'movies'),async()=>{
  const {streams,src}=await run(tv);
  assert.equal(streams.length,1);assert.equal(streams[0].url,src);
  for(const mode of ['login','paid','ads','drm','trailer','broken']){
    const r=await run(tv,mode);
    assert.equal(r.streams.length,0);
    if(['login','paid','ads'].includes(mode))assert.ok(!r.paths.some(x=>x.endsWith('/playlist')));
  }
});
