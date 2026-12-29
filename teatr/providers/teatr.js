/* Teatr Telewizji. Nuvio JS (QuickJS/Hermes). No storage or external player URLs. */
var API = 'https://vod.tvp.pl/api/products/';
var REF = 'https://vod.tvp.pl/';
function logStage(code) {
  try { console.log('[Teatr] ' + code); } catch (_) {}
}
function sourceId(input) {
  // 9202202 + eight digits. Keep a string throughout. Never use bare TVP IDs as TMDB IDs.
  var match = /^9202202([0-9]{8})$/.exec(String(input).replace(/^(?:movie|tmdb):/, ''));
  if (!match || Number(match[1]) < 1) return '';
  return String(Number(match[1]));
}
function locked(x) {
  return !x || x.hidden || x.loginRequired || x.payable || x.isPaid || x.premium ||
    /^(PAID|PREMIUM|SUBSCRIPTION)$/i.test(String(x.accessType || ''));
}
function protectedContent(x) {
  if (!x || typeof x !== 'object') return false;
  return Object.keys(x).some(function(k) {
    var v = x[k];
    if (/^(drm|drmprotected|widevine|playready|fairplay|license|license_?url|keysystem|encryption|protection(type)?|contentprotection)$/i.test(k) &&
        v != null && !/^(?:false|0|none|clear|)$/i.test(String(v)) &&
        !(typeof v === 'object' && !Object.keys(v).length)) return true;
    return protectedContent(v);
  });
}
function load(url, kind) {
  return fetch(url, {method:'GET',headers:{Referer:REF,Accept:kind==='media'?'*/*':'application/json','Cache-Control':'no-cache'}})
    .then(function(r) {
      if (!r || !r.ok) {
        var e = new Error('TVP');
        e.status = r && r.status;
        e.stage = kind;
        throw e;
      }
      return kind==='media' ? r.text() : r.json();
    });
}
function pick(data,kind) {
  var options = [].concat((data.sources && data.sources[kind]) || []);
  for (var i=0;i<options.length;i++) {
    var h=options[i];
    if(locked(h)) continue;
    var url=typeof h==='string'?h:(h.src||h.url||'');
    if(typeof url!=='string') continue;
    if(/^\/\//.test(url)) url='https:'+url;
    if(!/^https:\/\/(?:[a-z0-9-]+\.)+tvp\.pl\/[^\s"<>\\]+$/i.test(url)) continue;
    if((kind==='HLS'?/\.m3u8(?:\?|$)/i:/\.mpd(?:\?|$)/i).test(url.split('?')[0])) return url;
  }
  return '';
}
// The TV runtime does not always have a URL constructor.
function relativePlaylist(base,part) {
  if(!/^[a-zA-Z0-9._~-]+\.m3u8(?:\?[^#\s]*)?$/.test(part)) return '';
  return base.split('?')[0].replace(/[^/]+$/,part);
}
function playable(master,url) {
  if(!/^\s*#EXTM3U/.test(master)||/#EXT-X-(?:SESSION-)?KEY:/i.test(master)) return Promise.resolve(false);
  if(!/#EXT-X-STREAM-INF:/i.test(master))return Promise.resolve(/#EXTINF:[^\r\n]*\r?\n[^#\s]/.test(master));
  var re=/#EXT-X-STREAM-INF:([^\r\n]+)\r?\n([^#\r\n]+)/g,m,top=null,peak=-1;
  while((m=re.exec(master))!==null){
    var score=Number((m[1].match(/BANDWIDTH=(\d+)/)||[])[1]||0);
    if(score>peak){peak=score;top=m;}
  }
  if(!top)return Promise.resolve(false);
  var path=relativePlaylist(url,top[2].trim());
  if(!path)return Promise.resolve(false);
  return load(path,'media').then(function(v) {
    return /^\s*#EXTM3U/.test(v)&&/#EXTINF:[^\r\n]*\r?\n[^#\s]/.test(v)&&!/#EXT-X-(?:SESSION-)?KEY:/i.test(v);
  });
}
function resolveSource(product,refresh) {
  return load(API+product.id+'/videos/playlist?platform=BROWSER&videoType=MOVIE','playlist').then(function(data) {
    if(locked(data)||protectedContent(data)) {logStage('ACCESS');return [];}
    if(data.externalVideo && data.externalVideo.externalUid && product.externalUid &&
        String(data.externalVideo.externalUid)!==String(product.externalUid)) {logStage('ID');return [];}
    var hls=pick(data,'HLS');
    var url=hls||pick(data,'DASH');
    if(!url) {logStage('NO_SOURCE');return [];}
    return load(url,'media').then(function(body) {
      if(hls) return playable(body,url);
      return /<MPD\b/.test(body) && /<Representation\b/.test(body) && !/ContentProtection|pssh/i.test(body);
    }).then(function(ok) {
      if(!ok){logStage('FORMAT');return [];}
      var quality=hls?'HLS':'DASH';
      return [{name:'Teatr Telewizji',title:product.title,quality:quality,
        url:url,headers:{Referer:REF,Accept:'*/*'}}];
    }).catch(function(e) {
      if(!refresh && e.status===410) return resolveSource(product,true);
      throw e;
    });
  });
}
function getStreams(id,type) {
  var key=sourceId(id);
  if(!key || String(type).toLowerCase()!=='movie') return Promise.resolve([]);
  return Promise.resolve().then(function() {
    return load(API+'vods/'+key+'?lang=pl&platform=BROWSER','product');
  }).then(function(x) {
    if(locked(x)||x.payable!==false||x.loginRequired!==false||x.video!==true||protectedContent(x)||
       x.type!=='VOD'||String(x.id)!==key||!x.mainCategory||x.mainCategory.id!==202||
       typeof x.title!=='string'||!x.title.trim()) {logStage('UNAVAILABLE');return [];}
    return resolveSource(x,false);
  }).catch(function(e) { logStage((e.stage||'NETWORK')+' '+(Number(e.status)||0));return []; });
}
module.exports={getStreams:getStreams};
