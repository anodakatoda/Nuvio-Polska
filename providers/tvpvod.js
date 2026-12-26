/**
 * TVP VOD PL — Nuvio local scraper.
 * Returns public TVP VOD streams for the movie/episode currently opened in Nuvio.
 * Promise-only implementation for the Hermes plugin sandbox.
 * Does not bypass login, payment, geo restrictions or DRM.
 */
var TVP_API = 'https://vod.tvp.pl/api/products';
var TMDB_WEB = 'https://www.themoviedb.org';
var HEADERS = {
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
  var escaped = property.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  var re1 = new RegExp("<meta[^>]+(?:property|name)=[\"']" + escaped + "[\"'][^>]+content=[\"']([^\"']+)", 'i');
  var re2 = new RegExp("<meta[^>]+content=[\"']([^\"']+)[\"'][^>]+(?:property|name)=[\"']" + escaped + "[\"']", 'i');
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

function asArray(data) {
  if (Array.isArray(data)) return data;
  if (data && Array.isArray(data.items)) return data.items;
  if (data && data.data && Array.isArray(data.data.items)) return data.data.items;
  return [];
}

function tvpSearch(title, mediaType) {
  var kind = mediaType === 'tv' ? 'SERIAL' : 'VOD';
  var url = TVP_API + '/vods/search/' + kind +
    '?lang=pl&platform=BROWSER&keyword=' + encodeURIComponent(title);
  return getJson(url).then(function (data) {
    var wanted = normalizeTitle(title);
    return asArray(data).filter(function (item) {
      return item && item.id && item.title &&
        item.payable !== true &&
        normalizeTitle(item.title) === wanted;
    });
  });
}

function getSerialEpisode(serialId, seasonNumber, episodeNumber) {
  var base = TVP_API + '/vods/serials/' + encodeURIComponent(serialId);
  return getJson(base).then(function (serial) {
    return getJson(base + '/seasons').then(function (seasonData) {
      var seasons = asArray(seasonData);
      var season = seasons.filter(function (item) {
        var number = Number(item.number != null ? item.number :
          (item.seasonNumber != null ? item.seasonNumber : item.ordinalNumber));
        if (!number && item.title) {
          var match = String(item.title).match(/(\d+)/);
          if (match) number = Number(match[1]);
        }
        return number === Number(seasonNumber);
      })[0];
      if (!season || !season.id) return null;

      return getJson(base + '/seasons/' + encodeURIComponent(season.id) + '/episodes')
        .then(function (episodeData) {
          var episodes = asArray(episodeData);
          var selected = episodes.filter(function (item) {
            var number = Number(item.number != null ? item.number :
              (item.episodeNumber != null ? item.episodeNumber : item.ordinalNumber));
            return number === Number(episodeNumber);
          })[0];
          if (!selected || !selected.id) return null;
          return {
            id: String(selected.id),
            title: cleanText(selected.title || serial.title || 'TVP VOD'),
            seasonTitle: cleanText(season.title || ('Sezon ' + seasonNumber)),
            episodeNumber: Number(episodeNumber)
          };
        });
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
    }).map(function (source, index) {
      var label = source.label || source.quality || source.resolution || ('HLS ' + (index + 1));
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

function movieStreams(title) {
  return tvpSearch(title, 'movie').then(function (movies) {
    if (!movies.length) return [];
    return Promise.all(movies.map(function (movie) {
      return playlistStreams(String(movie.id), movie.title || title);
    })).then(function (groups) {
      return groups.reduce(function (all, group) { return all.concat(group); }, []);
    });
  });
}

function seriesStreams(title, season, episode) {
  return tvpSearch(title, 'tv').then(function (serials) {
    if (!serials.length) return [];
    return Promise.all(serials.map(function (serial) {
      return getSerialEpisode(String(serial.id), season, episode).then(function (selected) {
        if (!selected) return [];
        var label = title + ' — ' + selected.seasonTitle + ', odc. ' + selected.episodeNumber;
        return playlistStreams(selected.id, label);
      });
    })).then(function (groups) {
      return groups.reduce(function (all, group) { return all.concat(group); }, []);
    });
  });
}

function getStreams(tmdbId, mediaType, season, episode) {
  if (!tmdbId || (mediaType !== 'movie' && mediaType !== 'tv')) {
    return Promise.resolve([]);
  }

  var path = mediaType === 'tv' ? '/tv/' : '/movie/';
  return getText(TMDB_WEB + path + encodeURIComponent(String(tmdbId)))
    .then(function (html) {
      var title = titleFromTmdbHtml(html);
      if (!title) return [];
      return mediaType === 'movie'
        ? movieStreams(title)
        : seriesStreams(title, season, episode);
    })
    .catch(function (error) {
      console.log('[TVP VOD PL] ' + (error && error.message ? error.message : String(error)));
      return [];
    });
}

module.exports = { getStreams: getStreams };
