/**
 * TVP VOD PL — Nuvio local scraper.
 * Publiczne źródła HLS z TVP VOD. Bez obchodzenia DRM, logowania i płatności.
 * Runtime: Nuvio QuickJS and Hermes; deterministic season episode mapping.
 */
var TVP_API = 'https://vod.tvp.pl/api/products';
var TMDB_WEB = 'https://www.themoviedb.org';
var TMDB_API = 'https://api.themoviedb.org/3';
var REQUEST_ATTEMPTS = 2;
var HEADERS = {
  'Referer': 'https://vod.tvp.pl/',
  'Accept': 'application/json, text/plain, */*'
};

function diagnostic(message) {
  try { console.log('[TVP VOD PL 2.2.0] ' + message); } catch (_) {}
}
function cleanText(value) {
  return String(value || '').replace(/&amp;/g, '&').replace(/&#0?39;/g, "'")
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
  var re1 = new RegExp('<meta[^>]+(?:property|name)="' + property + '"[^>]+content="([^"]+)', 'i');
  var re2 = new RegExp('<meta[^>]+content="([^"]+)"[^>]+(?:property|name)="' + property + '"', 'i');
  var match = html.match(re1) || html.match(re2);
  return match ? cleanText(match[1]) : '';
}
function titleFromTmdbHtml(html) {
  var title = extractMeta(html, 'og:title') || extractMeta(html, 'twitter:title');
  if (!title) {
    var match = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    if (match) title = cleanText(match[1]);
  }
  return cleanText(title.replace(/\s*[|—-]\s*The Movie Database.*$/i, '')
    .replace(/\s*\(TV Series[^)]*\)/i, '')
    .replace(/\s*\(TV Mini Series[^)]*\)/i, '')
    .replace(/\s*\(\d{4}.*\)$/, ''));
}
function request(url, responseType, attempt) {
  return fetch(url, { method: 'GET', headers: HEADERS }).then(function (response) {
    if (!response || !response.ok) {
      var status = response ? response.status : 0;
      var error = new Error('HTTP ' + (status || 'no response'));
      error.status = status;
      throw error;
    }
    return responseType === 'text' ? response.text() : response.json();
  }).catch(function (error) {
    var status = Number(error && error.status || 0);
    var retryable = !status || status === 408 || status === 429 || status >= 500;
    if (attempt < REQUEST_ATTEMPTS && retryable) {
      diagnostic('Request retry ' + (attempt + 1) + ': ' +
        (error && error.message ? error.message : String(error)));
      // Retry immediately: Nuvio TV QuickJS does not provide setTimeout.
      return request(url, responseType, attempt + 1);
    }
    throw error;
  });
}
function getJson(url) { return request(url, 'json', 1); }
function getText(url) { return request(url, 'text', 1); }

function getTmdbTitle(tmdbId, mediaType) {
  var key = typeof TMDB_API_KEY !== 'undefined' ? String(TMDB_API_KEY || '') : '';
  if (key) {
    var apiUrl = TMDB_API + '/' + (mediaType === 'tv' ? 'tv/' : 'movie/') +
      encodeURIComponent(String(tmdbId)) + '?api_key=' + encodeURIComponent(key) + '&language=pl-PL';
    diagnostic('TMDB API request: type=' + mediaType + ', id=' + tmdbId);
    return getJson(apiUrl).then(function (data) {
      var title = cleanText(data && (data.title || data.name || data.original_title || data.original_name) || '');
      if (title) return title;
      diagnostic('TMDB API returned an empty title; fallback to public page');
      return getText(TMDB_WEB + (mediaType === 'tv' ? '/tv/' : '/movie/') +
        encodeURIComponent(String(tmdbId))).then(titleFromTmdbHtml);
    }).catch(function (error) {
      diagnostic('TMDB API failed; fallback to public page: ' +
        (error && error.message ? error.message : String(error)));
      return getText(TMDB_WEB + (mediaType === 'tv' ? '/tv/' : '/movie/') +
        encodeURIComponent(String(tmdbId))).then(titleFromTmdbHtml);
    });
  }
  diagnostic('TMDB API key unavailable; using public TMDB page');
  return getText(TMDB_WEB + (mediaType === 'tv' ? '/tv/' : '/movie/') +
    encodeURIComponent(String(tmdbId))).then(titleFromTmdbHtml);
}

/* TVP responses have changed shape; accept known array containers only. */
function asArray(data) {
  if (Array.isArray(data)) return data;
  if (!data || typeof data !== 'object') return [];
  if (Array.isArray(data.items)) return data.items;
  if (Array.isArray(data.results)) return data.results;
  if (Array.isArray(data.data)) return data.data;
  if (data.data && Array.isArray(data.data.items)) return data.data.items;
  if (data.data && Array.isArray(data.data.results)) return data.data.results;
  if (data.data && data.data.data && Array.isArray(data.data.data.items)) return data.data.data.items;
  return [];
}
function titlesMatch(left, right) {
  var a = normalizeTitle(left);
  var b = normalizeTitle(right);
  if (!a || !b) return false;
  if (a === b) return true;
  if (a.slice(-2) === 'pl' && a.slice(0, -2) === b) return true;
  if (b.slice(-2) === 'pl' && b.slice(0, -2) === a) return true;
  return false;
}
function isExplicitlyPaid(item) {
  if (!item) return true;
  if (item.payable === true || item.isPaid === true || item.paid === true ||
      item.isFree === false || item.free === false) return true;
  var access = cleanText(item.accessType || item.access || item.offerType || '').toLowerCase();
  return !!(access && /(paid|premium|subscription|svod|tvod|transaction)/.test(access));
}
function uniqueById(items) {
  var seen = {};
  return items.filter(function (item) {
    var id = item && item.id != null ? String(item.id) : '';
    if (!id || seen[id]) return false;
    seen[id] = true;
    return true;
  });
}
function tvpSearch(title, mediaType) {
  var kind = mediaType === 'tv' ? 'SERIAL' : 'VOD';
  var url = TVP_API + '/vods/search/' + kind +
    '?lang=pl&platform=BROWSER&keyword=' + encodeURIComponent(title);
  diagnostic('TVP search: type=' + kind + ', title="' + title + '"');
  return getJson(url).then(function (data) {
    var items = asArray(data);
    var matches = uniqueById(items.filter(function (item) {
      return item && item.id && item.title && !isExplicitlyPaid(item) && titlesMatch(item.title, title);
    }));
    diagnostic('TVP search result: received=' + items.length + ', exact free matches=' + matches.length);
    if (!matches.length && items.length) {
      diagnostic('No exact free title match. Candidates: ' +
        items.slice(0, 8).map(function (item) {
          return cleanText(item && item.title || '');
        }).filter(Boolean).join(' | '));
    }
    return matches;
  });
}
function getSeasonNumber(item) {
  if (!item) return null;
  var values = [item.number, item.seasonNumber, item.ordinalNumber];
  for (var i = 0; i < values.length; i++) {
    if (values[i] != null && values[i] !== '' && isFinite(Number(values[i]))) return Number(values[i]);
  }
  var title = cleanText(item.title || item.name || '');
  var match = title.match(/(?:sezon|season|seria)\s*(\d+)/i) || title.match(/^(\d+)$/);
  return match ? Number(match[1]) : null;
}
function findSeason(seasons, requested) {
  var wanted = Number(requested);
  for (var i = 0; i < seasons.length; i++) {
    if (getSeasonNumber(seasons[i]) === wanted) return seasons[i];
  }
  return null;
}
function findEpisode(episodes, requested) {
  var wanted = Number(requested);
  if (!isFinite(wanted) || wanted < 1 || !Array.isArray(episodes)) return null;

  // Prefer an explicitly season-local number when TVP provides one.
  var localMatches = episodes.filter(function (item) {
    return item && item.seasonEpisodeNumber != null &&
      Number(item.seasonEpisodeNumber) === wanted;
  });
  if (localMatches.length === 1) {
    return { item: localMatches[0], method: 'seasonEpisodeNumber' };
  }
  if (localMatches.length > 1) {
    diagnostic('Ambiguous seasonEpisodeNumber=' + wanted + '; refusing to guess');
    return null;
  }

  // TVP's episode API exposes "number" as the episode number. The API list
  // can be returned newest-first, so derive the season-local position from
  // the numeric order, never from the raw response order.
  var numbered = episodes.filter(function (item) {
    return item && item.number != null && item.number !== '' &&
      isFinite(Number(item.number));
  });
  if (numbered.length !== episodes.length || numbered.length < wanted) {
    diagnostic('Cannot map episode safely: missing TVP episode numbers');
    return null;
  }
  numbered.sort(function (a, b) {
    return Number(a.number) - Number(b.number);
  });
  for (var i = 1; i < numbered.length; i++) {
    if (Number(numbered[i - 1].number) === Number(numbered[i].number)) {
      diagnostic('Cannot map episode safely: duplicate TVP episode number ' + numbered[i].number);
      return null;
    }
  }
  return { item: numbered[wanted - 1], method: 'sorted-TV P-number-season-position' };
}
function getSerialEpisode(serialId, seasonNumber, episodeNumber) {
  var base = TVP_API + '/vods/serials/' + encodeURIComponent(serialId);
  var query = '?lang=pl&platform=BROWSER';
  return getJson(base + query).then(function (serial) {
    diagnostic('Series metadata received: ' + cleanText(serial && serial.title || 'title unavailable'));
    return getJson(base + '/seasons' + query).then(function (seasonData) {
      var seasons = asArray(seasonData);
      var season = findSeason(seasons, seasonNumber);
      if (!season || !season.id) {
        diagnostic('Season not found: S' + seasonNumber + '; TVP seasons=' +
          seasons.map(function (s) { return cleanText(s && (s.title || s.number) || ''); }).join(', '));
        return null;
      }
      return getJson(base + '/seasons/' + encodeURIComponent(season.id) + '/episodes' + query)
        .then(function (episodeData) {
          var episodes = asArray(episodeData);
          var result = findEpisode(episodes, episodeNumber);
          if (!result || !result.item || !result.item.id) {
            diagnostic('Episode not found: S' + seasonNumber + 'E' + episodeNumber +
              '; episodes returned=' + episodes.length);
            return null;
          }
          diagnostic('Episode selected by ' + result.method + ': S' + seasonNumber +
            'E' + episodeNumber + ', TVP id=' + result.item.id);
          return {
            id: String(result.item.id),
            title: cleanText(result.item.title || serial.title || 'TVP VOD'),
            seasonTitle: cleanText(season.title || ('Sezon ' + seasonNumber)),
            episodeNumber: Number(episodeNumber)
          };
        });
    });
  });
}
function isDrmProtected(data) {
  if (!data) return false;
  if (data.drm === true || data.drmProtected === true || data.widevine ||
      data.licenseUrl || data.license_url) return true;
  return false;
}
function playlistStreams(videoId, title) {
  var url = TVP_API + '/' + encodeURIComponent(videoId) +
    '/videos/playlist?platform=BROWSER&videoType=MOVIE';
  diagnostic('Playlist request: videoId=' + videoId);
  return getJson(url).then(function (data) {
    if (isDrmProtected(data)) {
      diagnostic('Playlist rejected: DRM indicators detected');
      return [];
    }
    var raw = data && data.sources && data.sources.HLS;
    var hls = Array.isArray(raw) ? raw : [];
    var seen = {};
    var streams = [];
    hls.forEach(function (source, index) {
      var src = typeof source === 'string' ? source : (source && source.src);
      if (typeof src !== 'string' || !/^https:\/\//i.test(src) || seen[src]) return;
      seen[src] = true;
      var label = typeof source === 'object' && source ?
        (source.label || source.quality || source.resolution || ('HLS ' + (index + 1))) :
        ('HLS ' + (index + 1));
      streams.push({
        name: 'TVP VOD PL',
        title: cleanText(title) + ' — ' + cleanText(label),
        url: src,
        quality: String(label),
        headers: HEADERS
      });
    });
    diagnostic('Playlist result: HLS entries=' + hls.length + ', unique HTTPS streams=' + streams.length);
    return streams;
  });
}
function safePlaylist(videoId, title) {
  return playlistStreams(videoId, title).catch(function (error) {
    diagnostic('Playlist failed for ' + videoId + ': ' +
      (error && error.message ? error.message : String(error)));
    return [];
  });
}
function flattenGroups(groups) {
  var result = [];
  var seen = {};
  groups.forEach(function (group) {
    (group || []).forEach(function (stream) {
      if (!stream || !stream.url || seen[stream.url]) return;
      seen[stream.url] = true;
      result.push(stream);
    });
  });
  return result;
}
function movieStreams(title) {
  return tvpSearch(title, 'movie').then(function (movies) {
    if (!movies.length) {
      diagnostic('Movie stopped: no exact free title match');
      return [];
    }
    return Promise.all(movies.map(function (movie) {
      return safePlaylist(String(movie.id), movie.title || title);
    })).then(flattenGroups);
  });
}
function seriesStreams(title, season, episode) {
  if (!isFinite(Number(season)) || Number(season) < 0 ||
      !isFinite(Number(episode)) || Number(episode) < 1) {
    diagnostic('Series stopped: invalid season/episode parameters');
    return Promise.resolve([]);
  }
  return tvpSearch(title, 'tv').then(function (serials) {
    if (!serials.length) {
      diagnostic('Series stopped: no exact free title match');
      return [];
    }
    return Promise.all(serials.map(function (serial) {
      return getSerialEpisode(String(serial.id), season, episode).then(function (selected) {
        if (!selected) return [];
        var label = title + ' — ' + selected.seasonTitle + ', odc. ' + selected.episodeNumber;
        return safePlaylist(selected.id, label);
      }).catch(function (error) {
        diagnostic('Series candidate failed (' + serial.id + '): ' +
          (error && error.message ? error.message : String(error)));
        return [];
      });
    })).then(flattenGroups);
  });
}
function getStreams(tmdbId, mediaType, season, episode) {
  diagnostic('getStreams: id=' + String(tmdbId || '(missing)') +
    ', type=' + String(mediaType || '(missing)') +
    ', season=' + String(season == null ? '(missing)' : season) +
    ', episode=' + String(episode == null ? '(missing)' : episode));
  var normalizedType = mediaType === 'series' ? 'tv' : mediaType;
  if (!tmdbId || (normalizedType !== 'movie' && normalizedType !== 'tv')) {
    diagnostic('Stopped: missing TMDB id or unsupported media type');
    return Promise.resolve([]);
  }
  return getTmdbTitle(tmdbId, normalizedType).then(function (title) {
    if (!title) {
      diagnostic('Stopped: TMDB title unavailable');
      return [];
    }
    diagnostic('TMDB title resolved: "' + title + '"');
    return normalizedType === 'movie' ?
      movieStreams(title) : seriesStreams(title, season, episode);
  }).then(function (streams) {
    diagnostic('Completed: streams returned=' + streams.length);
    return streams;
  }).catch(function (error) {
    diagnostic('Fatal scraper error: ' +
      (error && error.message ? error.message : String(error)));
    return [];
  });
}
module.exports = { getStreams: getStreams };
