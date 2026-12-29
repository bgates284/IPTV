// Series and movie information. TVmaze is the default (free, no key). OMDb is optional: with a free key it adds
// IMDb ratings and movie details. Ported from SeriesMetadataClient.cs and OmdbMetadataClient.cs.
// Only show/movie titles (and IMDb ids) are sent; playlist addresses and watch history stay local.
import { fetchJson } from "./net.js";
import { cacheGet, cacheSet, load, save } from "./store.js";
import { movieKey, movieLookup, seriesKey } from "./catalog.js";

const WEEK = 7 * 24 * 3600 * 1000;
const TVMAZE = "https://api.tvmaze.com/";
const plain = (html) => (html ?? "").replace(/<br\s*\/?>/gi, "\n").replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&nbsp;/g, " ").trim();
const imageOf = (x) => x?.image ? (x.image.medium || x.image.original || "") : "";
export const fact = (facts, label) => facts.find(([l]) => l.toLowerCase() === label.toLowerCase())?.[1] ?? "";
export const matchLabel = (m) => `${m.name} (${m.premiered || m.year || "?"}) · ${m.imdbId || "#" + m.id}`;

// ---- Remembered matches ---------------------------------------------------------------------------------
const matches = load("metadata-matches", {});
const remember = (key, value) => { matches[key] = value; save("metadata-matches", matches); };
export const rememberedTvmaze = (series) => matches["tvmaze:" + seriesKey(series)] ?? null;
export const rememberedOmdbSeries = (series) => matches["omdb:" + seriesKey(series)] ?? "";
export const rememberedMovie = (movie) => matches["omdb:" + movieKey(movie)] ?? "";
export function rememberSeries(series, meta) {
  if (meta.provider === "OMDb") remember("omdb:" + seriesKey(series), meta.imdbId); else remember("tvmaze:" + seriesKey(series), meta.id);
}
export const rememberMovie = (movie, imdbId) => remember("omdb:" + movieKey(movie), imdbId);

// ---- Choosing between results ---------------------------------------------------------------------------
// When several results come back for a title: the closest name and year first, then, among equally close ones,
// the one with the most information. (TitleMatch.cs in the desktop app.)
const COMPARED = 3, SURE_UP_TO = 3;
const words = (t) => t.replace(/['’‘]/g, "").replace(/[^\p{L}\p{N}&]+/gu, " ").trim().toUpperCase();
const loose = (w) => w.replace(/\s*&\s*/g, " AND ").replace(/^(?:THE|AN|A) (?=.)/, "").trim();
const joined = (w) => w.replaceAll(" ", "");
/** 0 is the same name and year; higher is further off; null is a different title. */
export function closeness(playlistTitle, name, matchYear) {
  const wanted = movieLookup(playlistTitle); let year = 0;
  if (wanted.year) { const off = Math.abs(parseInt(matchYear, 10) - Number(wanted.year)); year = Number.isNaN(off) ? 1 : off === 0 ? 0 : off === 1 ? 1 : 4; }
  let a = words(wanted.title), b = words(name);
  if (!a || !b) return null;
  if (joined(a) === joined(b)) return year;
  a = loose(a); b = loose(b);
  if (joined(a) === joined(b)) return 2 + year;
  return year < 4 && (a.startsWith(b + " ") || b.startsWith(a + " ")) ? 8 + year : null;
}
/** How much there is to show for a title. lastSeason: the playlist's highest; a show without that many is unlikely to be the right one. */
export function information(d, popularity = 0, lastSeason = 0) {
  const votes = Number((/\(([\d,]+) votes\)/.exec(fact(d.facts, "IMDb rating"))?.[1] ?? "0").replaceAll(",", "")), episodes = d.episodes ?? [];
  const score = Math.min(d.description.length, 600) / 100 + d.facts.length + (d.poster ? 3 : 0) + Math.min(d.castMembers.length, 10) / 2 + Math.log10(1 + votes) * 3
    + Math.min(episodes.length, 100) / 20 + popularity / 10;
  return episodes.length && Math.max(...episodes.map((e) => e.season)) < lastSeason ? score - 30 : score;
}
/** The best of `found`: { best, sure, tied }. A pick that isn't sure should not be remembered. details loads a result's page. */
export async function chooseMatch(title, found, details, signal, lastSeason = 0) {
  const ranked = found.map((m) => ({ m, close: closeness(title, m.name, m.premiered ?? m.year) })).filter((r) => r.close !== null);
  if (!ranked.length) return { best: null, sure: false, tied: 0 };
  const nearest = Math.min(...ranked.map((r) => r.close));
  const tied = ranked.filter((r) => r.close === nearest).map((r) => r.m).sort((a, b) => (b.popularity ?? 0) - (a.popularity ?? 0));
  let best = tied[0], most = -Infinity, sure = nearest <= SURE_UP_TO;
  if (tied.length > 1) for (const m of tied.slice(0, COMPARED)) {
    try { const has = information(await details(m), m.popularity, lastSeason); if (has > most) { most = has; best = m; } }
    catch (e) { if (signal?.aborted) throw e; sure = false; } // compare again next time
  }
  return { best, sure, tied: tied.length };
}
/** What the page says about a pick, or "" when there was nothing to choose between. */
export const matchNote = ({ sure, tied }) => tied > 1 ? `${tied} titles match this name. This one has the most information; choose another above if it isn't right.`
  : sure ? "" : "This is the closest match. Choose another above if it isn't right.";

// ---- TVmaze ---------------------------------------------------------------------------------------------
export async function tvmazeSearch(name, signal) {
  const { title } = movieLookup(name);
  const results = await fetchJson(TVMAZE + "search/shows?q=" + encodeURIComponent(title), { signal, timeout: 20000 });
  return results.map((r) => ({ provider: "TVmaze", id: r.show.id, name: r.show.name ?? "", premiered: r.show.premiered ?? "", imdbId: r.show.externals?.imdb ?? "", popularity: r.show.weight ?? 0 }));
}
export async function tvmazeDetails(id, signal) {
  const key = "tvmaze-show:" + id; const cached = cacheGet(key, WEEK);
  if (cached?.fresh && cached.value.backdrop !== undefined) return cached.value; // older copies have no banner image
  try {
    const show = await fetchJson(`${TVMAZE}shows/${id}?embed[]=cast&embed[]=episodes`, { signal, timeout: 20000 });
    const facts = [];
    if (show.rating?.average != null) facts.push(["TVmaze rating", `${show.rating.average} / 10`]);
    for (const [field, label] of [["type", "Type"], ["language", "Language"], ["status", "Status"], ["premiered", "Premiered"], ["ended", "Ended"], ["runtime", "Runtime"], ["averageRuntime", "Average runtime"], ["officialSite", "Official site"]])
      if (show[field] != null && show[field] !== "") facts.push([label, String(show[field])]);
    if (show.genres?.length) facts.push(["Genres", show.genres.join(", ")]);
    for (const n of [show.network, show.webChannel]) if (n?.name) facts.push(["Network", n.name]);
    if (show.schedule?.days?.length) facts.push(["Schedule", show.schedule.days.join(", ") + " " + (show.schedule.time ?? "")]);
    const cast = show._embedded?.cast ?? [];
    const result = {
      provider: "TVmaze", id: show.id, imdbId: show.externals?.imdb ?? "", name: show.name ?? "", premiered: show.premiered ?? "",
      poster: imageOf(show), backdrop: await backgroundImage(id, signal), sourceUrl: show.url ?? "", description: plain(show.summary), facts,
      castMembers: cast.map((c) => ({ name: c.person?.name ?? "", character: c.character?.name ?? "", photo: imageOf(c.person) })).filter((m) => m.name),
      episodes: (show._embedded?.episodes ?? []).map((e) => ({ season: e.season, number: e.number ?? null, name: e.name ?? "", description: plain(e.summary), airDate: e.airdate ?? "", runtime: e.runtime != null ? String(e.runtime) : "", rating: e.rating?.average != null ? String(e.rating.average) : "", ratingSource: "TVmaze", cast: "", facts: "" })),
    };
    cacheSet(key, result);
    return result;
  } catch (e) { if (cached && !signal?.aborted) return cached.value; throw e; } // stale cache after network failures
}

// A wide background image for the details page: the show's main "background" image if it has one, else its
// first; "" (not an error) if there is none or the call fails.
async function backgroundImage(id, signal) {
  try {
    const images = await fetchJson(`${TVMAZE}shows/${id}/images`, { signal, timeout: 15000 });
    const backgrounds = images.filter((i) => i.type === "background");
    const pick = backgrounds.find((i) => i.main === true) ?? backgrounds[0];
    // Full resolution for the banner; "medium" only if that is all there is.
    return pick?.resolutions?.original?.url || pick?.resolutions?.medium?.url || "";
  } catch (e) { if (signal?.aborted) throw e; return ""; }
}

// ---- TMDb banners ---------------------------------------------------------------------------------------
// Wide backdrop images from TMDb for the banner on movie (and, when TVmaze has none, series) pages. Needs the
// person's free TMDb key: either the short "API key" or the long "API read access token". Answers, including
// "no image", are kept so each title is asked about once. (TmdbImages.cs in the desktop app.)
export const tmdbKey = () => load("tmdb-key", "") || "";
export const setTmdbKey = (key) => { save("tmdb-key", key.trim()); };
export const tmdbConfigured = () => tmdbKey().length > 0;
const backdrops = load("tmdb-backdrops", {});
async function tmdb(path, key, signal) {
  // The long read-access token goes in the Authorization header; the short API key goes in the query.
  const token = key.length > 40;
  const url = "https://api.themoviedb.org/3/" + (token ? path : path + (path.includes("?") ? "&" : "?") + "api_key=" + encodeURIComponent(key));
  const timeout = AbortSignal.timeout(15000);
  const response = await fetch(url, { signal: signal ? AbortSignal.any([signal, timeout]) : timeout, headers: token ? { authorization: "Bearer " + key } : {} });
  if (response.status === 401) throw new Error("The TMDb key was not accepted. Check it in Settings.");
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}
const firstBackdrop = (list) => (Array.isArray(list) ? list.map((i) => i.backdrop_path).find((p) => typeof p === "string" && p.startsWith("/")) : "") ?? "";
/** Backdrop address for a title (by IMDb id when known, else by name and year), or "" when there is none. */
export async function tmdbBackdrop(imdbId, title, year, series, signal) {
  const key = tmdbKey().trim();
  if (!key) return "";
  const cacheKey = (series ? "tv:" : "movie:") + (imdbId || personKey(title) + ":" + year);
  if (cacheKey in backdrops) return backdrops[cacheKey];
  let path = "";
  if (imdbId) path = firstBackdrop((await tmdb(`find/${encodeURIComponent(imdbId)}?external_source=imdb_id`, key, signal))[series ? "tv_results" : "movie_results"]);
  if (!path && title) {
    const query = series ? `search/tv?query=${encodeURIComponent(title)}` + (year.length === 4 ? "&first_air_date_year=" + year : "")
      : `search/movie?query=${encodeURIComponent(title)}` + (year.length === 4 ? "&year=" + year : "");
    path = firstBackdrop((await tmdb(query, key, signal)).results);
  }
  // "original" keeps the image's full resolution (usually 1920×1080); the banner never scales it up.
  backdrops[cacheKey] = path ? "https://image.tmdb.org/t/p/original" + path : "";
  save("tmdb-backdrops", backdrops);
  return backdrops[cacheKey];
}

// Headshots for names without one (OMDb gives names only), from TVmaze people search. Cached, including "none".
const people = load("people", {});
const personKey = (name) => name.replace(/[^\p{L}\p{N}]/gu, "").toUpperCase();
export async function personPhoto(name, signal) {
  const key = personKey(name);
  if (!key) return "";
  if (key in people) return people[key];
  const results = await fetchJson(TVMAZE + "search/people?q=" + encodeURIComponent(name), { signal, timeout: 15000 });
  people[key] = results.map((r) => r.person).filter((p) => personKey(p.name ?? "") === key).map(imageOf).find(Boolean) ?? "";
  save("people", people);
  return people[key];
}

// ---- OMDb -----------------------------------------------------------------------------------------------
const DAILY_LIMIT = 900; // stays under the advertised free 1,000/day
let pausedUntil = 0;
export const omdbKey = () => load("omdb-key", "") || "";
export const setOmdbKey = (key) => save("omdb-key", key.trim());
export const omdbConfigured = () => omdbKey().length > 0;
const validId = (id) => /^tt\d{7,10}$/.test(id);

function useAllowance() {
  const today = new Date().toISOString().slice(0, 10);
  const usage = load("omdb-usage", { day: today, count: 0 });
  if (usage.day !== today) { usage.day = today; usage.count = 0; }
  if (usage.count >= DAILY_LIMIT) throw new Error("Today's OMDb allowance in this app is used up. Cached information remains available.");
  usage.count++; save("omdb-usage", usage);
}
async function omdb(query, signal) {
  const key = omdbKey();
  if (!key) throw new Error("No OMDb key configured.");
  const cacheKey = "omdb:" + query; const cached = cacheGet(cacheKey, WEEK);
  if (cached?.fresh) return cached.value;
  if (Date.now() < pausedUntil) { if (cached) return cached.value; throw new Error("OMDb is paused briefly after an error."); }
  try {
    useAllowance();
    const json = await fetchJson(`https://www.omdbapi.com/?${query}&apikey=${encodeURIComponent(key)}`, { signal, timeout: 15000 });
    if (json.Response === "False" && /api key|limit/i.test(json.Error ?? "")) { pausedUntil = Date.now() + 10 * 60 * 1000; throw new Error("OMDb: " + json.Error); }
    cacheSet(cacheKey, json);
    return json;
  } catch (e) { if (cached && !signal?.aborted) return cached.value; throw e; }
}
const clean = (v) => v && v !== "N/A" ? v : "";
function omdbFacts(json) {
  const facts = [];
  if (clean(json.imdbRating)) facts.push(["IMDb rating", `${json.imdbRating} / 10` + (clean(json.imdbVotes) ? ` (${json.imdbVotes} votes)` : "")]);
  for (const [field, label] of [["Genre", "Genres"], ["Rated", "Certificate"], ["Runtime", "Runtime"], ["Released", "Released"], ["Director", "Director"], ["Writer", "Writer"], ["Language", "Language"], ["Country", "Country"], ["Awards", "Awards"], ["totalSeasons", "Seasons"], ["BoxOffice", "Box office"]])
    if (clean(json[field])) facts.push([label, json[field]]);
  for (const r of json.Ratings ?? []) if (r.Source !== "Internet Movie Database") facts.push([r.Source, r.Value]);
  return facts;
}
const castFromText = (text) => clean(text).split(",").map((n) => n.trim()).filter(Boolean).map((name) => ({ name, character: "", photo: "" }));

export async function omdbSearchSeries(title, signal) {
  const q = movieLookup(title);
  const json = await omdb("s=" + encodeURIComponent(q.title) + "&type=series" + (q.year ? "&y=" + q.year : ""), signal);
  return (json.Search ?? []).filter((r) => validId(r.imdbID)).map((r) => ({ provider: "OMDb", imdbId: r.imdbID, id: 0, name: r.Title, premiered: r.Year }));
}
export async function omdbSeriesDetails(imdbId, signal) {
  const json = await omdb(`i=${imdbId}&plot=full`, signal);
  if (json.Response === "False") throw new Error(json.Error || "Not found");
  return {
    provider: "OMDb", imdbId, id: 0, name: json.Title ?? "", premiered: clean(json.Year), poster: clean(json.Poster), sourceUrl: `https://www.imdb.com/title/${imdbId}/`,
    description: clean(json.Plot), facts: omdbFacts(json), castMembers: castFromText(json.Actors), episodes: [],
  };
}
export async function omdbEpisode(imdbId, season, episode, signal) {
  const json = await omdb(`i=${imdbId}&Season=${season}&Episode=${episode}&plot=full`, signal);
  // Validate against the parent series and the exact numbers before trusting the answer.
  const ok = json.Response !== "False" && (!json.seriesID || json.seriesID === imdbId) && parseInt(json.Season, 10) === season && parseInt(json.Episode, 10) === episode;
  const facts = ok ? omdbFacts(json).filter(([l]) => !["IMDb rating", "Runtime", "Released", "Genres"].includes(l)).map(([l, v]) => `${l}: ${v}`).join("\n") : "";
  return { season, number: episode, name: ok ? clean(json.Title) : "", description: ok ? clean(json.Plot) : "", airDate: ok ? clean(json.Released) : "", runtime: ok ? clean(json.Runtime).replace(/\s*min$/, "") : "", rating: ok && clean(json.imdbRating) ? json.imdbRating : "", ratingSource: "IMDb", cast: ok ? clean(json.Actors) : "", facts, missing: !ok };
}
export async function omdbSearchMovies(title, signal) {
  const q = movieLookup(title);
  const json = await omdb("s=" + encodeURIComponent(q.title) + "&type=movie" + (q.year ? "&y=" + q.year : ""), signal);
  return (json.Search ?? []).filter((r) => validId(r.imdbID)).map((r) => ({ imdbId: r.imdbID, name: r.Title, year: (r.Year ?? "").slice(0, 4) }));
}
export async function omdbMovieDetails(imdbId, signal) {
  const json = await omdb(`i=${imdbId}&plot=full`, signal);
  if (json.Response === "False") throw new Error(json.Error || "Not found");
  return { imdbId, name: json.Title ?? "", year: clean(json.Year), poster: clean(json.Poster), description: clean(json.Plot), facts: omdbFacts(json), castMembers: castFromText(json.Actors) };
}
