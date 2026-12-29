// Player.pl for Nuvio. Public HLS only. No account data or persistent state.
var API = 'https://player.pl/playerapi/';
var HEADERS = {Referer:'https://player.pl/', Accept:'application/json'};
function diagnostic(code) { console.log('[Player.pl] ' + code); }
function getJson(url) {
  return fetch(url,{headers:{Accept:'application/json'}}).then(function(r){
    if (!r.ok) throw Error('HTTP '+r.status);
    return r.json();
  });
}
function api(path, query) {
  return getJson(API + path + '?platform=BROWSER&4K=true' + (query || ''));
}
function cleanText(value) {
  return String(value || '').replace(/&amp;/g, '&').replace(/&#0?39;/g, "'")
    .replace(/&quot;/g, '"').replace(/&#(\d+);/g, function (_, code) {
      return String.fromCharCode(Number(code));
    }).replace(/&lt;/g, '<').replace(/&gt;/g, ' ')
    .replace(/\s+/g, ' ').trim();
}
function normalizeTitle(value) {
  var result = cleanText(value).toLowerCase().replace(/ł/g, 'l');
  try { result = result.normalize('NFD').replace(/[\u0300-\u036f]/g, ''); } catch (_) {}
  return result.replace(/[^a-z0-9]+/g, '');
}

function metadata(id, tv) {
  if (typeof TMDB_API_KEY === 'undefined' || !TMDB_API_KEY) return Promise.resolve(null);
  var root='https://api.themoviedb.org/3/', query='?language=pl-PL&api_key='+encodeURIComponent(TMDB_API_KEY);
  if (/^tt\d{7,10}$/.test(id)) {
    return getJson(root+'find/'+id+query+'&external_source=imdb_id').then(function(info){
      return one(tv ? info.tv_results : info.movie_results);
    });
  }
  if (!/^[1-9]\d*$/.test(id)) return Promise.resolve(null);
  return getJson(root+(tv?'tv/':'movie/')+id+query).then(function(info){
    return info && String(info.id)===id ? info : null;
  });
}
function one(rows) { return Array.isArray(rows) && rows.length===1 ? rows[0] : null; }
function available(x) {
  return !!x && Number.isSafeInteger(x.id) && x.id>0 && x.active===true && x.payable===false &&
    !x.loginRequired && !x.ncPlus && !x.premium && !x.drmProtected;
}
function identity(x,type,title,year) {
  return available(x) && x.type===type && normalizeTitle(x.title)===normalizeTitle(title) && +x.year===year;
}
function episodeOf(x,show,s,e) {
  return available(x) && x.type==='EPISODE' && +x.episode===e && x.season &&
    +x.season.number===s && x.season.serial && x.season.serial.id===show.id;
}
function select(show,s,e) {
  if (show.type==='VOD') return Promise.resolve(show);
  var root='product/vod/serial/'+show.id+'/season/';
  return api(root+'list').then(function(rows){
    var folder=one(rows.filter(function(r){return r.type==='SEASON' && +r.number===s && Number.isSafeInteger(r.id);}));
    if (!folder) return null;
    return api(root+folder.id+'/episode/list').then(function(items){
      return one(items.filter(function(x){return episodeOf(x,show,s,e) && x.season.id===folder.id;}));
    });
  });
}
function request(url) {
  return fetch(url,{headers:{Referer:HEADERS.Referer,Accept:'*/*'}}).then(function(r){
    if (!r.ok) throw Error('HTTP '+r.status);
    return r.text().then(function(body){return {body:body,url:r.url||url};});
  });
}
var REQUEST_ATTEMPTS=1;
function inspectHlsManifest(candidate) {
  var probe = probeHls(candidate);
  // Some hosts have no JS timers and enforce their own network timeout.
  if (typeof setTimeout !== 'function' || typeof clearTimeout !== 'function') return probe;
  return new Promise(function (resolve) {
    var timer = setTimeout(function () {
      diagnostic('PLAYER_HLS_TIMEOUT: source ' + (candidate.index + 1));
      resolve(null);
    }, 16000);
    probe.then(function (value) { clearTimeout(timer); resolve(value); });
  });
}
function protectedHls(manifest) {
  return /^[ \t]*#EXT-X-(?:SESSION-)?KEY:.*(?:METHOD=SAMPLE-AES|KEYFORMAT="(?!identity")|URI="skd:)/im.test(manifest);
}
function variantUrl(base, path) {
  if (!path || /[\s<>"{}\\\x00-\x1f]/.test(path) ||
      (/^[a-z][a-z0-9+.-]*:/i.test(path) && !/^https:\/\//i.test(path)) ||
      (/^(?:https:)?\/\//i.test(path) && !/^(?:https:)?\/\/[^/?#@]+(?:[/?#]|$)/i.test(path))) return null;
  if (typeof URL === 'function') {
    try {
      var target = new URL(path, base);
      if (target.protocol === 'https:' && target.href) return target.href;
    } catch (_) {}
  }
  // Some Nuvio runtimes do not provide the URL constructor.
  if (/^https:\/\//i.test(path)) return path;
  if (/^\/\//.test(path)) return 'https:' + path;
  var origin = base.match(/^https:\/\/[^/?#]+/i);
  if (!origin) return null;
  if (path.charAt(0) === '?') return base.split(/[?#]/)[0] + path;
  var relative = path.charAt(0) === '/' ? path :
    base.slice(origin[0].length).split(/[?#]/)[0].replace(/[^/]*$/, '') + path;
  var suffix = relative.match(/[?#].*$/);
  var parts = [];
  relative.split(/[?#]/)[0].split('/').forEach(function (piece) {
    if (piece === '..') parts.pop();
    else if (piece && piece !== '.') parts.push(piece);
  });
  return origin[0] + '/' + parts.join('/') + (suffix ? suffix[0] : '');
}
// The player receives the master so it can switch quality and retain audio.
// Only check the selected group's default track, not unrelated languages.
function checkAudio(media, group, base) {
  if (!group) return Promise.resolve(true);
  var tracks = media.filter(function (line) {
    var id = line.match(/[:,]GROUP-ID="([^"]+)"/);
    return id && id[1] === group;
  });
  if (!tracks.length) return Promise.resolve(false);
  var track = tracks.filter(function (line) { return /[:,]DEFAULT=YES(?:,|$)/.test(line); })[0] || tracks[0];
  if (!/[:,]URI=/.test(track)) return Promise.resolve(true); // muxed
  var uri = track.match(/[:,]URI="([^"]+)"/);
  var url = uri && variantUrl(base, uri[1]);
  if (!url || url === base) return Promise.resolve(false);
  return request(url, 'hls', 1).then(function (response) {
    var ok = /^https:\/\//i.test(response.url) && validHls(response.body) &&
      /^[ \t]*#EXTINF:/m.test(response.body) && !protectedHls(response.body);
    if (!ok) diagnostic('PLAYER_HLS_AUDIO_INVALID');
    return ok;
  });
}
function checkVariant(manifest, base, candidate) {
  var audio = [], groups = Object.create(null), group, failedAudio = Object.create(null);
  var variants = [], heights = Object.create(null), pending = false, height = 0;
  manifest.split(/\r?\n/).forEach(function (raw) {
    var line = raw.trim();
    if (line.indexOf('#EXT-X-MEDIA:') === 0 && /[:,]TYPE=AUDIO(?:,|$)/.test(line)) audio.push(line);
    if (line.indexOf('#EXT-X-STREAM-INF:') === 0) {
      group = (line.match(/[:,]AUDIO="([^"]+)"/) || [])[1];
      pending = true;
      height = Number((line.match(/RESOLUTION=\d+x(\d+)/i) || [])[1]) || 0;
    }
    else if (pending && line && line.charAt(0) !== '#') {
      var url = variantUrl(base, line);
      if (url && url !== base && variants.indexOf(url) < 0) { variants.push(url); heights[url] = height; groups[url] = group; }
      pending = false;
    }
  });
  variants.sort(function (a,b) { return heights[b] - heights[a]; });
  // Spread probes across the ladder instead of sampling only the top bitrates.
  if (variants.length > 3) variants = [variants[0], variants[Math.floor(variants.length / 2)], variants[variants.length - 1]];
  // Probe at most three playlists, highest advertised resolution first.
  function probe(index) {
    if (index >= variants.length || index >= 3) return Promise.resolve(false);
    var audioId = groups[variants[index]];
    if (audioId && failedAudio[audioId]) return probe(index + 1);
    // Retry transient network errors once when no lower variant exists.
    return request(variants[index], 'hls', variants.length === 1 ? 1 : REQUEST_ATTEMPTS).then(function (response) {
      if (!/^https:\/\//i.test(response.url)) return probe(index + 1);
      var body = response.body;
      if (protectedHls(body)) { diagnostic('PLAYER_HLS_PROTECTED'); return false; }
      if (validHls(body) && /^[ \t]*#EXTINF:/m.test(body)) {
        return checkAudio(audio, audioId, base).then(function (ok) {
          if (ok) return true;
          failedAudio[audioId] = true;
          return probe(index + 1);
        });
      }
      return probe(index + 1);
    }, function (error) {
      diagnostic('PLAYER_HLS_VARIANT_HTTP: ' + (error.status || 0));
      if (error.ipMismatch || error.status === 410) {
        if (candidate) candidate.stale = true;
        return false;
      }
      if (error.status === 429 || error.status === 403 || error.status === 401) return false;
      return probe(index + 1);
    });
  }
  return probe(0);
}
function validHls(manifest) {
  if (typeof manifest !== 'string') return false;
  var lines = manifest.trim().split(/\r?\n/);
  if (lines[0].trim() !== '#EXTM3U') return false;
  var kind = '', pending = false, count = 0;
  for (var i = 1; i < lines.length; i++) {
    var line = lines[i].trim();
    if (!line) continue;
    if (/^#EXT-X-STREAM-INF:/.test(line)) {
      if (pending || kind === 'media' || !/(?:[:,])\s*BANDWIDTH=[1-9]\d*(?:,|$)/.test(line)) return false;
      kind = 'master';
      pending = true;
    } else if (/^#EXTINF:/.test(line)) {
      if (pending || kind === 'master' || !/^#EXTINF:\d+(?:\.\d+)?,/.test(line)) return false;
      kind = 'media';
      pending = true;
    } else if (line.charAt(0) !== '#') {
      // A variant or segment can be a relative URI, including a signed query.
      if (!pending || /[\s<>"{}\\\x00-\x1f]/.test(line) ||
          (/^[a-z][a-z0-9+.-]*:/i.test(line) && !/^https:\/\/[^/?#]+/i.test(line))) return false;
      pending = false;
      count++;
    }
  }
  return count > 0 && !pending;
}
function probeHls(candidate) {
  return request(candidate.src, 'hls', 1).then(function (response) {
    var manifest = response.body;
    if (protectedHls(manifest)) {
      diagnostic('PLAYER_HLS_PROTECTED');
      return null;
    }
    if (!/^https:\/\//i.test(response.url) || !validHls(manifest)) {
      diagnostic('PLAYER_HLS_INVALID: source ' + (candidate.index + 1));
      return null;
    }
    var height = 0, bandwidth = 0, match;
    var resolutions = /RESOLUTION=\d+x(\d+)/gi;
    while ((match = resolutions.exec(manifest)) !== null) height = Math.max(height, Number(match[1]) || 0);
    var bitrates = /(?:AVERAGE-)?BANDWIDTH=(\d+)/gi;
    while ((match = bitrates.exec(manifest)) !== null) bandwidth = Math.max(bandwidth, Number(match[1]) || 0);
    var isMaster = /#EXT-X-STREAM-INF\s*:/i.test(manifest);
    var result = {
      source: candidate.source, src: candidate.src, index: candidate.index,
      score: height || candidate.score, bandwidth: bandwidth,
      isMaster: isMaster, inspected: true
    };
    if (!isMaster) return result;
    return checkVariant(manifest, response.url, candidate).then(function (valid) {
      if (!valid) diagnostic('PLAYER_HLS_VARIANT: no usable variant in sample');
      return valid ? result : null;
    });
  }).catch(function (error) {
    if (error && (error.ipMismatch || error.status === 410)) candidate.stale = true;
    diagnostic('PLAYER_HLS_HTTP: inspection failed for source #' + (candidate.index + 1) +
      ': ' + (error && error.message ? error.message : String(error)));
    return null;
  });
}

function play(item,title) {
  return api('product/'+item.id+'/player/configuration','&type=MOVIE').then(function(config){
    if (!config || config.mandatoryAdvertising!==false || config.loginRequired || config.error || config.code) {
      diagnostic('PLAYER_CONFIGURATION_REQUIRED');
      return [];
    }
    return api('item/'+item.id+'/playlist','&type=MOVIE&device=PC').then(function(data){
      var m=data && data.movie, v=m && m.video, p=m && m.custom && m.custom.product;
      if (!p || p.id!==item.id || p.payable || p.loginRequired || !v || v.is_protected!==false ||
          v.is_trailer!==false || v.is_live || v.drm || v.encrypted || data.error || data.code) return [];
      var ad=m.advertising;
      if (ad && (ad.ad_server || (ad.ad_breaks && Object.keys(ad.ad_breaks).length))) return [];
      var h=v.sources && v.sources.hls, src=h && h.url;
      if (!h || h.drm || h.is_protected || typeof src!=='string' ||
          !/^https:\/\/(?:[a-z0-9-]+\.)*(?:redcdn\.pl|player\.pl|cdntvn\.pl)\/[^\s\\]+$/i.test(src)) return [];
      return inspectHlsManifest({src:src,source:h,index:0,score:0}).then(function(ok){
        return ok ? [{name:'Player.pl',title:title+' — HLS',quality:'HLS',url:src,
          headers:{Referer:HEADERS.Referer,Accept:'*/*'}}] : [];
      });
    });
  });
}
function getStreams(id,type,season,episode) {
  var tv=type==='tv'||type==='series', s=+season, e=+episode;
  var parts=String(id).trim().toLowerCase().match(/^(?:(?:tmdb[:\/])?([1-9]\d*)|(?:imdb:)?(tt\d{7,10}))(?::(\d+):(\d+))?$/);
  if(!parts || (!tv && type!=='movie')) return Promise.resolve([]);
  if(parts[3]!=null){
    if(!tv || (season!=null && s!==+parts[3]) || (episode!=null && e!==+parts[4])) return Promise.resolve([]);
    s=+parts[3]; e=+parts[4];
  }
  if(tv && (!Number.isSafeInteger(s)||!Number.isSafeInteger(e)||s<1||e<1)) return Promise.resolve([]);
  return Promise.resolve().then(function(){return metadata(parts[1]||parts[2],tv);}).then(function(info){
    if(!info) return [];
    var title=cleanText(tv?info.name:info.title), year=+String(tv?info.first_air_date:info.release_date).slice(0,4);
    if(!normalizeTitle(title)||!(year>=1880 && year<=2200))return [];
    var kind=tv?'SERIAL':'VOD';
    return api('item/search','&keyword='+encodeURIComponent(title)+'&version=V3').then(function(rows){
      var hit=one(rows.filter(function(row){return row.type===kind && identity(row.element,kind,title,year);}));
      if (!hit) return [];
      var show=hit.element;
      return select(show,s,e).then(function(item){
        if(!item) return [];
        return api('product/vod/'+item.id).then(function(detail){
          if(!available(detail)||detail.id!==item.id||detail.loginRequired!==false||!detail.video||!detail.movie) return [];
          if(tv ? !episodeOf(detail,show,s,e) || detail.season.id!==item.season.id :
            !identity(detail,'VOD',title,year)) return [];
          return play(detail,title+(tv?' S'+s+'E'+e:''));
        });
      });
    });
  }).catch(function(){diagnostic('PLAYER_UNAVAILABLE');return [];});
}
module.exports={getStreams:getStreams};
