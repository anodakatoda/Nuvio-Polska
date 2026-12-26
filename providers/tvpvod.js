/**
 * TVP VOD PL — Nuvio JavaScript scraper.
 * Uses TVP's public catalogue and playlist endpoints; does not bypass DRM.
 */
const TVP_API = 'https://vod.tvp.pl/api/products';
const TMDB_WEB = 'https://www.themoviedb.org';
const HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124.0.0.0 Safari/537.36',
  'Referer': 'https://vod.tvp.pl/',
  'Accept': 'application/json, text/plain, */*'
};

function cleanText(value) {
  return String(value || '')
    .replace(/&amp;/g, '&').replace(/&#0?39;/g, "'")
    .replace(/&quot;/g, '"').replace(/&#(\d+);/g, function (_, code) {
      return String.fromCharCode(Number(code));
    }).replace(/&lt;/g, '<').replace(/&gt;/g, ' ')
    .replace(/\s+/g, ' ').trim();
}

function normalizeTitle(value) {
  var result = cleanText(value).toLowerCase();
  try { result = result.normalize('NFD').replace(/[\u0300-\u036f]/g, ''); } catch (_) {}
  return result.replace(/[^a-z0-9]+/g, '');
}

function extractMeta(html, property) {
  var re1 = new RegExp("<meta[^>]+(?:property|name)=[\"']" + property + "[\"'][^>]+content=[\"']([^\"']+)", 'i');
  var re2 = new RegExp("<meta[^>]+content=[\"']([^\"']+)[\"'][^>]+(?:property|name)=[\"']" + property + "[\"']", 'i');
  var match = html.match(re1) || html.match(re2);
  return match ? cleanText(match[1]) : '';
}

function titleFromTmdbHtml(html) {
  var title = extractMeta(html, 'og:title') || extractMeta(html, 'twitter:title');
  if (!title) {
    var match = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    if (match) title = cleanText(match[1]);
  }
  return cleanText(title
    .replace(/\s*[|—-]\s*The Movie Database.*$/i, '')
    .replace(/\s*\(TV Series[^)]*\)/i, '')
    .replace(/\s*\(TV Mini Series[^)]*\)/i, '')
    .replace(/\s*\(\d{4}.*\)$/, ''));
}

function getJson(url) {
  return fetch(url, { method: 'GET', headers: HEADERS }).then(function (response) {
    if (!response || !response.ok) throw new Error('HTTP ' + (response ? response.status : 'no response'));
    return response.json();
  });
}

function getText(url) {
  return fetch(url, { method: 'GET', headers: HEADERS }).then(function (response) {
    if (!response || !response.ok) throw new Error('HTTP ' + (response ? response.status : 'no response'));
    return response.text();
  });
}

function tvpSearch(title, mediaType) {
  var kind = mediaType === 'tv' ? 'SERIAL' : 'VOD';
  var url = TVP_API + '/vods/search/' + kind +
    '?lang=pl&platform=BROWSER&keyword=' + encodeURIComponent(title);
  return getJson(url).then(function (data) {
    var items = Array.isArray(data) ? data : (data && Array.isArray(data.items) ? data.items : []);
    var wanted = normalizeTitle(title);
    items = items.filter(function (item) {
      if (!item || !item.id || !item.title || item.payable === true) return false;
      var candidate = normalizeTitle(item.title);
      return candidate === wanted || candidate.indexOf(wanted) === 0 || wanted.indexOf(candidate) === 0;
    });
    items.sort(function (a, b) {
      var an = normalizeTitle(a.title), bn = normalizeTitle(b.title);
      var as = an === wanted ? 0 : (an.indexOf(wanted) === 0 || wanted.indexOf(an) === 0 ? 1 : 2);
      var bs = bn === wanted ? 0 : (bn.indexOf(wanted) === 0 || wanted.indexOf(bn) === 0 ? 1 : 2);
      return as - bs;
    });
    return items;
  });
}

function getEpisodeId(serialId, seasonNumber, episodeNumber) {
  return getJson(TVP_API + '/vods/serials/' + encodeURIComponent(serialId) + '/seasons?lang=pl&platform=BROWSER')
    .then(function (seasonData) {
      var seasons = Array.isArray(seasonData) ? seasonData :
        (seasonData && Array.isArray(seasonData.items) ? seasonData.items : []);
      var season = seasons.filter(function (item) {
        var number = Number(item.number != null ? item.number :
          (item.seasonNumber != null ? item.seasonNumber : item.ordinalNumber));
        return number === Number(seasonNumber);
      })[0];
      if (!season || !season.id) return null;
      return getJson(TVP_API + '/vods/serials/' + encodeURIComponent(serialId) +
        '/seasons/' + encodeURIComponent(season.id) + '/episodes?lang=pl&platform=BROWSER')
        .then(function (episodeData) {
          var episodes = Array.isArray(episodeData) ? episodeData :
            (episodeData && Array.isArray(episodeData.items) ? episodeData.items : []);
          var selected = episodes.filter(function (item) {
            var number = Number(item.number != null ? item.number :
              (item.episodeNumber != null ? item.episodeNumber : item.ordinalNumber));
            return number === Number(episodeNumber);
          })[0];
          return selected && selected.id ? String(selected.id) : null;
        });
    });
}

function playlistStreams(videoId, title) {
  var url = TVP_API + '/' + encodeURIComponent(videoId) +
    '/videos/playlist?platform=BROWSER&videoType=MOVIE';
  return getJson(url).then(function (data) {
    if (data && (data.drm || data.drmProtected || data.licenseUrl || data.widevine)) return [];
    var hls = data && data.sources && Array.isArray(data.sources.HLS) ? data.sources.HLS : [];
    return hls.filter(function (source) {
      return source && typeof source.src === 'string' && /^https:\/\//i.test(source.src);
    }).map(function (source) {
      var label = source.label || source.quality || source.resolution || 'HLS';
      return {
        name: 'TVP VOD PL',
        title: cleanText(title) + ' — ' + label,
        url: source.src,
        quality: String(label),
        headers: HEADERS
      };
    });
  });
}

async function getStreams(tmdbId, mediaType, season, episode) {
  try {
    if (!tmdbId || (mediaType !== 'movie' && mediaType !== 'tv')) return [];
    var path = mediaType === 'tv' ? '/tv/' : '/movie/';
    var html = await getText(TMDB_WEB + path + encodeURIComponent(String(tmdbId)));
    var title = titleFromTmdbHtml(html);
    if (!title) return [];

    var videoId = null;
    if (mediaType === 'movie') {
      var movies = await tvpSearch(title, 'movie');
      videoId = movies.length ? String(movies[0].id) : null;
    } else {
      var serials = await tvpSearch(title, 'tv');
      if (!serials.length) return [];
      videoId = await getEpisodeId(String(serials[0].id), season, episode);
    }
    return videoId ? await playlistStreams(videoId, title) : [];
  } catch (error) {
    console.log('[TVP VOD PL] ' + (error && error.message ? error.message : String(error)));
    return [];
  }
}

module.exports = { getStreams };
