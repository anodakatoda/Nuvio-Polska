/**
 * TVP VOD PL — Nuvio local scraper.
 * Returns public TVP VOD streams for the movie/episode currently opened in Nuvio.
 * Promise-only implementation for the Hermes plugin sandbox.
 * Does not bypass login, payment, geo restrictions or DRM.
 */
var TVP_API = 'https://vod.tvp.pl/api/products';
var TMDB_WEB = 'https://www.themoviedb.org';
var TMDB_API = 'https://api.themoviedb.org/3';
function diagnostic(message) {
  try { console.log('[TVP VOD PL] ' + message); } catch (_) {}
}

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

function getTmdbTitle(tmdbId, mediaType) {
  var key = typeof TMDB_API_KEY !== 'undefined' ? String(TMDB_API_KEY || '') : '';
  if (key) {
    var apiUrl = TMDB_API + '/' + (mediaType === 'tv' ? 'tv/' : 'movie/') +
      encodeURIComponent(String(tmdbId)) + '?api_key=' + encodeURIComponent(key) + '&language=pl-PL';
    diagnostic('TMDB API request start: type=' + mediaType + ', id=' + tmdbId);
    return getJson(apiUrl).then(function (data) {
      var title = cleanText(data && (data.title || data.name || data.original_title || data.original_name) || '');
      if (title) {
        diagnostic('TMDB API title received: "' + title + '"');
        return title;
      }
      diagnostic('TMDB API returned no title; trying public TMDB page');
      return getText(TMDB_WEB + (mediaType === 'tv' ? '/tv/' : '/movie/') + encodeURIComponent(String(tmdbId)))
        .then(titleFromTmdbHtml);
    }).catch(function (error) {
      diagnostic('TMDB API failed: ' + (error && error.message ? error.message : String(error)) + '; trying public TMDB page');
      return getText(TMDB_WEB + (mediaType === 'tv' ? '/tv/' : '/movie/') + encodeURIComponent(String(tmdbId)))
        .then(titleFromTmdbHtml);
    });
  }
  diagnostic('TMDB API key unavailable; trying public TMDB page');
  return getText(TMDB_WEB + (mediaType === 'tv' ? '/tv/' : '/movie/') + encodeURIComponent(String(tmdbId)))
    .then(titleFromTmdbHtml);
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

function titlesMatch(left, right) {
  var a = normalizeTitle(left);
  var b = normalizeTitle(right);
  if (!a || !b) return false;
  if (a === b) return true;

  // TVP kataloguje część seriali z końcówką ".pl", podczas gdy TMDB
  // może zwrócić samą nazwę marki/serialu bez tego sufiksu.
  if (a.slice(-2) === 'pl' && a.slice(0, -2) === b) return true;
  if (b.slice(-2) === 'pl' && b.slice(0, -2) === a) return true;
  return false;
}

function tvpSearch(title, mediaType) {
  var kind = mediaType === 'tv' ? 'SERIAL' : 'VOD';
  var url = TVP_API + '/vods/search/' + kind +
    '?lang=pl&platform=BROWSER&keyword=' + encodeURIComponent(title);
  diagnostic('TVP search start: type=' + kind + ', title="' + title + '"');
  return getJson(url).then(function (data) {
    var items = asArray(data);
    var wanted = normalizeTitle(title);
    var matches = items.filter(function (item) {
      return item && item.id && item.title &&
        item.payable !== true &&
        titlesMatch(item.title, title);
    });
    diagnostic('TVP search complete: received=' + items.length + ', title_matches=' + matches.length +
      ', candidates=' + items.slice(0, 8).map(function (item) { return cleanText(item && item.title || ''); }).filter(Boolean).join(' | '));
    return matches;
  });
}

function getSerialEpisode(serialId, seasonNumber, episodeNumber) {
  var base = TVP_API + '/vods/serials/' + encodeURIComponent(serialId);
  var query = '?lang=pl&platform=BROWSER';
  return getJson(base + query).then(function (serial) {
    diagnostic('Series metadata received: ' + cleanText(serial && serial.title || 'title unavailable'));
    return getJson(base + '/seasons' + query).then(function (seasonData) {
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
      if (!season || !season.id) {
        diagnostic('Series lookup: requested season not found (' + seasonNumber + ')');
        return null;
      }

      return getJson(base + '/seasons/' + encodeURIComponent(season.id) + '/episodes' + query)
        .then(function (episodeData) {
          var episodes = asArray(episodeData);
          // TVP seriale use two numbering schemes: some expose an episode
          // number local to the season, while others (e.g. rodzinka.pl)
          // expose the global episode number across the whole series.
          // Prefer an explicitly season-local field; if unavailable, use
          // the episode's position in the selected season list.
          var selected = episodes.filter(function (item) {
            var number = item && (item.episodeNumber != null ? item.episodeNumber :
              (item.ordinalNumber != null ? item.ordinalNumber : item.seasonEpisodeNumber));
            return number != null && Number(number) === Number(episodeNumber);
          })[0];

          if (!selected && episodes.length >= Number(episodeNumber) && Number(episodeNumber) > 0) {
            selected = episodes[Number(episodeNumber) - 1];
            diagnostic('Series lookup: using season list position for episode E' + episodeNumber +
              ' (TVP number=' + String(selected && selected.number) + ')');
          }

          if (!selected || !selected.id) {
            diagnostic('Series lookup: requested episode not found (S' + seasonNumber + 'E' + episodeNumber +
              ', episodes in season=' + episodes.length + ')');
            return null;
          }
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
  diagnostic('Playlist request start: videoId=' + videoId);
  return getJson(url).then(function (data) {
    if (data && (data.drm || data.drmProtected || data.licenseUrl || data.widevine)) {
      diagnostic('Playlist rejected: DRM indicators present');
      return [];
    }
    var hls = data && data.sources && Array.isArray(data.sources.HLS) ? data.sources.HLS : [];
    var streams = hls.filter(function (source) {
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
    diagnostic('Playlist complete: HLS entries=' + hls.length + ', usable HTTPS streams=' + streams.length);
    return streams;
  });
}

function movieStreams(title) {
  return tvpSearch(title, 'movie').then(function (movies) {
    if (!movies.length) {
      diagnostic('STOP: no exact free movie matches in TVP search');
      return [];
    }
    return Promise.all(movies.map(function (movie) {
      return playlistStreams(String(movie.id), movie.title || title);
    })).then(function (groups) {
      return groups.reduce(function (all, group) { return all.concat(group); }, []);
    });
  });
}

function seriesStreams(title, season, episode) {
  return tvpSearch(title, 'tv').then(function (serials) {
    if (!serials.length) {
      diagnostic('STOP: no exact free series matches in TVP search');
      return [];
    }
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
  diagnostic('getStreams called: tmdbId=' + String(tmdbId || '(missing)') + ', mediaType=' + String(mediaType || '(missing)') + ', season=' + String(season == null ? '(missing)' : season) + ', episode=' + String(episode == null ? '(missing)' : episode));
  var normalizedType = mediaType === 'series' ? 'tv' : mediaType;
  if (!tmdbId || (normalizedType !== 'movie' && normalizedType !== 'tv')) {
    diagnostic('STOP: missing TMDB id or unsupported media type; empty result returned');
    return Promise.resolve([]);
  }

  return getTmdbTitle(tmdbId, normalizedType)
    .then(function (title) {
      if (!title) {
        diagnostic('STOP: title could not be obtained from TMDB API or page');
        return [];
      }
      diagnostic('TMDB title resolved: "' + title + '"');
      return (normalizedType === 'movie' ? movieStreams(title) : seriesStreams(title, season, episode))
        .then(function (streams) {
          diagnostic('getStreams complete: returned streams=' + streams.length);
          return streams;
        });
    })
    .catch(function (error) {
      diagnostic('ERROR: ' + (error && error.message ? error.message : String(error)));
      return [];
    });
}

module.exports = { getStreams: getStreams };
