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
