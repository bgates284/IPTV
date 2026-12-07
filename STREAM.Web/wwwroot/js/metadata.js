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

// ---- TVmaze ---------------------------------------------------------------------------------------------
export async function tvmazeSearch(title, signal) {
  const results = await fetchJson(TVMAZE + "search/shows?q=" + encodeURIComponent(title), { signal, timeout: 20000 });
  return results.map((r) => ({ provider: "TVmaze", id: r.show.id, name: r.show.name ?? "", premiered: r.show.premiered ?? "", imdbId: r.show.externals?.imdb ?? "" }));
}
export async function tvmazeDetails(id, signal) {
  const key = "tvmaze-show:" + id; const cached = cacheGet(key, WEEK);
  if (cached?.fresh) return cached.value;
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
      poster: imageOf(show), sourceUrl: show.url ?? "", description: plain(show.summary), facts,
      castMembers: cast.map((c) => ({ name: c.person?.name ?? "", character: c.character?.name ?? "", photo: imageOf(c.person) })).filter((m) => m.name),
      episodes: (show._embedded?.episodes ?? []).map((e) => ({ season: e.season, number: e.number ?? null, name: e.name ?? "", description: plain(e.summary), airDate: e.airdate ?? "", runtime: e.runtime != null ? String(e.runtime) : "", rating: e.rating?.average != null ? String(e.rating.average) : "", ratingSource: "TVmaze", cast: "", facts: "" })),
    };
    cacheSet(key, result);
    return result;
  } catch (e) { if (cached && !signal?.aborted) return cached.value; throw e; } // stale cache after network failures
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
  const json = await omdb("s=" + encodeURIComponent(title) + "&type=series", signal);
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
