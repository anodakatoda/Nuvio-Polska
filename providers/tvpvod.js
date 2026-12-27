/**
 * TVP VOD PL — Nuvio local scraper.
 * Publiczne źródła HLS z TVP VOD. Bez obchodzenia DRM, logowania i płatności.
 * Runtime: Nuvio QuickJS and Hermes; deterministic season episode mapping.
 */
var TVP_API = 'https://vod.tvp.pl/api/products';
var TMDB_WEB = 'https://www.themoviedb.org';
var TMDB_API = 'https://api.themoviedb.org/3';
var REQUEST_ATTEMPTS = 2;
var SCRAPER_VERSION = '2.6.0';
var HEADERS = {
  'Referer': 'https://vod.tvp.pl/',
  'Accept': 'application/json, text/plain, */*'
};

function diagnostic(message) {
  try { console.log('[TVP VOD PL ' + SCRAPER_VERSION + '] ' + message); } catch (_) {}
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
function yearFromValue(value) {
  if (value == null || value === '') return null;
  if (typeof value === 'number' && isFinite(value)) return value >= 1800 && value <= 2200 ? Math.floor(value) : null;
  var match = String(value).match(/(?:^|\D)((?:18|19|20|21)\d{2})(?:\D|$)/);
  return match ? Number(match[1]) : null;
}
function extractProductionYear(data) {
  if (!data || typeof data !== 'object') return null;
  var preferred = ['productionYear','production_year','yearOfProduction','releaseYear','release_year',
    'releaseDate','release_date','premiereYear','premiere_year','premiereDate','premiere_date',
    'firstAirDate','first_air_date','year'];
  for (var i = 0; i < preferred.length; i++) {
    if (data[preferred[i]] != null) {
      var year = yearFromValue(data[preferred[i]]);
      if (year) return year;
    }
  }
  var keys = Object.keys(data);
  for (var k = 0; k < keys.length; k++) {
    var key = keys[k], candidate = data[key];
    if (/(production|release|premiere|first.?air).*date|(production|release|premiere|first.?air).*year|^year$/i.test(key)) {
      var found = yearFromValue(candidate && typeof candidate === 'object' ?
        (candidate.date || candidate.value || candidate.year || candidate.sec) : candidate);
      if (found) return found;
    }
  }
  for (var j = 0; j < keys.length; j++) {
    var child = data[keys[j]];
    if (child && typeof child === 'object' && !Array.isArray(child)) {
      var nested = extractProductionYear(child);
      if (nested) return nested;
    }
  }
  return null;
}
function metadataFromTmdbHtml(html) {
  var raw = extractMeta(html, 'og:title') || extractMeta(html, 'twitter:title');
  if (!raw) {
    var match = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    if (match) raw = cleanText(match[1]);
  }
  var yearMatch = raw.match(/\(((?:18|19|20|21)\d{2})(?:\s*[–-]\s*(?:(?:18|19|20|21)\d{2}|present))?\)/i) ||
    raw.match(/\b((?:18|19|20|21)\d{2})\b/);
  var title = cleanText(raw.replace(/\s*[|—-]\s*The Movie Database.*$/i, '')
    .replace(/\s*\(TV Series[^)]*\)/i, '')
    .replace(/\s*\(TV Mini Series[^)]*\)/i, '')
    .replace(/\s*\(((?:18|19|20|21)\d{2}).*\)$/, ''));
  return { title: title, year: yearMatch ? Number(yearMatch[1]) : null };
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
    var retryable = !status || status === 408 || status >= 500;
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

function getTmdbMetadata(tmdbId, mediaType) {
  var key = typeof TMDB_API_KEY !== 'undefined' ? String(TMDB_API_KEY || '') : '';
  var pageUrl = TMDB_WEB + (mediaType === 'tv' ? '/tv/' : '/movie/') + encodeURIComponent(String(tmdbId));
  if (key) {
    var apiUrl = TMDB_API + '/' + (mediaType === 'tv' ? 'tv/' : 'movie/') +
      encodeURIComponent(String(tmdbId)) + '?api_key=' + encodeURIComponent(key) + '&language=pl-PL';
    diagnostic('TMDB API request: type=' + mediaType + ', id=' + tmdbId);
    return getJson(apiUrl).then(function (data) {
      var title = cleanText(data && (data.title || data.name || data.original_title || data.original_name) || '');
      if (title) return { title: title, year: extractProductionYear({
        release_date: data.release_date, first_air_date: data.first_air_date,
        production_year: data.production_year, year: data.year
      }) };
      return getText(pageUrl).then(metadataFromTmdbHtml);
    }).catch(function () { return getText(pageUrl).then(metadataFromTmdbHtml); });
  }
  diagnostic('TMDB API key unavailable; using public TMDB page');
  return getText(pageUrl).then(metadataFromTmdbHtml);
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
function tvpSearch(title, mediaType, requestedYear) {
  var kind = mediaType === 'tv' ? 'SERIAL' : 'VOD';
  var url = TVP_API + '/vods/search/' + kind +
    '?lang=pl&platform=BROWSER&keyword=' + encodeURIComponent(title);
  diagnostic('TVP search: type=' + kind + ', title="' + title + '"' +
    (requestedYear ? ', year=' + requestedYear : ''));
  return getJson(url).then(function (data) {
    var items = asArray(data);
    var matches = uniqueById(items.filter(function (item) {
      return item && item.id && item.title && !isExplicitlyPaid(item) && titlesMatch(item.title, title);
    }));
    diagnostic('TVP search result: received=' + items.length + ', exact free matches=' + matches.length);
    if (mediaType !== 'movie') return matches;
    if (!requestedYear) {
      diagnostic('Movie stopped: TMDB release year unavailable; refusing title-only match');
      return [];
    }
    return Promise.all(matches.map(function (item) {
      var searchYear = extractProductionYear(item);
      if (searchYear) return { item: item, year: searchYear };
      return getJson(TVP_API + '/vods/' + encodeURIComponent(String(item.id)) +
        '?lang=pl&platform=BROWSER').then(function (detail) {
        return { item: item, year: extractProductionYear(detail) };
      }).catch(function (error) {
        diagnostic('Movie metadata lookup failed for ' + item.id + ': ' +
          (error && error.message ? error.message : String(error)));
        return { item: item, year: null };
      });
    })).then(function (resolved) {
      var known = resolved.filter(function (entry) { return entry.year === Number(requestedYear); });
      var unknown = resolved.filter(function (entry) { return !entry.year; });
      var wrong = resolved.filter(function (entry) { return entry.year && entry.year !== Number(requestedYear); });
      if (unknown.length) diagnostic('Movie candidates without verified year: ' +
        unknown.map(function (entry) { return entry.item.id; }).join(', '));
      if (known.length !== 1 || unknown.length) {
        diagnostic('Movie stopped: year match is missing or ambiguous; refusing unsafe selection');
        return [];
      }
      diagnostic('Movie year matched: ' + requestedYear + ', TVP id=' + known[0].item.id +
        ', rejected different-year candidates=' + wrong.length);
      return [known[0].item];
    });
  });
}
function romanToNumber(value) {
  var roman = String(value || '').toUpperCase();
  if (!/^[IVXLCDM]+$/.test(roman)) return null;
  var map = { I: 1, V: 5, X: 10, L: 50, C: 100, D: 500, M: 1000 };
  var total = 0;
  for (var i = 0; i < roman.length; i++) {
    var current = map[roman.charAt(i)];
    var next = map[roman.charAt(i + 1)] || 0;
    total += current < next ? -current : current;
  }
  return total > 0 ? total : null;
}
function getSeasonNumber(item) {
  if (!item) return null;
  /* Generic number/ordinal fields are excluded: their meaning is not guaranteed to be a season number. */
  var values = [item.seasonNumber, item.season_number];
  for (var i = 0; i < values.length; i++) {
    if (values[i] != null && values[i] !== '' && isFinite(Number(values[i]))) return Number(values[i]);
  }
  var title = cleanText(item.title || item.name || '');
  var match = title.match(/(?:sezon|season|seria)\s*(\d+)/i) ||
    title.match(/(?:sezon|season|seria)\s*([IVXLCDM]+)/i) || title.match(/^(\d+)$/);
  if (match) return /^\d+$/.test(match[1]) ? Number(match[1]) : romanToNumber(match[1]);

  // This function is called only for objects from the TVP seasons endpoint.
  // In this context, a generic numeric "number" field identifies the season.
  if (item.number != null && item.number !== '' && isFinite(Number(item.number))) {
    diagnostic('Season number resolved from TVP season-list field number=' + item.number);
    return Number(item.number);
  }
  return null;
}
function findSeason(seasons, requested) {
  var wanted = Number(requested);
  if (!Array.isArray(seasons) || !isFinite(wanted)) return null;
  var matches = seasons.filter(function (item) { return getSeasonNumber(item) === wanted; });
  if (matches.length !== 1) {
    diagnostic(matches.length ? 'Ambiguous season S' + wanted + '; refusing to guess' :
      'Season S' + wanted + ' has no explicit match');
    return null;
  }
  return matches[0];
}
function episodeIdentityFromTitle(item) {
  if (!item) return null;
  var candidates = [item.title, item.name, item.subtitle, item.description];
  for (var i = 0; i < candidates.length; i++) {
    var title = cleanText(candidates[i] || '');
    var match = title.match(/S(\d{1,3})\s*E(\d{1,4})/i);
    if (match) return { season: Number(match[1]), episode: Number(match[2]), method: 'title-SxxExx' };
    match = title.match(/(?:odcinek|epizod|episode)\s*#?\s*(\d+)/i) ||
      title.match(/(\d+)\s*\.?(?:\s*odc\.?)/i);
    if (match) return { season: null, episode: Number(match[1]), method: 'title-episode-number' };
  }
  return null;
}
function findEpisode(episodes, requested, requestedSeason) {
  var wanted = Number(requested);
  var wantedSeason = Number(requestedSeason);
  if (!isFinite(wanted) || wanted < 1 || !Array.isArray(episodes)) return null;

  // Prefer an explicitly season-local number. TVP's generic "number" can
  // be a season-local number OR a series-wide ordinal, depending on endpoint.
  var localFields = ['seasonEpisodeNumber', 'season_episode_number'];
  for (var f = 0; f < localFields.length; f++) {
    var localField = localFields[f];
    var hasLocal = episodes.some(function (item) {
      return item && item[localField] != null && item[localField] !== '' &&
        isFinite(Number(item[localField]));
    });
    if (!hasLocal) continue;
    var localMatches = episodes.filter(function (item) {
      return item && item[localField] != null && item[localField] !== '' &&
        isFinite(Number(item[localField])) && Number(item[localField]) === wanted;
    });
    if (localMatches.length === 1) {
      diagnostic('Episode matched by explicit season-local ' + localField + '=' + wanted);
      return { item: localMatches[0], method: localField };
    }
    diagnostic(localMatches.length > 1 ?
      'Ambiguous season-local episode ' + wanted + '; refusing to guess' :
      'Season-local field ' + localField + ' has no match for episode ' + wanted);
    return null;
  }

  // First try TVP's explicit numeric fields. Keep "number" ahead of generic
  // episodeNumber because it is the field used by TVP's episode endpoint.
  var fields = ['number', 'episodeNumber', 'episode_number', 'episode'];
  for (var j = 0; j < fields.length; j++) {
    var field = fields[j];
    var hasField = episodes.some(function (item) {
      return item && item[field] != null && item[field] !== '' && isFinite(Number(item[field]));
    });
    if (!hasField) continue;
    var matches = episodes.filter(function (item) {
      if (!item || item[field] == null || item[field] === '' || !isFinite(Number(item[field]))) return false;
      if (Number(item[field]) !== wanted) return false;
      var identity = episodeIdentityFromTitle(item);
      return !(identity && identity.season != null && isFinite(wantedSeason) &&
        identity.season !== wantedSeason);
    });
    if (matches.length === 1) {
      diagnostic('Episode matched by explicit ' + field + '=' + wanted);
      return { item: matches[0], method: field };
    }
    if (matches.length > 1) {
      diagnostic('Ambiguous episode ' + wanted + ' in field ' + field + '; refusing to guess');
      return null;
    }
  }

  var titleMatches = episodes.filter(function (item) {
    var identity = episodeIdentityFromTitle(item);
    return identity && identity.episode === wanted &&
      (identity.season == null || !isFinite(wantedSeason) || identity.season === wantedSeason);
  });
  if (titleMatches.length === 1) {
    var identity = episodeIdentityFromTitle(titleMatches[0]);
    diagnostic('Episode matched by title metadata: ' + identity.method);
    return { item: titleMatches[0], method: identity.method };
  }
  if (titleMatches.length > 1) {
    diagnostic('Ambiguous title-based episode ' + wanted + '; refusing to guess');
    return null;
  }

  // Compatibility fallback from 2.2.0: the endpoint is already scoped to
  // one season, but its "number" may be a series-wide ordinal. Sort by that
  // number instead of trusting response order. Require complete, unique IDs.
  var numbered = episodes.filter(function (item) {
    return item && item.number != null && item.number !== '' && isFinite(Number(item.number));
  });
  if (numbered.length === episodes.length && numbered.length >= wanted) {
    numbered.sort(function (a, b) { return Number(a.number) - Number(b.number); });
    for (var k = 1; k < numbered.length; k++) {
      if (Number(numbered[k - 1].number) === Number(numbered[k].number)) {
        diagnostic('Cannot use sorted fallback: duplicate TVP number ' + numbered[k].number);
        return null;
      }
    }
    var selected = numbered[wanted - 1];
    diagnostic('Episode matched by sorted TVP number position (2.2-compatible): S' +
      requestedSeason + 'E' + wanted + ', TVP number=' + selected.number);
    return { item: selected, method: 'sorted-number-position' };
  }

  diagnostic('No safe identity for S' + requestedSeason + 'E' + wanted +
    '; refusing to guess an episode');
  return null;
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
          var result = findEpisode(episodes, episodeNumber, seasonNumber);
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
  var visited = [];
  function clearValue(value) {
    return value == null || value === false ||
      (typeof value === 'string' && /^(?:0|false|none|null|clear|unprotected|no)$/i.test(value.trim()));
  }
  function scan(node, depth, drmContext) {
    if (!node || typeof node !== 'object' || depth > 8 || visited.indexOf(node) >= 0) return false;
    visited.push(node);
    var keys = Object.keys(node);
    for (var i = 0; i < keys.length; i++) {
      var key = keys[i], value = node[key];
      var drmKey = /^(?:drm|drmProtected|widevine|playready|fairplay|license|licenseUrl|license_url|keySystem|encryption|protection|protectionType|contentProtection)$/i.test(key);
      if (drmContext && /^(?:type|system|scheme|method|enabled)$/i.test(key) && !clearValue(value)) return true;
      if (drmKey && !clearValue(value)) {
        if (typeof value !== 'object') return true;
        if (scan(value, depth + 1, true)) return true;
      }
      if (value && typeof value === 'object' && scan(value, depth + 1, drmContext || drmKey)) return true;
    }
    return false;
  }
  return scan(data, 0, false);
}
function qualityScore(source) {
  var label = typeof source === 'object' && source ?
    String(source.label || source.quality || source.resolution || source.height || source.name || '') : '';
  var match = label.match(/(2160|1440|1080|900|720|576|544|480|450|360)\s*p?/i);
  if (match) return Number(match[1]);
  if (/4k|uhd/i.test(label)) return 2160;
  if (/full\s*hd/i.test(label)) return 1080;
  if (/hd/i.test(label)) return 720;
  return 0;
}
function inspectHlsManifest(candidate) {
  return getText(candidate.src).then(function (manifest) {
    var height = 0, bandwidth = 0, match;
    var resolutions = /RESOLUTION=\d+x(\d+)/gi;
    while ((match = resolutions.exec(manifest)) !== null) height = Math.max(height, Number(match[1]) || 0);
    var bitrates = /(?:AVERAGE-)?BANDWIDTH=(\d+)/gi;
    while ((match = bitrates.exec(manifest)) !== null) bandwidth = Math.max(bandwidth, Number(match[1]) || 0);
    var isMaster = /#EXT-X-STREAM-INF\s*:/i.test(manifest);
    return {
      source: candidate.source, src: candidate.src, index: candidate.index,
      score: candidate.score || height, bandwidth: bandwidth,
      isMaster: isMaster, inspected: true
    };
  }).catch(function (error) {
    diagnostic('HLS manifest inspection failed for source #' + (candidate.index + 1) +
      ': ' + (error && error.message ? error.message : String(error)));
    return candidate;
  });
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
    var hls = Array.isArray(raw) ? raw : (raw ? [raw] : []);
    var candidates = [], seen = {};
    hls.forEach(function (source, index) {
      var src = typeof source === 'string' ? source : (source && (source.src || source.url));
      if (typeof src !== 'string' || !/^https:\/\//i.test(src) || seen[src]) return;
      seen[src] = true;
      candidates.push({ source: source, src: src, index: index, score: qualityScore(source) });
    });
    if (!candidates.length) return [];

    // Preserve every usable HLS source as in 2.3.0. Sort adaptive master
    // playlists first, then fixed sources from highest to lowest quality.
    return Promise.all(candidates.map(inspectHlsManifest)).then(function (ranked) {
      ranked.sort(function (a, b) {
        return Number(!!b.isMaster) - Number(!!a.isMaster) ||
          b.score - a.score || (b.bandwidth || 0) - (a.bandwidth || 0) || a.index - b.index;
      });
      var streams = ranked.map(function (candidate) {
        var source = candidate.source;
        var label = candidate.isMaster ? 'HLS adaptive' :
          (typeof source === 'object' && source ?
            (source.label || source.quality || source.resolution ||
              (candidate.score ? candidate.score + 'p' : 'HLS')) :
            (candidate.score ? candidate.score + 'p' : 'HLS'));
        return {
          name: 'TVP VOD PL',
          title: cleanText(title) + ' — ' + cleanText(label),
          url: candidate.src,
          quality: String(label),
          headers: HEADERS
        };
      });
      diagnostic('Playlist result: HLS entries=' + hls.length + ', usable=' + streams.length +
        ', adaptive masters=' + ranked.filter(function (entry) { return !!entry.isMaster; }).length +
        ', returned=all');
      return streams;
    });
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
function movieStreams(title, year) {
  return tvpSearch(title, 'movie', year).then(function (movies) {
    if (!movies.length) {
      diagnostic('Movie stopped: no exact free title match');
      return [];
    }
    return Promise.all(movies.map(function (movie) {
      return safePlaylist(String(movie.id), movie.title || title);
    })).then(flattenGroups);
  });
}
function resolveSerialCandidates(serials, requestedYear) {
  if (!serials || !serials.length) return Promise.resolve([]);
  if (serials.length === 1) return Promise.resolve(serials);
  if (!requestedYear) {
    diagnostic('Multiple exact serial-title matches but TMDB premiere year is unavailable; refusing ambiguous selection');
    return Promise.resolve([]);
  }
  return Promise.all(serials.map(function (serial) {
    return getJson(TVP_API + '/vods/serials/' + encodeURIComponent(String(serial.id)) +
      '?lang=pl&platform=BROWSER').then(function (detail) {
      return { item: serial, year: extractProductionYear(detail) };
    }).catch(function (error) {
      diagnostic('Serial metadata lookup failed for ' + serial.id + ': ' +
        (error && error.message ? error.message : String(error)));
      return { item: serial, year: null };
    });
  })).then(function (resolved) {
    var matches = resolved.filter(function (entry) { return entry.year === Number(requestedYear); });
    var unknown = resolved.filter(function (entry) { return !entry.year; });
    if (matches.length !== 1 || unknown.length) {
      diagnostic('Serial selection refused: premiere-year match is missing or ambiguous');
      return [];
    }
    diagnostic('Serial selected by premiere year ' + requestedYear + ': TVP id=' + matches[0].item.id);
    return [matches[0].item];
  });
}
function seriesStreams(title, year, season, episode) {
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
    return resolveSerialCandidates(serials, year).then(function (selectedSerials) {
      if (!selectedSerials.length) return [];
      return Promise.all(selectedSerials.map(function (serial) {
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
  return getTmdbMetadata(tmdbId, normalizedType).then(function (metadata) {
    var title = metadata && metadata.title, year = metadata && metadata.year;
    if (!title) return [];
    diagnostic('TMDB title resolved: "' + title + '"' + (year ? ' (' + year + ')' : ''));
    if (normalizedType === 'movie') {
      if (!year) diagnostic('TMDB release year unavailable; year-safe movie matching cannot be guaranteed');
      return movieStreams(title, year);
    }
    return seriesStreams(title, year, season, episode);
  }).then(function (streams) {
    diagnostic('Completed: streams returned=' + streams.length);
    return streams;
  }).catch(function (error) {
    diagnostic('Fatal scraper error: ' + (error && error.message ? error.message : String(error)));
    return [];
  });
}
module.exports = { getStreams: getStreams };
