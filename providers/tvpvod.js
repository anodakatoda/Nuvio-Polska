/**
 * TVP VOD PL — Nuvio local scraper.
 * Publiczne źródła HLS z TVP VOD. Bez obchodzenia DRM, logowania i płatności.
 * Runtime: Nuvio QuickJS and Hermes; deterministic season episode mapping.
 */
var TVP_API = 'https://vod.tvp.pl/api/products';
var TMDB_WEB = 'https://www.themoviedb.org';
var TMDB_API = 'https://api.themoviedb.org/3';
var REQUEST_ATTEMPTS = 2;
var SCRAPER_VERSION = '2.7.1';
var HEADERS = {
  'Referer': 'https://vod.tvp.pl/',
  'Accept': 'application/json, text/plain, */*'
};

function diagnostic(message) {
  try {
    var safe = String(message).replace(/https?:\/\/\S+/gi, '[URL]').replace(/api_key=[^&\s]+/gi, 'api_key=***');
    console.log('[TVP VOD PL ' + SCRAPER_VERSION + '] ' + safe);
  } catch (_) {}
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
function extractMeta(html, property) {
  var tags = html.match(/<meta\b[^>]*>/gi) || [];
  for (var i = 0; i < tags.length; i++) {
    var key = tags[i].match(/\s(?:property|name)\s*=\s*(["'])(.*?)\1/i);
    if (!key || key[2].toLowerCase() !== property) continue;
    var value = tags[i].match(/\scontent\s*=\s*(["'])(.*?)\1/i);
    if (value) return cleanText(value[2]);
  }
  return '';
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
  // Never take a year from a trailer, related product or nested season.
  for (var i = 0; i < preferred.length; i++) {
    var value = data[preferred[i]];
    if (value && typeof value === 'object') value = value.year || value.date || value.value;
    var year = yearFromValue(value);
    if (year) return year;
  }
  return null;
}
function metadataFromTmdbHtml(html) {
  var raw = extractMeta(html, 'og:title') || extractMeta(html, 'twitter:title');
  if (!raw) {
    var match = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    if (match) raw = cleanText(match[1]);
  }
  var yearMatch = raw.match(/\((?:TV (?:Mini )?Series\s+)?((?:18|19|20|21)\d{2})\b[^)]*\)/i);
  var title = cleanText(raw.replace(/\s*[|—-]\s*The Movie Database.*$/i, '')
    .replace(/\s*\(TV Series[^)]*\)/i, '')
    .replace(/\s*\(TV Mini Series[^)]*\)/i, '')
    .replace(/\s*\(((?:18|19|20|21)\d{2}).*\)$/, ''));
  return { title: title, year: yearMatch ? Number(yearMatch[1]) : null };
}
function retryDelay(response) {
  var headers = response.headers;
  var raw = headers && typeof headers.get === 'function' && headers.get('retry-after');
  if (!raw) return 1000;
  if (/^\d+$/.test(raw)) return Number(raw) * 1000;
  var date = Date.parse(raw);
  return isFinite(date) ? Math.max(0, date - Date.now()) : 1000;
}
function request(url, responseType, attempt) {
  // The Nuvio bridge may add a User-Agent directly to the supplied object.
  var headers = { Referer: HEADERS.Referer, Accept: HEADERS.Accept };
  if (url.indexOf('/videos/playlist?') >= 0) headers['Cache-Control'] = 'no-cache';
  return Promise.resolve().then(function () {
    return fetch(url, { method: 'GET', headers: headers });
  }).then(function (response) {
    if (!response || !response.ok) {
      var status = response ? response.status : 0;
      var error = new Error('HTTP ' + (status || 'no response'));
      error.status = status;
      if (status === 403 && response.headers && typeof response.headers.get === 'function' &&
          /IP diff/i.test(response.headers.get('x-error-message') || '')) {
        error.ipMismatch = true;
        diagnostic('TVP_IP_MISMATCH');
      }
      if (status === 429) error.wait = retryDelay(response);
      throw error;
    }
    if (responseType === 'text') return response.text();
    if (responseType === 'hls') return Promise.resolve(response.text()).then(function (body) {
      return { body: body, url: response.url || url };
    });
    // Nuvio TV can resolve json() with null when parsing fails.
    return Promise.resolve(response.json()).then(function (data) {
      if (!data || typeof data !== 'object') throw new Error('TVP_JSON_INVALID');
      return data;
    });
  }).catch(function (error) {
    var status = Number(error && error.status || 0);
    if (status === 429) {
      var wait = error.wait;
      diagnostic('TVP_RATE_LIMIT: HTTP 429, retry after ' + wait + ' ms');
      // QuickJS on TV may lack timers. Never busy-wait or retry before the deadline.
      if (attempt >= REQUEST_ATTEMPTS || wait > 2000 ||
          (wait > 0 && typeof setTimeout !== 'function')) throw error;
      var ready = wait === 0 ? Promise.resolve() :
        new Promise(function (resolve) { setTimeout(resolve, wait); });
      return ready.then(function () { return request(url, responseType, attempt + 1); });
    }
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

// Some Nuvio hosts can pass an unresolved IMDb title id to getStreams.
function resolveMetadata(id, type) {
  if (!/^tt/.test(id)) return getTmdbMetadata(id, type);
  var key = typeof TMDB_API_KEY !== 'undefined' && TMDB_API_KEY;
  if (!key) { diagnostic('TMDB_FIND_NO_KEY'); return Promise.resolve(null); }
  return getJson(TMDB_API + '/find/' + id + '?external_source=imdb_id&language=pl-PL&api_key=' +
    encodeURIComponent(key)).then(function (data) {
      var rows = type === 'movie' ? data.movie_results : data.tv_results;
      if (!Array.isArray(rows) || rows.length !== 1 || !rows[0] || !/^[1-9]\d*$/.test(String(rows[0].id))) {
        diagnostic('TMDB_FIND_AMBIGUOUS');
        return null;
      }
      return getTmdbMetadata(String(rows[0].id), type);
    });
}
function getTmdbMetadata(tmdbId, mediaType) {
  var key = typeof TMDB_API_KEY !== 'undefined' ? String(TMDB_API_KEY || '') : '';
  var pageUrl = TMDB_WEB + (mediaType === 'tv' ? '/tv/' : '/movie/') + encodeURIComponent(String(tmdbId));
  function fromPage() {
    diagnostic('TMDB_HTML_FALLBACK');
    return getText(pageUrl + '?language=pl-PL').then(metadataFromTmdbHtml);
  }
  if (key) {
    var apiUrl = TMDB_API + '/' + (mediaType === 'tv' ? 'tv/' : 'movie/') +
      encodeURIComponent(String(tmdbId)) + '?api_key=' + encodeURIComponent(key) + '&language=pl-PL&append_to_response=alternative_titles';
    diagnostic('TMDB API request: type=' + mediaType + ', id=' + tmdbId);
    return getJson(apiUrl).then(function (data) {
      var title = cleanText(data && (data.title || data.name || data.original_title || data.original_name) || '');
      if (data.id != null && String(data.id) !== String(tmdbId)) {
        diagnostic('TMDB_ID_CONFLICT');
        return null;
      }
      var names = [cleanText(data.original_title || data.original_name)];
      var alt = data.alternative_titles || {};
      var entries = alt.titles || alt.results;
      if (Array.isArray(entries)) entries.forEach(function (row) {
        if (row && row.iso_3166_1 === 'PL' && typeof row.title === 'string') names.push(cleanText(row.title));
      });
      if (title) return { tmdbId: String(tmdbId), title: title, original: names, seasons: data.seasons, year: extractProductionYear({
        release_date: data.release_date, first_air_date: data.first_air_date,
        production_year: data.production_year, year: data.year
      }) };
      return fromPage();
    }, function (error) {
      if (error.status === 429 || error.status === 404) throw error;
      return fromPage();
    });
  }
  diagnostic('TMDB API key unavailable; using public TMDB page');
  return fromPage();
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
  return /\.pl$/i.test(cleanText(left)) && a.slice(0, -2) === b ||
    /\.pl$/i.test(cleanText(right)) && b.slice(0, -2) === a;
}
// A year in parentheses can disambiguate a TVP title. It cannot replace
// the production year in the metadata or override a conflicting year.
function withoutYear(title, year) {
  var name = cleanText(title);
  var suffix = name.match(/\s+\(((?:19|20)\d{2})\)$/);
  return suffix && +suffix[1] === +year ? name.slice(0, suffix.index) : name;
}
function listedTitleMatches(item, title, year, kind) {
  if (!item || !item.title || (item.type && item.type !== kind)) return false;
  return titlesMatch(item.title, title) ||
    titlesMatch(withoutYear(item.title, year), withoutYear(title, year));
}
function isExplicitlyPaid(item) {
  if (!item || item.loginRequired === true || item.hidden === true || item.premium === true) return true;
  if ((item.type === 'VOD' || item.type === 'EPISODE') && item.video === false) return true;
  if (item.payable === true || item.isPaid === true || item.paid === true ||
      item.isFree === false || item.free === false) return true;
  return [item.accessType, item.access, item.offerType].some(function (value) {
    var access = cleanText(value).toLowerCase();
    return access !== 'unpaid' && /paid|premium|subscription|svod|tvod|transaction/.test(access);
  });
}
function validDetail(item, detail) {
  if (!detail || typeof detail !== 'object' || Array.isArray(detail) ||
      (!detail.title && !detail.id && !extractProductionYear(detail)) || detail.error || (detail.errors && detail.errors.length) ||
      isExplicitlyPaid(detail)) {
    diagnostic('TVP_DETAIL: restricted or missing metadata, id=' + item.id);
    return false;
  }
  if (detail.id != null && String(item.id) !== String(detail.id)) return false;
  if (item.type && detail.type && item.type !== detail.type) return false;
  if (detail.title && !listedTitleMatches(detail, item.title, extractProductionYear(detail) ||
      extractProductionYear(item), item.type || detail.type)) return false;
  return true;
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
// Only follow pagination explicitly advertised by TVP. Limit work per lookup
// and reject repeated pages when the server ignores the offset.
function tvpPages(url, narrowUrl) {
  var rows = [], pages = 0, seenPages = [];
  function next(offset) {
    var pageUrl = url + (offset ? '&firstResult=' + offset + '&maxResults=100' : '');
    return getJson(pageUrl).then(function (data) {
      var items = asArray(data), meta = data.meta || (data.data && data.data.meta);
      if (!offset && narrowUrl && meta && items.length && +meta.totalCount > 8 * items.length) {
        diagnostic('TVP_SEARCH_WITH_YEAR');
        return tvpPages(narrowUrl);
      }
      var signature = JSON.stringify(items.map(function (row) { return row && row.id; }));
      if (offset && (!items.length || seenPages.indexOf(signature) >= 0 || (meta && meta.firstResult != null && +meta.firstResult !== offset) ||
          (items[0] && rows[0] && items[0].id != null && items[0].id === rows[0].id))) {
        diagnostic('TVP_PAGE_REPEAT: offset=' + offset);
        throw new Error('TVP_PAGE_REPEAT');
      }
      seenPages.push(signature);
      rows = rows.concat(items);
      pages++;
      if (meta && items.length && offset + items.length < +meta.totalCount) {
        if (pages < 8) return next(offset + items.length);
        throw new Error('TVP_PAGE_LIMIT');
      }
      var seen = Object.create(null);
      return rows.filter(function (row) {
        if (!row || row.id == null) return true;
        var id = String(row.id), serialized = JSON.stringify(row);
        if (seen[id] && seen[id] !== serialized) throw new Error('TVP_PAGE_CONFLICT');
        if (seen[id]) return false;
        seen[id] = serialized;
        return true;
      });
    });
  }
  return next(0);
}
// A simplified keyword is for retrieval only. Verify against the full title.
// Production and premiere can be in different years. Keep the exception
// tied to the verified TVP record, both dates and a full normalized title.
function verifiedPremiere(item, production, premiere) {
  var dates = {
    '277681': ['komisarzalex', 2011, 2012],
    '277723': ['stawkawiekszanizzycie', 1967, 1968],
    '388529': ['koronakrolow', 2017, 2018]
  };
  var row = dates[String(item.id)];
  return !!row && row[0] === normalizeTitle(item.title) && row[1] === production && row[2] === premiere;
}
function tvpSearch(title, mediaType, requestedYear, original, keyword, attempt) {
  attempt = attempt || 1;
  var kind = mediaType === 'tv' ? 'SERIAL' : 'VOD';
  var url = TVP_API + '/vods/search/' + kind +
    '?lang=pl&platform=BROWSER&keyword=' + encodeURIComponent(keyword || title);
  diagnostic('TVP search: type=' + kind + ', title="' + title + '"' +
    (requestedYear ? ', year=' + requestedYear : ''));
  var narrowUrl = mediaType === 'movie' && requestedYear ?
    url + '%20' + encodeURIComponent(String(requestedYear)) : null;
  return tvpPages(url, narrowUrl).then(function (items) {
    var matches = uniqueById(items.filter(function (item) {
      return listedTitleMatches(item, title, requestedYear, kind) && item.id && !isExplicitlyPaid(item);
    }));
    diagnostic('TVP search result: received=' + items.length + ', exact free matches=' + matches.length);
    // Limit searches to three distinct TMDB titles. Never switch after an
    // ambiguous match, a permissions check or a failed metadata request.
    var names = [], used = [cleanText(title).toLowerCase()];
    [withoutYear(title, requestedYear)].concat(Array.isArray(original) ? original : [original]).forEach(function (value) {
      var name = cleanText(value), key = name.toLowerCase();
      if (name && used.indexOf(key) < 0 && names.length < 2) {
        used.push(key);
        names.push(name);
      }
    });
    var exact = items.filter(function (item) { return listedTitleMatches(item, title, requestedYear, kind); });
    var wrongYear = requestedYear && exact.every(function (item) {
      var year = extractProductionYear(item);
      return year && year !== requestedYear && !isExplicitlyPaid(item) &&
        !(mediaType === 'tv' && (verifiedPremiere(item, year, requestedYear) || year > requestedYear));
    });
    if (attempt < 3 && names.length && (!exact.length || wrongYear)) {
      diagnostic('TVP_ALTERNATE_TITLE');
      return tvpSearch(names[0], mediaType, requestedYear, names.slice(1), null, attempt + 1);
    }
    if (!exact.length && !keyword && attempt < 3) {
      var simple = title.replace(/[^a-zA-Z0-9ąćęłńóśźżĄĆĘŁŃÓŚŹŻ]+/g, ' ').trim();
      if (simple.length >= 4 && simple !== title) {
        diagnostic('TVP_KEYWORD_NORMALIZED');
        return tvpSearch(title, mediaType, requestedYear, [], simple, attempt + 1);
      }
    }
    if (mediaType !== 'movie') return matches;
    if (!requestedYear) {
      diagnostic('Movie stopped: TMDB release year unavailable; refusing title-only match');
      return [];
    }
    return Promise.all(matches.map(function (item) {
      var searchYear = extractProductionYear(item);
      if (searchYear && searchYear !== Number(requestedYear)) return { item: item, year: searchYear };
      return getJson(TVP_API + '/vods/' + encodeURIComponent(String(item.id)) +
        '?lang=pl&platform=BROWSER').then(function (detail) {
        if (!validDetail(item, detail)) return { item: item, blocked: true };
        return { item: item, detail: detail, year: extractProductionYear(detail) || searchYear };
      }).catch(function (error) {
        diagnostic('Movie metadata lookup failed for ' + item.id + ': ' +
          (error && error.message ? error.message : String(error)));
        return { item: item, year: null };
      });
    })).then(function (resolved) {
      resolved = resolved.filter(function (entry) { return !entry.blocked; });
      var known = resolved.filter(function (entry) { return entry.year === Number(requestedYear); });
      var unknown = resolved.filter(function (entry) { return !entry.year; });
      var wrong = resolved.filter(function (entry) { return entry.year && entry.year !== Number(requestedYear); });
      if (unknown.length) diagnostic('Movie candidates without verified year: ' +
        unknown.map(function (entry) { return entry.item.id; }).join(', '));
      // TVP can publish multiple product IDs for the very same broadcast.
      if (known.length > 1 && !unknown.length) {
        var first = known[0].detail;
        if (first && /^AUD-[A-Za-z0-9]+$/.test(first.szarpId) && first.duration > 0 &&
            known.every(function (entry) {
              var d = entry.detail;
              return d && d.szarpId === first.szarpId && d.duration === first.duration &&
                d.title === first.title && extractProductionYear(d) === Number(requestedYear);
            })) {
          known.sort(function (a,b) { return Number(b.item.id) - Number(a.item.id); });
          diagnostic('TVP_DUPLICATE_BROADCAST');
          return [known[0].item];
        }
      }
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
  var values = [item.seasonNumber, item.season_number];
  for (var i = 0; i < values.length; i++) {
    if (values[i] != null && values[i] !== '' && isFinite(Number(values[i]))) return Number(values[i]);
  }
  var title = cleanText(item.title || item.name || '');
  var match = title.match(/(?:sezon|season|seria)\s*(\d+)/i) ||
    title.match(/(?:sezon|season|seria)\s+([IVXLCDM]+)\b/i) || title.match(/^(\d+)$/);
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
  var matches = seasons.filter(function (item) {
    var declared = item && getSeasonNumber({title:item.title || item.name});
    return (declared == null || declared === wanted) && getSeasonNumber(item) === wanted && numberMatches(item.number, wanted) &&
      numberMatches(item.seasonNumber, wanted) && numberMatches(item.season_number, wanted);
  });
  if (matches.length !== 1) {
    diagnostic(matches.length ? 'Ambiguous season S' + wanted + '; refusing to guess' :
      'Season S' + wanted + ' has no explicit match');
    return null;
  }
  return matches[0];
}
function hasNumber(value) {
  return value != null && value !== '';
}
function numberMatches(value, expected) {
  return !hasNumber(value) || (/^\d+$/.test(String(value)) && Number(value) === expected);
}
function seasonRange(season) {
  var match = cleanText(season && season.display).match(/^(\d+)\s*[-–—]\s*(\d+)$/);
  if (!match || !+match[1] || !+match[2]) return null;
  return { start: Math.min(+match[1], +match[2]), end: Math.max(+match[1], +match[2]) };
}
function episodeRange(season, seasons, episodes, sn) {
  var declared = seasonRange(season);
  if (declared || sn < 2) return declared;
  // A list can be incomplete even if every returned number is consecutive.
  // Never identify the first episode by its position or the smallest number.
  var previous = (seasons || []).filter(function (s) { return getSeasonNumber(s) === sn - 1; });
  var prior = previous.length === 1 && seasonRange(previous[0]);
  if (!prior || !episodes.length) return null;
  var numbered = episodes.filter(function (item) { return item && hasNumber(item.number); });
  if (!numbered.length || !numbered.every(function (item) { return +item.number > prior.end; })) return null;
  // Use the previous season only when TVP indicates continuous numbering.
  if (prior.start === 1 && !numbered.some(function (item) { return +item.number === prior.end + 1; })) return null;
  return { start: prior.end + 1, end: Infinity };
}
function findEpisode(episodes, requested, requestedSeason, season, seasons, absoluteMode) {
  var wanted = Number(requested), sn = Number(requestedSeason);
  episodes = episodes.filter(function (item) {
    if (!item || !item.id || !numberMatches(item.seasonNumber, sn) || !numberMatches(item.season_number, sn)) return false;
    var ref = item.season;
    if (!ref || typeof ref !== 'object') return numberMatches(ref, sn);
    return numberMatches(ref.number, sn) && numberMatches(ref.seasonNumber, sn) &&
      numberMatches(ref.season_number, sn) && (ref.id == null || String(ref.id) === String(season.id));
  });
  var range = absoluteMode ? null : episodeRange(season, seasons, episodes, sn);
  var target = range ? range.start + wanted - 1 : wanted;
  if (range && target > range.end) return null;
  // A generic number in a later season can be a series-wide ordinal, even
  // when its value is small. A missing start must not silently shift the list.
  var localSequence = absoluteMode || sn <= 1 || episodes.some(function (item) {
    return item && +item.number === 1 && numberMatches(item.seasonNumber, sn) &&
      numberMatches(item.season && item.season.number, sn);
  });
  var matches = [];
  episodes.forEach(function (item) {
    var title = cleanText(item.title || item.name || item.subtitle);
    var tag = title.match(/\bS(\d+)\s*E(\d+)\b/i) ||
      title.match(/\b(?:sezon|season|seria)\s*(\d+)\s*[,.-]?\s*(?:odcinek|odc\.?|episode)\s*(\d+)/i);
    var label = title.match(/\b(?:odcinek|odc\.?|epizod|episode)\s*#?\s*(\d+)/i) ||
      title.match(/^(\d+)\s*\.?\s*odc\b/i);
    var first = /^odcinek pierwszy$/i.test(title);
    if (first && wanted !== 1) return;
    if (!numberMatches(item.seasonEpisodeNumber, wanted) ||
        !numberMatches(item.season_episode_number, wanted)) return;
    var local = hasNumber(item.seasonEpisodeNumber) || hasNumber(item.season_episode_number);
    var n = item.number;
    if (!hasNumber(n)) n = item.episodeNumber;
    if (!hasNumber(n)) n = item.episode_number;
    if (!hasNumber(n)) n = item.episode;
    function consistent(value) {
      return value === wanted || value === target || (!range && local && value === +n);
    }
    if (tag && (+tag[1] !== sn || !consistent(+tag[2]))) return;
    if (label && !consistent(+label[1])) return;
    if (hasNumber(n)) {
      if (!/^\d+$/.test(String(n)) || +n < 1) return;
      if (range && +n !== target) return;
      // A verified local field may coexist with a global number of unknown offset.
      if (!range && !local && !first) {
        if (+n !== wanted) return;
        if (!localSequence && !tag && hasNumber(item.number)) return;
      }
    } else if (!local && !tag && !label && !first) return;
    matches.push({item:item, method:range ? 'season-range' : local ? 'season-local' : 'episode-identity'});
  });
  return matches.length === 1 ? matches[0] : null;
}
function groupedRange(season) {
  // TVP folders such as "101–200" are absolute intervals, not TV seasons.
  var match = cleanText(season.title).match(/^(\d+)\s*[-–—]\s*(\d*)$/);
  if (!match || !+match[1]) return null;
  var display = seasonRange(season);
  var end = +match[2] || (display && display.end);
  if (!end || end < +match[1] || (display && (display.start < +match[1] || display.end > end))) return null;
  return {start:+match[1], end:end};
}
function absoluteEpisode(seasons, sn, ep) {
  if (sn === 1 && !Array.isArray(seasons)) return ep;
  if (!Array.isArray(seasons) || sn < 1 || sn > seasons.length) return null;
  var total = 0;
  for (var n = 1; n <= sn; n++) {
    var rows = seasons.filter(function (s) { return s && s.season_number === n; });
    if (rows.length !== 1 || !Number.isSafeInteger(rows[0].episode_count) || rows[0].episode_count < 1) return null;
    if (n === sn) return ep <= rows[0].episode_count ? total + ep : null;
    total += rows[0].episode_count;
  }
  return null;
}
// A rolling programme folder is not a season. A release window can start
// well before broadcast. Never use "since" alone to identify an episode.
function datedProgramme(serial, folder, sn, ep, tmdbId, absolute, load) {
  var key = typeof TMDB_API_KEY !== 'undefined' && TMDB_API_KEY;
  if (!key || !tmdbId || sn <= 0 || !folder.id || isExplicitlyPaid(folder)) return Promise.resolve(null);
  var path = TMDB_API + '/tv/' + tmdbId + '/season/' + sn + '/episode/' + ep;
  return getJson(path + '?language=pl-PL&api_key=' + encodeURIComponent(key)).then(function (meta) {
    if (!meta || +meta.season_number !== sn || +meta.episode_number !== ep ||
        !numberMatches(meta.show_id, +tmdbId) || !/^\d{4}-\d{2}-\d{2}$/.test(meta.air_date)) return null;
    var day = meta.air_date;
    return load(folder).then(function (rows) {
      var matches = rows.filter(function (row) {
        if (!row || !row.id || (row.type && row.type !== 'EPISODE') ||
            (row.season && row.season.id != null && String(row.season.id) !== String(folder.id)) ||
            (row.serial && row.serial.id != null && String(row.serial.id) !== String(serial.id))) return false;
        var title = cleanText(row.title);
        var date = title.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})(?:[, ]+\d{1,2}:\d{2})?,?$/);
        if (date) return [date[3], ('0' + date[2]).slice(-2), ('0' + date[1]).slice(-2)].join('-') === day;
        if (String(row.since || '').slice(0, 10) !== day) return false;
        var edition = title.match(/^odc(?:inek|\.)?\s*(\d+)\s*\/\s*(\d+)\s*$/i);
        if (edition) return +edition[1] === ep && +edition[2] === sn;
        var label = title.match(/^odc(?:inek|\.)?\s*(\d+)(?:\s*[-–—].*)?$/i);
        return !!label && (+label[1] === ep || +label[1] === absolute) && +label[1] === +row.number;
      });
      if (matches.length !== 1 || isExplicitlyPaid(matches[0])) {
        diagnostic('TVP_PROGRAMME_AMBIGUOUS_OR_UNAVAILABLE');
        return null;
      }
      var item = matches[0];
      diagnostic('TVP_PROGRAMME_DATE: id=' + item.id);
      return {id:String(item.id), title:cleanText(item.title), seasonTitle:day, episodeNumber:ep};
    });
  });
}
function getSerialEpisode(serial, seasonNumber, episodeNumber, tmdbSeasons, tmdbId) {
  var base = TVP_API + '/vods/serials/' + encodeURIComponent(String(serial.id));
  var query = '?lang=pl&platform=BROWSER';
  return tvpPages(base + '/seasons' + query).then(function (seasons) {
    if (serial.programme && +seasonNumber > 0) {
      var foldersByDate = seasons.filter(function (s) {
        return s && /^(wydania|odcinki)$/i.test(cleanText(s.title));
      });
      if (foldersByDate.length > 1) return null;
      if (serial.checkPilot && !foldersByDate.length) {
        var edition = findSeason(seasons, seasonNumber);
        var label = edition && cleanText(edition.title).match(/^(\d+)\.?\s*edycja$/i);
        if (label && +label[1] === +seasonNumber) {
          return datedProgramme(serial, edition, +seasonNumber, +episodeNumber, tmdbId, null, load);
        }
      }
      if (foldersByDate.length === 1) {
        var folder = foldersByDate[0], windowRange = seasonRange(folder);
        if (/^wydania$/i.test(cleanText(folder.title)) || serial.checkPilot ||
            (windowRange && windowRange.start > 1) || /[-–—]\s*-1$/.test(folder.display)) {
          return datedProgramme(serial, folder, +seasonNumber, +episodeNumber, tmdbId,
            absoluteEpisode(tmdbSeasons, +seasonNumber, +episodeNumber), load);
        }
      }
    }
    var grouped = +seasonNumber > 0 && seasons.some(function (s) {
      return s && /^\d+\s*[-–—]\s*\d*$/.test(cleanText(s.title));
    });
    // A single "Odcinki" list may be a rolling window (e.g. 3024–3163).
    // E01 must never be treated as the oldest currently available episode.
    var single = !grouped && seasons.some(function (s) { return s && /^odcinki$/i.test(cleanText(s.title)); }) && findSeason(seasons, 1);
    var continuous = +seasonNumber > 0 && single && /^odcinki$/i.test(cleanText(single.title)) &&
      seasons.every(function (s) { return s === single || !s || +s.number === 0 ||
        /^(extra|specjalne|materiały)$/i.test(cleanText(s.title)); });
    var season, absolute;
    if (grouped) {
      absolute = absoluteEpisode(tmdbSeasons, +seasonNumber, +episodeNumber);
      var folders = seasons.filter(function (s) {
        var range = s && groupedRange(s);
        return range && absolute >= range.start && absolute <= range.end;
      });
      if (folders.length !== 1) { diagnostic('TVP_GROUP_UNCERTAIN'); return null; }
      season = folders[0];
      if (!+season.number || findSeason(seasons, +season.number) !== season) return null;
    } else if (continuous) {
      absolute = absoluteEpisode(tmdbSeasons, +seasonNumber, +episodeNumber);
      var bounds = seasonRange(single);
      if (!absolute || (bounds && (absolute < bounds.start || absolute > bounds.end))) return null;
      season = single;
    } else {
      season = findSeason(seasons, seasonNumber);
    }
    if (serial.checkPilot && !grouped && !continuous) return null;
    if (!season || !season.id || isExplicitlyPaid(season) ||
        (+seasonNumber > 0 && /^(extra|wydania|materiały)$/i.test(cleanText(season.title)))) {
      diagnostic('TVP_SEASON: S' + seasonNumber + '; TVP seasons=' +
        seasons.map(function (s) { return cleanText(s && (s.title || s.number) || ''); }).join(', '));
      return null;
    }
    function load(folder) {
      return tvpPages(base + '/seasons/' + encodeURIComponent(folder.id) + '/episodes' + query);
    }
    function byNumber(rows, folder, number) {
      var eligible = rows.filter(function (row) { return row && +row.number === number; });
      var result = findEpisode(eligible, number, +folder.number, folder, [], true);
      if (result) result.method = 'absolute';
      return result;
    }
    var pilotFolder = serial.checkPilot && findSeason(seasons, 1);
    if (serial.checkPilot && (!pilotFolder || !pilotFolder.id || isExplicitlyPaid(pilotFolder) ||
        !seasonRange(pilotFolder) || seasonRange(pilotFolder).start !== 1)) return null;
    var ready = serial.checkPilot ? load(pilotFolder).then(function (rows) {
      var pilot = byNumber(rows, pilotFolder, 1);
      if (!pilot || extractProductionYear(pilot.item) !== serial.year) return null;
      return pilotFolder === season ? rows : load(season);
    }) : load(season);
    return ready.then(function (episodes) {
        if (!episodes) return null;
        var result = (grouped || continuous) ? byNumber(episodes, season, absolute) :
          findEpisode(episodes, episodeNumber, seasonNumber, season, seasons);
        if (!result || !result.item || !result.item.id) {
          diagnostic('TVP_EPISODE: S' + seasonNumber + 'E' + episodeNumber +
            '; episodes returned=' + episodes.length);
          return null;
        }
        if (isExplicitlyPaid(result.item)) {
          diagnostic('TVP_ACCESS: restricted episode');
          return null;
        }
        diagnostic('Episode selected by ' + result.method + ': S' + seasonNumber +
          'E' + episodeNumber + ', TVP id=' + result.item.id);
        return {
          id: String(result.item.id),
          title: cleanText(result.item.title || serial.title || 'TVP VOD'),
          seasonTitle: (grouped || continuous) ? 'Sezon ' + seasonNumber : cleanText(season.title || ('Sezon ' + seasonNumber)),
          episodeNumber: Number(episodeNumber)
        };
      });
  });
}
function isDrmProtected(data) {
  var visited = [];
  function clearValue(value) {
    return value == null || value === false || value === 0 ||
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
  var dimensions = label.match(/\d+\s*[x×]\s*(\d+)/i);
  if (dimensions) return Number(dimensions[1]);
  var match = label.match(/(2160|1440|1080|900|720|576|544|540|480|450|448|360|272|270|224)\s*p?/i);
  if (match) return Number(match[1]);
  if (/4k|uhd/i.test(label)) return 2160;
  if (/full\s*hd/i.test(label)) return 1080;
  if (/hd/i.test(label)) return 720;
  return 0;
}
function inspectHlsManifest(candidate) {
  var probe = probeHls(candidate);
  // Some hosts have no JS timers and enforce their own network timeout.
  if (typeof setTimeout !== 'function' || typeof clearTimeout !== 'function') return probe;
  return new Promise(function (resolve) {
    var timer = setTimeout(function () {
      diagnostic('TVP_HLS_TIMEOUT: source ' + (candidate.index + 1));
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
    if (!ok) diagnostic('TVP_HLS_AUDIO_INVALID');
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
      if (protectedHls(body)) { diagnostic('TVP_HLS_PROTECTED'); return false; }
      if (validHls(body) && /^[ \t]*#EXTINF:/m.test(body)) {
        return checkAudio(audio, audioId, base).then(function (ok) {
          if (ok) return true;
          failedAudio[audioId] = true;
          return probe(index + 1);
        });
      }
      return probe(index + 1);
    }, function (error) {
      diagnostic('TVP_HLS_VARIANT_HTTP: ' + (error.status || 0));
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
      diagnostic('TVP_HLS_PROTECTED');
      return null;
    }
    if (!/^https:\/\//i.test(response.url) || !validHls(manifest)) {
      diagnostic('TVP_HLS_INVALID: source ' + (candidate.index + 1));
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
      if (!valid) diagnostic('TVP_HLS_VARIANT: no usable variant in sample');
      return valid ? result : null;
    });
  }).catch(function (error) {
    if (error && (error.ipMismatch || error.status === 410)) candidate.stale = true;
    diagnostic('TVP_HLS_HTTP: inspection failed for source #' + (candidate.index + 1) +
      ': ' + (error && error.message ? error.message : String(error)));
    return null;
  });
}
function playlistStreams(videoId, title, previous) {
  var url = TVP_API + '/' + encodeURIComponent(videoId) +
    '/videos/playlist?platform=BROWSER&videoType=MOVIE';
  diagnostic('Playlist request: videoId=' + videoId);
  return getJson(url).then(function (data) {
    if (isExplicitlyPaid(data)) { diagnostic('TVP_ACCESS: playlist unavailable'); return []; }
    if (isDrmProtected(data)) {
      diagnostic('Playlist rejected: DRM indicators detected');
      return [];
    }
    var raw = data && data.sources && data.sources.HLS;
    var hls = Array.isArray(raw) ? raw : (raw ? [raw] : []);
    var candidates = [], seen = {};
    hls.forEach(function (source, index) {
      if (isExplicitlyPaid(source)) return;
      var src = typeof source === 'string' ? source : (source && (source.src || source.url));
      if (typeof src === 'string') {
        src = src.trim();
        if (/^\/\/[^/]/.test(src)) src = 'https:' + src;
      }
      if (typeof src !== 'string' || !/^https:\/\/[^\s/?#@]+(?:[/?#][^\s]*)?$/i.test(src) || seen[src] || (previous && previous[src])) return;
      seen[src] = true;
      candidates.push({ source: source, src: src, index: index, score: qualityScore(source) });
    });
    if (!candidates.length) return [];

    // Prefer adaptive masters, then fixed sources by descending quality.
    return Promise.all(candidates.map(inspectHlsManifest)).then(function (ranked) {
      ranked = ranked.filter(Boolean);
      // Ask TVP once for a fresh public URL. Never replay a rejected URL.
      if (!ranked.length && !previous && candidates.length &&
          candidates.some(function (entry) { return entry.stale; })) {
        diagnostic('TVP_HLS_REFRESH: videoId=' + videoId);
        return playlistStreams(videoId, title, seen);
      }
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
          headers: { Referer: HEADERS.Referer, Accept: '*/*' }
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
function movieStreams(title, year, original) {
  return tvpSearch(title, 'movie', year, original).then(function (movies) {
    if (!movies.length) {
      diagnostic('Movie stopped: TVP_NO_MATCH');
      return [];
    }
    return Promise.all(movies.map(function (movie) {
      return safePlaylist(String(movie.id), movie.title || title);
    })).then(flattenGroups);
  });
}
function resolveSerialCandidates(serials, requestedYear) {
  if (serials.length > 1 && !requestedYear) return Promise.resolve([]);
  return Promise.all(serials.map(function (item) {
    var year = extractProductionYear(item);
    var premiere = verifiedPremiere(item, year, requestedYear);
    var checkPilot = serials.length === 1 && requestedYear && year && year > requestedYear;
    if (requestedYear && year && year !== requestedYear && !checkPilot && !premiere) return null;
    return getJson(TVP_API + '/vods/serials/' + encodeURIComponent(String(item.id)) +
      '?lang=pl&platform=BROWSER').then(function (detail) {
        if (!validDetail(item, detail)) return null;
        var actual = extractProductionYear(detail) || year;
        var category = detail.mainCategory || item.mainCategory;
        var programme = !!category && (+category.id === 88 || +category.id === 205);
        if (requestedYear && actual && requestedYear !== actual) {
          if (premiere && actual === year) return {id:item.id, title:item.title, programme:programme, year:requestedYear};
          if (!checkPilot || actual !== year) return null;
          return {id:item.id, title:item.title, programme:programme, year:requestedYear, checkPilot:true};
        }
        return { id: item.id, title: item.title, programme:programme, year: actual };
      });
  })).then(function (entries) {
    var matches = entries.filter(Boolean);
    if (matches.length !== 1 || (serials.length > 1 && !matches[0].year)) {
      diagnostic('TVP_SERIAL: conflicting or ambiguous premiere year');
      return [];
    }
    return matches;
  });
}
function seriesStreams(title, year, season, episode, original, tmdbSeasons, tmdbId) {
  if (season == null || season === '' || !Number.isInteger(Number(season)) || Number(season) < 0 ||
      !Number.isInteger(Number(episode)) || Number(episode) < 1) {
    diagnostic('Series stopped: invalid season/episode parameters');
    return Promise.resolve([]);
  }
  return tvpSearch(title, 'tv', year, original).then(function (serials) {
    if (!serials.length) {
      diagnostic('Series stopped: TVP_NO_MATCH');
      return [];
    }
    return resolveSerialCandidates(serials, year).then(function (selectedSerials) {
      if (!selectedSerials.length) return [];
      return getSerialEpisode(selectedSerials[0], season, episode, tmdbSeasons, tmdbId).then(function (selected) {
        if (!selected) return [];
        var label = title + ' — ' + selected.seasonTitle + ', odc. ' + selected.episodeNumber;
        return safePlaylist(selected.id, label);
      });
    });
  });
}
function getStreams(tmdbId, mediaType, season, episode) {
  diagnostic('getStreams: id=' + String(tmdbId || '(missing)') +
    ', type=' + String(mediaType || '(missing)') +
    ', season=' + String(season == null ? '(missing)' : season) +
    ', episode=' + String(episode == null ? '(missing)' : episode));
  var normalizedType = mediaType === 'series' ? 'tv' : mediaType;
  tmdbId = String(tmdbId || '').trim().toLowerCase();
  var parsed = tmdbId.match(/^(?:(?:tmdb[:\/])?([1-9]\d*)|(?:imdb:)?(tt\d{7,10}))(?::(\d+):(\d+))?$/);
  if (parsed && parsed[3] != null) {
    if (normalizedType !== 'tv' || !numberMatches(season, +parsed[3]) ||
        !numberMatches(episode, +parsed[4])) return Promise.resolve([]);
    season = +parsed[3];
    episode = +parsed[4];
  }
  tmdbId = parsed && (parsed[1] || parsed[2]);
  if (!tmdbId || (normalizedType !== 'movie' && normalizedType !== 'tv')) {
    diagnostic('Stopped: missing TMDB id or unsupported media type');
    return Promise.resolve([]);
  }
  return resolveMetadata(tmdbId, normalizedType).then(function (metadata) {
    var title = metadata && metadata.title, year = metadata && metadata.year, original = metadata && metadata.original;
    if (!title) { diagnostic('TVP_METADATA: missing title'); return []; }
    diagnostic('TMDB title resolved: "' + title + '"' + (year ? ' (' + year + ')' : ''));
    if (normalizedType === 'movie') {
      if (!year) diagnostic('TMDB release year unavailable; year-safe movie matching cannot be guaranteed');
      return movieStreams(title, year, original);
    }
    return seriesStreams(title, year, season, episode, original, metadata.seasons, metadata.tmdbId);
  }).then(function (streams) {
    diagnostic('Completed: streams returned=' + streams.length);
    return streams;
  }).catch(function (error) {
    diagnostic('TVP_REQUEST: ' + (error && error.message ? error.message : String(error)));
    return [];
  });
}
module.exports = { getStreams: getStreams };
