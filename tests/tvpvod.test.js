'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const providerCode = fs.readFileSync(require('node:path').join(__dirname, '../providers/tvpvod.js'), 'utf8');

function createProvider(handler) {
  const module = { exports: {} };
  const sandbox = {
    module,
    exports: module.exports,
    console: { log() {}, error() {}, warn() {} },
    fetch: async (url) => {
      const result = await handler(String(url));
      return {
        ok: true,
        status: 200,
        json: async () => result,
        text: async () => result
      };
    }
  };
  vm.runInNewContext(providerCode, sandbox, { timeout: 3000 });
  return module.exports.getStreams;
}

function tmdbPage(title) {
  return '<html><head><meta property="og:title" content="' + title + '"></head></html>';
}

function tvpUrl(path) {
  return 'https://vod.tvp.pl/api/products' + path;
}

test('labelled adaptive HLS master is preferred over a higher fixed-quality variant', async () => {
  const masterUrl = 'https://cdn.example/adaptive/master.m3u8';
  const getStreams = createProvider(async (url) => {
    if (url.includes('themoviedb.org/movie/')) return tmdbPage('Przykladowy film (2020)');
    if (url.includes('/vods/search/VOD')) return { items: [{ id: 501, title: 'Przykladowy film' }] };
    if (url.includes('/vods/501?')) return { productionYear: 2020 };
    if (url.includes('/501/videos/playlist')) return {
      sources: { HLS: [
        { src: 'https://cdn.example/fixed-2160.m3u8', label: '2160p' },
        { src: masterUrl, label: '1080p' }
      ] }
    };
    if (url === masterUrl) return '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=8000000,RESOLUTION=3840x2160\nhigh.m3u8';
    if (url.includes('fixed-2160.m3u8')) return '#EXTM3U\n#EXTINF:6,\nsegment.ts';
    if (url.startsWith('https://cdn.example/')) return '#EXTM3U\n#EXTINF:6,\nsegment.ts';
    throw new Error('Unexpected URL: ' + url);
  });
  const streams = await getStreams('456', 'movie');
  assert.equal(streams.length, 2);
  assert.equal(streams[0].url, masterUrl);
  assert.equal(streams[0].quality, 'HLS adaptive');
  assert.equal(streams[1].url, 'https://cdn.example/fixed-2160.m3u8');
});

test('single labelled master manifest remains adaptive', async () => {
  const masterUrl = 'https://cdn.example/only/master.m3u8';
  const getStreams = createProvider(async (url) => {
    if (url.includes('themoviedb.org/movie/')) return tmdbPage('Przykladowy film (2020)');
    if (url.includes('/vods/search/VOD')) return { items: [{ id: 501, title: 'Przykladowy film' }] };
    if (url.includes('/vods/501?')) return { productionYear: 2020 };
    if (url.includes('/501/videos/playlist')) return {
      sources: { HLS: [{ src: masterUrl, label: '1080p' }] }
    };
    if (url === masterUrl) return '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=5000000,RESOLUTION=1920x1080\nvariant.m3u8';
    if (url.startsWith('https://cdn.example/')) return '#EXTM3U\n#EXTINF:6,\nsegment.ts';
    throw new Error('Unexpected URL: ' + url);
  });
  const streams = await getStreams('456', 'movie');
  assert.equal(streams.length, 1);
  assert.equal(streams[0].url, masterUrl);
  assert.equal(streams[0].quality, 'HLS adaptive');
});

test('TVP number is authoritative over conflicting episodeNumber', async () => {
  let selectedPlaylist = '';
  const getStreams = createProvider(async (url) => {
    if (url.includes('themoviedb.org/tv/')) return tmdbPage('Ranczo (TV Series 2006–2009)');
    if (url.includes('/vods/search/SERIAL')) return { items: [{ id: 316445, title: 'Ranczo' }] };
    if (url === tvpUrl('/vods/serials/316445?lang=pl&platform=BROWSER')) return { title: 'Ranczo' };
    if (url === tvpUrl('/vods/serials/316445/seasons?lang=pl&platform=BROWSER')) return [{ id: 1, title: 'Sezon 1' }];
    if (url === tvpUrl('/vods/serials/316445/seasons/1/episodes?lang=pl&platform=BROWSER')) {
      return [
        { id: 100, title: 'Odcinek A', number: 2, episodeNumber: 1 },
        { id: 101, title: 'Odcinek B', number: 1, episodeNumber: 2 }
      ];
    }
    if (url.includes('/101/videos/playlist')) {
      selectedPlaylist = '101';
      return { sources: { HLS: [{ src: 'https://cdn.example/101/master.m3u8', label: '1080p' }] } };
    }
    if (url.includes('/100/videos/playlist')) throw new Error('Wrong episode selected');
    if (url.startsWith('https://cdn.example/')) return '#EXTM3U\n#EXTINF:6,\nsegment.ts';
    throw new Error('Unexpected URL: ' + url);
  });
  const streams = await getStreams('123', 'tv', 1, 1);
  assert.equal(selectedPlaylist, '101');
  assert.equal(streams.length, 1);
  assert.match(streams[0].url, /101/);
});

test('duplicate episode numbers fail closed', async () => {
  const getStreams = createProvider(async (url) => {
    if (url.includes('themoviedb.org/tv/')) return tmdbPage('Ranczo (TV Series 2006–2009)');
    if (url.includes('/vods/search/SERIAL')) return { items: [{ id: 316445, title: 'Ranczo' }] };
    if (url.includes('/vods/serials/316445?')) return { title: 'Ranczo' };
    if (url.includes('/seasons?')) return [{ id: 1, title: 'Sezon 1' }];
    if (url.includes('/episodes?')) return [
      { id: 100, title: 'Odcinek A', number: 1 },
      { id: 101, title: 'Odcinek B', number: 1 }
    ];
    throw new Error('No playlist should be requested: ' + url);
  });
  assert.equal((await getStreams('123', 'tv', 1, 1)).length, 0);
});

test('duplicate serial titles without verified year fail closed', async () => {
  const getStreams = createProvider(async (url) => {
    if (url.includes('themoviedb.org/tv/')) return tmdbPage('Ranczo (TV Series)');
    if (url.includes('/vods/search/SERIAL')) return {
      items: [{ id: 1, title: 'Ranczo' }, { id: 2, title: 'Ranczo' }]
    };
    if (url.includes('/vods/serials/1?') || url.includes('/vods/serials/2?')) return { title: 'Ranczo' };
    throw new Error('No season or playlist should be requested: ' + url);
  });
  assert.equal((await getStreams('123', 'tv', 1, 1)).length, 0);
});

test('nested DRM metadata is rejected', async () => {
  const getStreams = createProvider(async (url) => {
    if (url.includes('themoviedb.org/movie/')) return tmdbPage('Przykladowy film (2020)');
    if (url.includes('/vods/search/VOD')) return { items: [{ id: 501, title: 'Przykladowy film' }] };
    if (url.includes('/vods/501?')) return { productionYear: 2020 };
    if (url.includes('/501/videos/playlist')) return {
      security: { protection: { type: 'widevine' } },
      sources: { HLS: [{ src: 'https://cdn.example/protected.m3u8', label: '1080p' }] }
    };
    if (url.startsWith('https://cdn.example/')) return '#EXTM3U\n#EXTINF:6,\nsegment.ts';
    throw new Error('Unexpected URL: ' + url);
  });
  assert.equal((await getStreams('456', 'movie')).length, 0);
});

test('all labelled HLS qualities are returned from highest to lowest', async () => {
  const getStreams = createProvider(async (url) => {
    if (url.includes('themoviedb.org/movie/')) return tmdbPage('Przykladowy film (2020)');
    if (url.includes('/vods/search/VOD')) return { items: [{ id: 501, title: 'Przykladowy film' }] };
    if (url.includes('/vods/501?')) return { productionYear: 2020 };
    if (url.includes('/501/videos/playlist')) return {
      sources: { HLS: [
        { src: 'https://cdn.example/720.m3u8', label: '720p' },
        { src: 'https://cdn.example/2160.m3u8', label: '2160p' },
        { src: 'https://cdn.example/1080.m3u8', label: '1080p' }
      ] }
    };
    if (url.startsWith('https://cdn.example/')) return '#EXTM3U\n#EXTINF:6,\nsegment.ts';
    throw new Error('Unexpected URL: ' + url);
  });
  const streams = await getStreams('456', 'movie');
  assert.equal(streams.length, 3);
  assert.equal(streams.map((stream) => stream.url).join('|'), [
    'https://cdn.example/2160.m3u8',
    'https://cdn.example/1080.m3u8',
    'https://cdn.example/720.m3u8'
  ].join('|'));
});

test('unlabelled HLS manifests are ranked by master-playlist resolution', async () => {
  const getStreams = createProvider(async (url) => {
    if (url.includes('themoviedb.org/movie/')) return tmdbPage('Przykladowy film (2020)');
    if (url.includes('/vods/search/VOD')) return { items: [{ id: 501, title: 'Przykladowy film' }] };
    if (url.includes('/vods/501?')) return { productionYear: 2020 };
    if (url.includes('/501/videos/playlist')) return {
      sources: { HLS: [
        { src: 'https://cdn.example/low/master.m3u8' },
        { src: 'https://cdn.example/high/master.m3u8' }
      ] }
    };
    if (url.includes('/low/master.m3u8')) return '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1500000,RESOLUTION=1280x720\nlow.m3u8';
    if (url.includes('/high/master.m3u8')) return '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=8000000,RESOLUTION=3840x2160\nhigh.m3u8';
    if (url.startsWith('https://cdn.example/')) return '#EXTM3U\n#EXTINF:6,\nsegment.ts';
    throw new Error('Unexpected URL: ' + url);
  });
  const streams = await getStreams('456', 'movie');
  assert.equal(streams.length, 2);
  assert.equal(streams[0].url, 'https://cdn.example/high/master.m3u8');
  assert.equal(streams[0].quality, 'HLS adaptive');
  assert.equal(streams[1].url, 'https://cdn.example/low/master.m3u8');
});

test('same-title serials are disambiguated by verified premiere year', async () => {
  let selectedSerial = '';
  const getStreams = createProvider(async (url) => {
    if (url.includes('themoviedb.org/tv/')) return tmdbPage('Ranczo (TV Series 2006–2009)');
    if (url.includes('/vods/search/SERIAL')) return {
      items: [{ id: 1, title: 'Ranczo' }, { id: 2, title: 'Ranczo' }]
    };
    if (url.includes('/vods/serials/1?')) return { title: 'Ranczo', first_air_date: '2010-01-01' };
    if (url.includes('/vods/serials/2?')) return { title: 'Ranczo', first_air_date: '2006-01-01' };
    if (url.includes('/vods/serials/2/seasons?')) return [{ id: 20, title: 'Sezon 1' }];
    if (url.includes('/vods/serials/2/seasons/20/episodes?')) return [{ id: 202, title: 'Odcinek 1', number: 1 }];
    if (url.includes('/202/videos/playlist')) {
      selectedSerial = '2';
      return { sources: { HLS: [{ src: 'https://cdn.example/202/master.m3u8', label: '1080p' }] } };
    }
    if (url.includes('/vods/serials/1/seasons')) throw new Error('Wrong serial selected');
    if (url.startsWith('https://cdn.example/')) return '#EXTM3U\n#EXTINF:6,\nsegment.ts';
    throw new Error('Unexpected URL: ' + url);
  });
  const streams = await getStreams('123', 'tv', 1, 1);
  assert.equal(selectedSerial, '2');
  assert.equal(streams.length, 1);
});

test('season-list number field is accepted when title has no season number', async () => {
  let selectedPlaylist = '';
  const getStreams = createProvider(async (url) => {
    if (url.includes('themoviedb.org/tv/')) return tmdbPage('Rodzinka.pl (TV Series 2011–2026)');
    if (url.includes('/vods/search/SERIAL')) return { items: [{ id: 700, title: 'Rodzinka.pl' }] };
    if (url.includes('/vods/serials/700?')) return { title: 'Rodzinka.pl' };
    if (url.includes('/vods/serials/700/seasons?')) {
      return [{ id: 19, title: 'Sezon', number: 19 }];
    }
    if (url.includes('/vods/serials/700/seasons/19/episodes?')) {
      return [{ id: 1905, title: 'Odcinek 5', number: 5, seasonEpisodeNumber: 5 }];
    }
    if (url.includes('/1905/videos/playlist')) {
      selectedPlaylist = '1905';
      return { sources: { HLS: [{ src: 'https://cdn.example/rodzinka-s19e5.m3u8', label: '1080p' }] } };
    }
    if (url.startsWith('https://cdn.example/')) return '#EXTM3U\n#EXTINF:6,\nsegment.ts';
    throw new Error('Unexpected URL: ' + url);
  });
  const streams = await getStreams('123', 'tv', 19, 5);
  assert.equal(selectedPlaylist, '1905');
  assert.equal(streams.length, 1);
  assert.match(streams[0].url, /rodzinka-s19e5/);
});


test('explicit first episode title matches a series-wide number without guessing from position', async () => {
  let selectedPlaylist = '';
  const getStreams = createProvider(async (url) => {
    if (url.includes('themoviedb.org/tv/')) return tmdbPage('Serial testowy (TV Series 2020–2022)');
    if (url.includes('/vods/search/SERIAL')) return { items: [{ id: 880, title: 'Serial testowy' }] };
    if (url.includes('/vods/serials/880?')) return { title: 'Serial testowy' };
    if (url.includes('/vods/serials/880/seasons?')) return [{ id: 2, title: 'Sezon 2' }];
    if (url.includes('/vods/serials/880/seasons/2/episodes?')) return [
      { id: 203, title: 'Odcinek trzeci', number: 23 },
      { id: 201, title: 'Odcinek pierwszy', number: 21 },
      { id: 202, title: 'Odcinek drugi', number: 22 }
    ];
    if (url.includes('/201/videos/playlist')) {
      selectedPlaylist = '201';
      return { sources: { HLS: [{ src: 'https://cdn.example/season2-episode1.m3u8', label: '1080p' }] } };
    }
    if (url.includes('/202/videos/playlist') || url.includes('/203/videos/playlist')) {
      throw new Error('Wrong season episode selected');
    }
    if (url.startsWith('https://cdn.example/')) return '#EXTM3U\n#EXTINF:6,\nsegment.ts';
    throw new Error('Unexpected URL: ' + url);
  });
  const streams = await getStreams('123', 'tv', 2, 1);
  assert.equal(selectedPlaylist, '201');
  assert.equal(streams.length, 1);
});

test('explicit season-local episode number overrides a series-wide TVP number', async () => {
  let selectedPlaylist = '';
  const getStreams = createProvider(async (url) => {
    if (url.includes('themoviedb.org/tv/')) return tmdbPage('Serial testowy (TV Series 2020–2022)');
    if (url.includes('/vods/search/SERIAL')) return { items: [{ id: 881, title: 'Serial testowy' }] };
    if (url.includes('/vods/serials/881?')) return { title: 'Serial testowy' };
    if (url.includes('/vods/serials/881/seasons?')) return [{ id: 2, title: 'Sezon 2' }];
    if (url.includes('/vods/serials/881/seasons/2/episodes?')) return [
      { id: 299, title: 'Odcinek 1', number: 21, seasonEpisodeNumber: 1 },
      { id: 298, title: 'Odcinek 2', number: 22, seasonEpisodeNumber: 2 }
    ];
    if (url.includes('/299/videos/playlist')) {
      selectedPlaylist = '299';
      return { sources: { HLS: [{ src: 'https://cdn.example/season2-local1.m3u8', label: '1080p' }] } };
    }
    if (url.includes('/298/videos/playlist')) throw new Error('Wrong episode selected');
    if (url.startsWith('https://cdn.example/')) return '#EXTM3U\n#EXTINF:6,\nsegment.ts';
    throw new Error('Unexpected URL: ' + url);
  });
  const streams = await getStreams('123', 'tv', 2, 1);
  assert.equal(selectedPlaylist, '299');
  assert.equal(streams.length, 1);
});

test('TVP VOD regression scenarios', () => {
  const path = require('node:path');
  require('node:child_process').execFileSync(process.execPath, [
    path.join(__dirname, 'audyt-tvpvod.cjs')
  ], { cwd: path.join(__dirname, '..'), timeout: 15000 });
});

test('all subsets of the TVP season, with full, adjacent or missing numbering evidence', () => {
  const ctx = {module:{exports:{}}, console:{log(){}}};
  vm.runInNewContext(providerCode, ctx);
  const current = {id:3319076,number:19};
  const previous = {id:2743323,number:18,display:'313 - 301'};
  const complete = {...current,display:'326 - 314'};
  const all = Array.from({length:13}, (_,i)=>({
    id:1000+i, number:314+i, title:'odc. '+(314+i), season:{number:19}
  }));
  for (const [season,available,verified] of [
    [complete,[complete,previous],true],
    [current,[current,previous],true],
    [current,[current],false]
  ]) {
    for (let mask=0;mask < (1<<all.length);mask++) {
      const episodes = all.filter((_,i)=>mask & (1<<i)).reverse();
      for (let i=0;i<all.length;i++) {
        const match = ctx.findEpisode(episodes,i+1,19,season,available);
        const expected = verified && (mask & (1<<i)) ? all[i].id : null;
        assert.equal(match && match.item.id,expected,'mask '+mask+' episode '+(i+1));
      }
    }
  }
});

function metadataProvider(handler) {
  const calls = [];
  const ctx = {module:{exports:{}},TMDB_API_KEY:'fixture',console:{log(){}},
    fetch:async url=>{
      calls.push(url);
      const value=handler(new URL(url));
      return {url,ok:true,status:200,json:async()=>value,text:async()=>value};
    }};
  vm.runInNewContext(providerCode,ctx);
  return {ctx,calls};
}

test('TMDB PL alternative after unrelated year, movie path and highest HLS variant', async()=>{
  const {ctx,calls}=metadataProvider(u=>{
    if(u.hostname==='api.themoviedb.org')return {id:123,title:'The Marshal',original_title:'The Marshal',
      release_date:'2017-12-04',alternative_titles:{titles:[{iso_3166_1:'PL',title:'Marszałek'}]}};
    if(u.pathname.endsWith('/search/VOD'))return {items:u.searchParams.get('keyword')==='Marszałek'?
      [{id:334512,title:'Marszałek',year:2017}]:[{id:1,title:'The Marshal',year:1988}]};
    if(u.pathname.endsWith('/vods/334512'))return {id:334512,title:'Marszałek',year:2017};
    if(u.pathname.endsWith('/334512/videos/playlist'))return {sources:{HLS:'https://test.invalid/main.m3u8'}};
    if(u.pathname==='/main.m3u8')return '#EXTM3U\n'+[360,720,1080].map(h=>
      '#EXT-X-STREAM-INF:BANDWIDTH=2000000,RESOLUTION=1920x'+h+'\n'+h+'.m3u8').join('\n');
    if(u.pathname==='/1080.m3u8')return '#EXTM3U\n#EXTINF:5,\npart.ts';
    throw Error('unexpected path');
  });
  const result=await ctx.getStreams('tmdb:123','movie');
  assert.equal(result.length,1);
  assert.equal(result[0].url,'https://test.invalid/main.m3u8');
  assert.equal(new URL(calls[0]).searchParams.get('append_to_response'),'alternative_titles');
  assert.equal(calls.length,7);
  assert.equal(calls.at(-1),'https://test.invalid/1080.m3u8');
});

test('TV aliases use results and stop at three titles, reject mismatched TMDB id',async()=>{
  const {ctx,calls}=metadataProvider(u=>u.hostname==='api.themoviedb.org'?
    {id:123,name:'Nazwa',original_name:'Original',alternative_titles:{results:
      ['Alias','Drugi'].map(title=>({iso_3166_1:'PL',title}))}}:{items:[]});
  await ctx.getStreams('123','series',1,1);
  assert.deepEqual(calls.slice(1).map(url=>new URL(url).searchParams.get('keyword')),['Nazwa','Original','Alias']);
  await ctx.getStreams('124','tv',1,1);
  assert.equal(calls.length,5);
});

test('Wrong year cannot substitute for Marszałek Piłsudski',async()=>{
  const {ctx,calls}=metadataProvider(u=>u.hostname==='api.themoviedb.org'?
    {title:'Marszałek Piłsudski',original_title:'Marszałek',release_date:'2001-01-01'}:
    {items:[{id:334512,title:'Marszałek',year:2017}]});
  assert.equal((await ctx.getStreams('123','movie')).length,0);
  assert.equal(calls.length,3);
  assert.equal(calls.some(url=>url.includes('/videos/')),false);
  assert.equal(ctx.variantUrl('https://test.invalid/f/main.m3u8?x=3','?v=1'),'https://test.invalid/f/main.m3u8?v=1');
  assert.ok(ctx.qualityScore({label:'540p'})>ctx.qualityScore({label:'360p'}));
});

// Reduced TVP responses. Inputs from the metadata provider are controlled.
// Test the chosen ID before attempting any playback.
for (const row of require('./tvp-sample.json')) {
  test('TVP sample: '+row.title+' ('+row.year+')',async()=>{
    const seen=[];
    const {ctx}=metadataProvider(u=>{
      if(u.hostname==='api.themoviedb.org')return row.type==='tv'?
        {name:row.title,first_air_date:String(row.year)}:{title:row.title,release_date:String(row.year)};
      if(u.pathname.includes('/search/'))return {items:row.item?[row.item]:[]};
      if(u.pathname.endsWith('/seasons'))return row.seasons;
      if(u.pathname.endsWith('/episodes'))return [row.episode];
      if(u.pathname.endsWith('/videos/playlist')){
        seen.push(+u.pathname.split('/')[3]);return {sources:{}};
      }
      return row.item;
    });
    await ctx.getStreams('123',row.type,1,1);
    assert.deepEqual(seen,row.expected?[row.expected]:[]);
  });
}

test('TMDB find resolves only a unique IMDb record of the right type',async()=>{
  for(const movies of [[],[{id:123}],[{id:123},{id:456}]]){
    const {ctx,calls}=metadataProvider(u=>{
      if(u.pathname.includes('/find/'))return {movie_results:movies,tv_results:[{id:456}]};
      if(u.hostname==='api.themoviedb.org')return {title:'Próba',release_date:'2021'};
      return {items:[]};
    });
    await ctx.getStreams('imdb:tt1234567','movie');
    assert.equal(new URL(calls[0]).pathname,'/3/find/tt1234567');
    assert.equal(calls.length,movies.length===1?3:1);
    if(movies.length===1)assert.equal(new URL(calls[1]).pathname,'/3/movie/123');
  }
});
test('Nuvio episode suffix must agree with separate season parameters',async()=>{
  const {ctx,calls}=metadataProvider(()=>({name:'Test',first_air_date:'2000',items:[]}));
  await ctx.getStreams('tmdb:123:2:4','series',2,3);
  await ctx.getStreams('tmdb:123:2:4','movie');
  assert.equal(calls.length,0);
  await ctx.getStreams('tmdb:123:2:4','series');
  assert.equal(calls.length,2);
});
test('Simplified keyword still requires the complete title and year',async()=>{
  for(const name of ['Tytuł','Tytuł. Dodatek']){
    const {ctx,calls}=metadataProvider(u=>{
      if(u.hostname==='api.themoviedb.org')return {title:'Tytuł: Dodatek',release_date:'2003'};
      if(u.pathname.includes('/search/'))return {items:u.searchParams.get('keyword')==='Tytuł Dodatek'?[{id:7,title:name,year:2003}]:[]};
      if(u.pathname.endsWith('/7'))return {title:name,id:7,year:2003};
      return {sources:{}};
    });
    await ctx.getStreams(12,'movie');
    assert.equal(calls.some(x=>x.includes('/7/videos/')),name!=='Tytuł');
  }
});
test('Absolute numbering crosses TVP folders, ignores specials, rejects gaps and conflicts',async()=>{
  const seasons=[{season_number:0,episode_count:3},{season_number:1,episode_count:98},{season_number:2,episode_count:9}];
  const {ctx}=metadataProvider(u=>u.pathname.endsWith('/seasons')?
    [{id:1,title:'1–100',number:1},{id:2,title:'101–200',number:2}]:
    u.pathname.includes('/1/episodes')?[{number:99,id:510,title:'odc. 99'}]:
    [{number:101,id:512,title:'odc. 101'}]);
  const pick=(sn,ep,list)=>ctx.getSerialEpisode({id:9},sn,ep,list);
  assert.equal((await pick(2,1,seasons)).id,'510');
  assert.equal((await pick(2,3,seasons)).id,'512');
  assert.equal(await pick(2,2,seasons),null);
  assert.equal(await pick(2,10,seasons),null);
  assert.equal(await pick(2,3,[seasons[2]]),null);
  assert.equal(await pick(2,3,[...seasons,seasons[1]]),null);
  assert.equal(await pick(2,3,undefined),null);
});
test('A pilot from another year and a different TVP id cannot confirm year exceptions',async()=>{
  const {ctx}=metadataProvider(u=>u.pathname.endsWith('/seasons')?
    [{id:1,title:'1–100',display:'1 - 100',number:1}]:[{id:8,number:1,year:2010}]);
  assert.equal(await ctx.getSerialEpisode({id:42,checkPilot:true,year:2000},1,1),null);
  assert.equal(ctx.verifiedPremiere({title:'Komisarz Alex',id:111},2011,2012),false);
  assert.equal(ctx.verifiedPremiere({title:'Inny',id:277681},2011,2012),false);
});
test('HLS checks high, middle and lowest, never requests segments',async()=>{
  const {ctx,calls}=metadataProvider(u=>u.pathname==='/0.m3u8'?'#EXTM3U\n#EXTINF:4,\nx.ts':'bad');
  const body='#EXTM3U\n'+[240,360,540,720,1080].map((h,i)=>
    '#EXT-X-STREAM-INF:BANDWIDTH=200000,RESOLUTION=1920x'+h+'\n'+i+'.m3u8').join('\n');
  assert.equal(await ctx.checkVariant(body,'https://cdn.invalid/main.m3u8'),true);
  assert.deepEqual(calls.map(x=>new URL(x).pathname),['/4.m3u8','/2.m3u8','/0.m3u8']);
});
test('Single HLS variant retries a transient error once, never a 403',async()=>{
  for(const status of [503,403]){
    let count=0;
    const {ctx}=metadataProvider(u=>{
      if(u.hostname==='vod.tvp.pl')return {sources:{HLS:'//cdn.invalid/master.m3u8'}};
      if(u.pathname==='/master.m3u8')return '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=30000\na.m3u8';
      if(++count===1)throw Object.assign(Error('failure'),{status});
      return '#EXTM3U\n#EXTINF:3,\npart.ts';
    });
    const data=await ctx.playlistStreams('4','Film');
    assert.equal(count,status===503?2:1);
    assert.equal(data.length,status===503?1:0);
    if(data.length)assert.equal(data[0].url,'https://cdn.invalid/master.m3u8');
  }
});

test('Refresh a stale HLS address once, never replay a rejected URL or retry access denials', async()=>{
  for(const mode of ['ip','gone','same','denied','protected','child','twice']){
    const {ctx}=metadataProvider(()=>{});
    let api=0,probes=0;
    ctx.fetch=async (url,options)=>{
      assert.equal(options.headers['User-Agent'],undefined);
      options.headers['User-Agent']='bridge';
      if(url.includes('/videos/playlist')){
        assert.equal(options.headers['Cache-Control'],'no-cache');
        api++;
        return {ok:true,json:async()=>({sources:{HLS:'https://test.invalid/'+(api===1||mode==='same'?'old':'new')+'.m3u8'}})};
      }
      probes++;
      if(mode==='child' && url.includes('old'))return {ok:true,url,text:async()=>'#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=500\nchild.m3u8'};
      if(mode==='protected')return {ok:true,url,text:async()=>'#EXTM3U\n#EXT-X-KEY:METHOD=SAMPLE-AES\n#EXTINF:4,\nx.ts'};
      if(url.includes('new') && mode!=='twice')return {ok:true,url,text:async()=>'#EXTM3U\n#EXTINF:4,\nx.ts'};
      return {ok:false,status:mode==='gone'?410:403,headers:{get:()=>mode==='denied'?null:'IP diff'}};
    };
    const streams=await ctx.playlistStreams(23,'Film');
    assert.equal(api,['protected','denied'].includes(mode)?1:2,mode);
    assert.equal(probes,mode==='child'?3:mode==='same'?1:api,mode);
    assert.equal(streams.length,['child','ip','gone'].includes(mode)?1:0,mode);
    if(streams.length){
      assert.equal(streams[0].url,'https://test.invalid/new.m3u8');
      assert.equal(streams[0].headers['User-Agent'],undefined);
    }
  }
});
test('Reject HTTP downgrade on child playlist redirect',async()=>{
  const {ctx}=metadataProvider(()=>{});
  ctx.fetch=async()=>({ok:true,url:'http://test.invalid/child',text:async()=>'#EXTM3U\n#EXTINF:4,\nx.ts'});
  assert.equal(await ctx.checkVariant('#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=123\nv.m3u8','https://test.invalid/main'),false);
});
test('Large movie search narrows by year and still checks details',async()=>{
  for(const year of [1996,2001]){
    const movie={id:342392,title:'Film',year:1996};
    const {ctx,calls}=metadataProvider(u=>{
      if(u.pathname.endsWith('/342392'))return {...movie,year};
      if(u.searchParams.get('keyword')==='Film 1996')return {items:[movie]};
      return {items:[movie],meta:{totalCount:4424}};
    });
    const data=await ctx.tvpSearch('Film','movie',1996);
    assert.equal(data.length,year===1996?1:0);
    assert.equal(calls.length,3);
  }
});
test('Same movie title and year require a shared broadcast ID and runtime to merge',async()=>{
  for(const [code,duration,expected] of [['AUD-123',4885,1],['AUD-124',4885,0],['AUD-123',4210,0],[null,4885,0]]){
    const rows=[1,2].map(id=>({title:'Zielone kasztany',id,year:1985,type:'VOD'}));
    const {ctx}=metadataProvider(u=>u.pathname.includes('/search/')?rows:
      u.pathname.endsWith('/1')?{...rows[0],szarpId:'AUD-123',duration:4885}:{...rows[1],szarpId:code,duration});
    const result=await ctx.tvpSearch(rows[0].title,'movie',1985);
    assert.equal(result.length,expected);
    if(expected)assert.equal(result[0].id,2);
  }
});

test('Year suffix must agree with movie details. Skip hidden, wrong type and non-video entries', async()=>{
  for(const [suffix,change,expected] of [
    [2023,{},1],[2021,{},0],[2023,{hidden:true},0],[2023,{premium:true},0],
    [2023,{type:'SERIAL'},0],[2023,{video:false},0],[2023,{year:2021},0]
  ]){
    const {ctx,calls}=metadataProvider(u=>{
      if(u.hostname==='api.themoviedb.org')return {title:'Próba',release_date:'2023-01-01'};
      if(u.pathname.endsWith('/search/VOD'))return [{id:9,title:'Próba ('+suffix+')',type:'VOD',year:2023,...change}];
      if(u.pathname.endsWith('/vods/9'))return {id:9,type:'VOD',title:'Próba',year:2023};
      if(u.pathname.endsWith('/9/videos/playlist'))return {sources:{HLS:'https://test.invalid/m.m3u8'}};
      if(u.pathname==='/m.m3u8')return '#EXTM3U\n#EXTINF:4,\npart.ts';
      throw Error('unexpected path');
    });
    assert.equal((await ctx.getStreams('123','movie')).length,expected);
    assert.equal(calls.filter(s=>s.includes('/videos/playlist')).length,expected);
  }
});

function programmeFixture(episodes,override={},folder='Wydania',year=0) {
  const parent={id:19,title:'Wiadomości lokalne',type:'SERIAL',mainCategory:{id:205},year,video:false};
  return metadataProvider(u=>{
    if(u.pathname==='/3/find/tt1000000')return {tv_results:[{id:123}]};
    if(u.pathname==='/3/tv/123')return {id:123,name:parent.title,first_air_date:'1994-01-01'};
    if(u.pathname==='/3/tv/123/season/2/episode/3')return {
      show_id:123,season_number:2,episode_number:3,air_date:'2026-03-07',...override};
    if(u.pathname.endsWith('/search/SERIAL'))return [parent];
    if(u.pathname.endsWith('/serials/19'))return parent;
    if(u.pathname.endsWith('/19/seasons'))return [{id:22,title:folder,number:2,display:'305 - 301'},
      {id:20,title:'Extra',number:1,display:'3 - 1'}];
    if(u.pathname.endsWith('/22/episodes'))return episodes;
    if(u.pathname.endsWith('/42/videos/playlist'))return {sources:{HLS:'https://test.invalid/m.m3u8'}};
    if(u.pathname==='/m.m3u8')return '#EXTM3U\n#EXTINF:4,\npart.ts';
    throw Error('unexpected path');
  });
}
test('An explicit air date outranks the release window and TVP folder number, including IMDb input',async()=>{
  const {ctx,calls}=programmeFixture([
    {id:40,number:303,title:'04.03.2026',since:'2026-03-07'},
    {id:42,number:305,title:'07.03.2026, 17:00',since:'2026-02-21T00:00:00+01:00',season:{id:22}}]);
  const streams=await ctx.getStreams('imdb:tt1000000','series',2,3);
  assert.equal(streams.length,1);
  assert.match(streams[0].title,/2026-03-07/);
  assert.equal(calls.filter(u=>u.includes('/videos/playlist')).length,1);
  assert.ok(calls.some(u=>u.includes('/42/videos/playlist')));
});
test('Reject conflicting or ambiguous air dates, access restrictions, foreign folders and shows',async()=>{
  const item={id:42,number:303,title:'07.03.2026',since:'2026-03-07'};
  for(const [rows,override] of [
    [[item,{...item,id:45}]], [[{...item,title:'08.03.2026'}]], [[{...item,paid:true}]],
    [[{...item,season:{id:9}}]], [[{...item,serial:{id:1}}]], [[item],{episode_number:4}],
    [[item],{show_id:1}], [[item],{season_number:1}], [[item],{air_date:null}],
    [[{...item,title:'Wydanie poranne'}]]
  ]){
    const {ctx,calls}=programmeFixture(rows,override);
    assert.equal((await ctx.getStreams('123','tv',2,3)).length,0);
    assert.ok(!calls.some(u=>u.includes('/videos/playlist')));
  }
});
test('Rolling edition notation requires both numbers and a matching date',async()=>{
  for (const [title,since,count] of [['odc. 3/2','2026-03-07',1],['odc. 2/3','2026-03-07',0],
      ['odc. 3/2','2026-03-06',0],['odc. 3/4','2026-03-07',0]]){
    const {ctx}=programmeFixture([{id:42,number:305,title,since}],{},'Odcinki',2026);
    assert.equal((await ctx.getStreams('123','tv',2,3)).length,count);
  }
});
test('Adaptive master checks the default audio for the selected group and retains the master URL',async()=>{
  for(const [audio,count] of [['#EXTM3U\n#EXTINF:4,\ns.aac',1],['<html>',0],
      ['#EXTM3U\n#EXT-X-KEY:METHOD=SAMPLE-AES\n#EXTINF:4,\ns.aac',0]]){
    const master='https://test.invalid/f/main.m3u8';
    const {ctx,calls}=metadataProvider(u=>{
      if(u.pathname.endsWith('/videos/playlist'))return {sources:{HLS:master}};
      if(u.pathname==='/f/main.m3u8')return ['#EXTM3U',
        '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="x",NAME="Other",DEFAULT=YES,URI="other.m3u8"',
        '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a",NAME="EN",DEFAULT=NO,URI="en.m3u8"',
        '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a",NAME="PL",DEFAULT=YES,URI="../audio/pl.m3u8?q=1,2"',
        '#EXT-X-STREAM-INF:BANDWIDTH=4000000,AUDIO="a"','video.m3u8'].join('\n');
      if(u.pathname==='/f/video.m3u8')return '#EXTM3U\n#EXTINF:5,\ns.ts';
      if(u.pathname==='/audio/pl.m3u8')return audio;
      throw Error('unexpected path');
    });
    const result=await ctx.safePlaylist('42','Film');
    assert.equal(result.length,count);
    if(count)assert.equal(result[0].url,master);
    assert.deepEqual(calls.slice(1),[master,'https://test.invalid/f/video.m3u8','https://test.invalid/audio/pl.m3u8?q=1,2']);
  }
});
test('Only safe HTTPS audio or variant URLs may be resolved without a URL constructor',()=>{
  const {ctx}=metadataProvider(()=>null);
  for(const path of ['http://test.invalid/m','//example.org@test.invalid/','https://x@y/z','file:///tmp/x','///x','bad path'])
    assert.equal(ctx.variantUrl('https://test.invalid/master.m3u8',path),null);
});
test('A later TVP production year requires a dated match inside the exact edition', async()=>{
  for(const [folder,n] of [['2. edycja',1],['3. edycja',0],['Extra',0]]){
    const {ctx}=programmeFixture([{id:42,title:'odc. 3',number:3,since:'2026-03-07T22:15:00+01:00'}],{},folder,2026);
    assert.equal((await ctx.getStreams('123','tv',2,3)).length,n);
  }
});

test('Refresh expired HLS even when another source is malformed',async()=>{
  const {ctx}=metadataProvider(()=>{});
  let api=0;
  const calls=[];
  ctx.fetch=async (url,{headers})=>{
    if(url.includes('/videos/playlist')){
      api++;
      return {ok:true,json:async()=>({sources:{HLS:(api===1?['expired','bad']:['new','bad']).map(s=>'https://test.invalid/'+s)}})};
    }
    calls.push(url.split('/').pop());
    if(url.endsWith('expired'))return {ok:false,status:410};
    return {ok:true,url,text:async()=>url.endsWith('bad')?'invalid':'#EXTM3U\n#EXTINF:4,\nx.ts'};
  };
  const streams=await ctx.playlistStreams(42,'Test');
  assert.equal(streams.length,1);
  assert.deepEqual(calls,['expired','bad','new']);
});
test('Skip malformed audio group and test a different rendition without rechecking the same audio',async()=>{
  const {ctx,calls}=metadataProvider(u=>{
    if(u.pathname==='/a.m3u8')return 'invalid';
    return '#EXTM3U\n#EXTINF:4,\npart.ts';
  });
  const master=['#EXTM3U','#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a",URI="a.m3u8"',
    '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="b",URI="b.m3u8"',
    '#EXT-X-STREAM-INF:BANDWIDTH=400,AUDIO="a"','1.m3u8',
    '#EXT-X-STREAM-INF:BANDWIDTH=300,AUDIO="a"','2.m3u8',
    '#EXT-X-STREAM-INF:BANDWIDTH=200,AUDIO="b"','3.m3u8'].join('\n');
  assert.ok(await ctx.checkVariant(master,'https://test.invalid/m.m3u8',{}));
  assert.deepEqual(calls.map(u=>new URL(u).pathname),['/1.m3u8','/a.m3u8','/3.m3u8','/b.m3u8']);
});
