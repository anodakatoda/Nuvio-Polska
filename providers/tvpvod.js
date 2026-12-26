/**
 * TVP VOD PL — Nuvio JavaScript scraper
 *
 * Uses public TVP catalogue endpoints and TMDB's public title page to map
 * Nuvio's TMDB ID to a TVP catalogue entry. Only direct HLS URLs exposed by
 * TVP's public playlist response are returned. No DRM circumvention.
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
    .replace(/&amp;/g, '&')
    .replace(/&#0?39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&#(d+);/g, function (_, code) { return String.fromCharCode(Number(code)); })
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeTitle(value) {
  return cleanText(value)
    .toLowerCase()
    .normalize ? cleanText(value).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '') :
      cleanText(value).toLowerCase().replace(/[^a-z0-9]+/g, '');
}

function extractMeta(html, property) {
  var escaped = property.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  var re1 = new RegExp('<meta[^>]+(?:property|name)=["\\']' + escaped + '["\\'][^>]+content=["\\']([^"\\']+)', 'i');
  var re2 = new RegExp('<meta[^>]+content=["\\']([^"\\']+)["\\'][^>]+(?:property|name)=["\\']' + escaped + '["\\']', 'i');
  var match = html.match(re1) || html.match(re2);
  return match ? cleanText(match[1]) : '';
}

function titleFromTmdbHtml(html) {
  var title = extractMeta(html, 'og:title') || extractMeta(html, 'twitter:title');
  if (!title) {
    var match = html.match(/<title[^>]*>([\\s\\S]*?)<\\/title>/i);
    if (match) title = cleanText(match[1]);
  }
  return cleanText(title
    .replace(/\\s*[|—-]\\s*The Movie Database.*$/i, '')
    .replace(/\\s*\\(TV Series[^)]*\\)/i, '')
    .replace(/\\s*\\(TV Mini Series[^)]*\\)/i, '')
    .replace(/\\s*\\(\\d{4}.*\\)$/, ''));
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
      return item && item.id && item.title && (!item.payable || item.payable === false);
    });
    items.sort(function (a, b) {
      var an = normalizeTitle(a.title);
      var bn = normalizeTitle(b.title);
      var as = an === wanted ? 0 : (an.indexOf(wanted) === 0 || wanted.indexOf(an) === 0 ? 1 : 2);
      var bs = bn === wanted ? 0 : (bn.indexOf(wanted) === 0 || wanted.indexOf(bn) === 0 ? 1 : 2);
      return as - bs;
    });
    return items;
  });
}

function getMovieId(title) {
  return tvpSearch(title, 'movie').then(function (items) {
    if (!items.length) return null;
    return String(items[0].id);
  });
}

function getEpisodeId(serialId, seasonNumber, episodeNumber) {
  return getJson(TVP_API + '/vods/serials/' + encodeURIComponent(serialId) + '/seasons?lang=pl&platform=BROWSER')
    .then(function (seasonsData) {
      var seasons = Array.isArray(seasonsData) ? seasonsData :
        (seasonsData && Array.isArray(seasonsData.items) ? seasonsData.items : []);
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
          var episode = episodes.filter(function (item) {
            var number = Number(item.number != null ? item.number :
              (item.episodeNumber != null ? item.episodeNumber : item.ordinalNumber));
            return number === Number(episodeNumber);
          })[0];
          return episode && episode.id ? String(episode.id) : null;
        });
    });
}

function playlistStreams(videoId, title) {
  var url = TVP_API + '/' + encodeURIComponent(videoId) +
    '/videos/playlist?platform=BROWSER&videoType=MOVIE';
  return getJson(url).then(function (data) {
    // Do not attempt to unlock or resolve DRM-protected sources.
    if (data && (data.drm || data.drmProtected || data.licenseUrl || data.widevine)) return [];
    var hls = data && data.sources && Array.isArray(data.sources.HLS) ? data.sources.HLS : [];
    return hls.filter(function (source) {
      return source && typeof source.src === 'string' && /^https:\/\//i.test(source.src);
    }).map(function (source, index) {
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
    var tmdbPath = mediaType === 'tv' ? '/tv/' : '/movie/';
    var html = await getText(TMDB_WEB + tmdbPath + encodeURIComponent(String(tmdbId)));
    var title = titleFromTmdbHtml(html);
    if (!title) {
      console.log('[TVP VOD PL] Nie udało się odczytać tytułu z TMDB ID ' + tmdbId);
      return [];
    }

    var videoId = null;
    if (mediaType === 'movie') {
      videoId = await getMovieId(title);
    } else {
      var matches = await tvpSearch(title, 'tv');
      if (!matches.length) return [];
      videoId = await getEpisodeId(String(matches[0].id), season, episode);
    }
    if (!videoId) return [];
    return await playlistStreams(videoId, title);
  } catch (error) {
    console.log('[TVP VOD PL] Błąd: ' + (error && error.message ? error.message : String(error)));
    return [];
  }
}

module.exports = { getStreams };
