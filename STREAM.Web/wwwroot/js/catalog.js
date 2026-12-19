// Playlist parsing and library organization, ported from PlaylistParser, SeriesCatalog, MovieCatalog and
// WatchHistory in the desktop app.

const isWeb = (value) => { try { const u = new URL(value); return u.protocol === "http:" || u.protocol === "https:"; } catch { return false; } };
export { isWeb };

const titleCase = (s) => s.toLowerCase().replace(/(^|[\s\-'(\[/])(\p{L})/gu, (_, sep, ch) => sep + ch.toUpperCase());

/** Condenses a group like "Movies | Action" or "USA - News" to its first segment. */
export function rootCategory(group) {
  if (!group || !group.trim()) return "Other";
  const clean = group.trim().replace(/\s+/g, " ");
  const root = clean.split(/[;:|/>]|\s+[-–—]\s+/).find((s) => s.trim().length > 0)?.trim() ?? "Other";
  return titleCase(root);
}
export const isKidsCategory = (group) => /\b(kids?|children(?:'s)?|preschool)\b/i.test(group);

const decodeEntities = (s) => s.includes("&") ? s.replace(/&(amp|lt|gt|quot|#39|apos);/g, (m, e) => ({ amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'", apos: "'" })[e]) : s;
export function attribute(info, name) {
  const m = info.match(new RegExp(`(?:^|\\s)${name.replace(/[-]/g, "\\-")}\\s*=\\s*"([^"]*)"`, "i"));
  return m ? m[1] : "";
}
export function quoteAwareComma(line) {
  let quoted = false;
  for (let i = 0; i < line.length; i++) { const c = line[i]; if (c === '"') quoted = !quoted; else if (c === "," && !quoted) return i; }
  return -1;
}

export function parsePlaylist(data) {
  const result = []; let info = null;
  for (const raw of data.split("\n")) {
    const line = raw.trim();
    if (/^#EXTINF:/i.test(line)) { info = line; continue; }
    if (!line || line.startsWith("#")) continue;
    if (info == null) continue;
    let url;
    try { url = new URL(line); } catch { info = null; continue; }
    if (url.protocol === "http:" || url.protocol === "https:") {
      const group = attribute(info, "group-title");
      let artwork = decodeEntities(attribute(info, "tvg-logo"));
      if (!isWeb(artwork)) artwork = "";
      const comma = quoteAwareComma(info);
      const path = url.pathname.toLowerCase();
      // Infer media type from the original group, before condensing its display category.
      const kind = /series|seasons|episodes/i.test(group) || path.includes("/series/") ? "Series"
        : /movies|vod|cinema/i.test(group) || path.includes("/movie/") ? "Movies" : "Live TV";
      const item = newItem({
        name: comma >= 0 ? info.slice(comma + 1).trim() || "Untitled channel" : "Untitled channel",
        group: rootCategory(group), isKids: isKidsCategory(group), sourceGroup: group, artworkUrl: artwork, url: line, kind,
        tvgId: attribute(info, "tvg-id"), streamId: streamIdOf(url), playlistIndex: result.length,
      });
      enrichSeries(item, attribute(info, "series-name"), attribute(info, "season-number"), attribute(info, "episode-number"));
      result.push(item);
    }
    info = null;
  }
  return result;
}

// Xtream-style servers name each stream by a number they hand out in order (".../movie/user/pass/123456.mkv"),
// so a higher number was uploaded later. -1 when the address has no such number.
const STREAM_NUMBER = /\/(\d{1,12})(?:\.[A-Za-z0-9]{2,5})?$/;
function streamIdOf(url) { const m = url.pathname.match(STREAM_NUMBER); return m ? Number(m[1]) : -1; }

const NO_LANGUAGES = Object.freeze([]);
export function newItem(fields) {
  return {
    name: "", group: "Other", sourceGroup: "", artworkUrl: "", url: "", kind: "Live TV", favorite: false, isKids: false, isNews: false,
    seriesTitle: "", episodeTitle: "", seasonNumber: null, episodeNumber: null, episodes: null, stationId: "",
    // tvgId: the playlist's tvg-id, e.g. "CNN.us@SD" (iptv-org channel and feed). languages: of a live channel
    // (see languages.js); empty when unknown.
    tvgId: "", languages: NO_LANGUAGES,
    // streamId: the server's number for the stream (higher is newer on Xtream-style servers), -1 when unknown.
    // playlistIndex: position in the merged playlists; later entries count as newer when there is no number.
    streamId: -1, playlistIndex: 0,
    resumeSummary: "", progress: 0, ...fields,
  };
}

// ---- Series ---------------------------------------------------------------------------------------------
const EPISODE = /(?<![\p{L}\p{N}])(?:S(?<s1>\d{1,4})\s*[. _/-]*E(?<e1>\d{1,4})|(?<s2>\d{1,4})x(?<e2>\d{1,4})|Season\s+(?<s3>\d{1,4})\s*[-:,. ]*Episode\s+(?<e3>\d{1,4}))(?!\d)/iu;
const num = (v) => { const n = /^\d+$/.test(String(v ?? "").trim()) ? parseInt(v, 10) : NaN; return Number.isFinite(n) && n >= 0 ? n : null; };
const trimChars = (s) => s.replace(/^[\s\-:.|_]+|[\s\-:.|_]+$/g, "");

export function enrichSeries(item, seriesName = "", season = "", episode = "") {
  if (item.kind !== "Series") return;
  const m = item.name.match(EPISODE);
  const g = m?.groups ?? {};
  item.seasonNumber = num(season) ?? (m ? num(g.s1 ?? g.s2 ?? g.s3) : null);
  item.episodeNumber = num(episode) ?? (m ? num(g.e1 ?? g.e2 ?? g.e3) : null);
  const title = m ? trimChars(item.name.slice(0, m.index)) : item.name.trim();
  item.seriesTitle = seriesName.trim() || title || item.name;
  item.episodeTitle = m ? trimChars(item.name.slice(m.index + m[0].length)) : "";
}

const squash = (s) => s.trim().replace(/\s+/g, " ");
export const seriesKey = (item) => (item.isKids ? "kids:" : "general:") + squash(item.seriesTitle || item.name).toUpperCase();
export const seasonLabel = (season) => season == null ? "Other episodes" : season === 0 ? "Specials" : `Season ${season}`;
const byEpisode = (a, b) => (a.seasonNumber ?? Infinity) - (b.seasonNumber ?? Infinity) || (a.episodeNumber ?? Infinity) - (b.episodeNumber ?? Infinity);

/** Non-series items pass through (filtered by search); series episodes collapse into one card per show. */
export function cards(source, search) {
  const q = search.toLowerCase(); const out = []; const groups = new Map();
  for (const item of source) {
    if (item.kind !== "Series") { if (!q || item.name.toLowerCase().includes(q)) out.push(item); continue; }
    const key = seriesKey(item);
    let list = groups.get(key); if (!list) groups.set(key, list = []);
    list.push(item);
  }
  for (const list of groups.values()) {
    const episodes = list.slice().sort((a, b) => byEpisode(a, b) || a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
    if (q && !episodes.some((e) => e.name.toLowerCase().includes(q) || e.seriesTitle.toLowerCase().includes(q))) continue;
    const first = episodes[0];
    const card = newItem({
      name: first.seriesTitle || first.name, seriesTitle: first.seriesTitle, kind: "Series", group: first.group, isKids: first.isKids,
      artworkUrl: episodes.find((e) => e.artworkUrl)?.artworkUrl ?? "", favorite: episodes.every((e) => e.favorite), episodes,
    });
    // Cards are made afresh on every filter; the show's sort key is kept on its first episode.
    card._orderKey = first._cardKey ??= makeOrderKey(card.name); card._orderName = card.name;
    out.push(card);
  }
  return out;
}

export function firstEpisode(episodes) {
  return episodes.find((e) => e.seasonNumber === 1 && e.episodeNumber === 1)
    ?? episodes.filter((e) => e.seasonNumber > 0).sort(byEpisode)[0]
    ?? episodes[0] ?? null;
}

export function cardTitle(item) {
  if (!item.episodes && item.episodeNumber != null) return `E${String(item.episodeNumber).padStart(2, "0")}  ·  ${item.episodeTitle || item.seriesTitle}`;
  return item.name;
}
export function cardSubtitle(item) {
  if (item.kind === "Radio") return [item.group, ...item.sourceGroup.split(",").map((t) => t.trim()).filter(Boolean).slice(0, 2)].join("  ·  ");
  if (item.kind === "Folder") return item.group;
  if (item.isNews) return item.group === "Featured" ? "Free live news" : item.group + "  ·  news";
  if (item.resumeSummary) return item.resumeSummary;
  if (item.episodes) {
    const seasons = new Set(item.episodes.filter((e) => e.seasonNumber != null).map((e) => e.seasonNumber)).size;
    const text = item.episodes.length === 1 ? "1 episode" : `${item.episodes.length} episodes`;
    return seasons === 0 ? text : text + (seasons === 1 ? " · 1 season" : ` · ${seasons} seasons`);
  }
  if (item.kind === "Series") return seasonLabel(item.seasonNumber);
  return item.group;
}

export function inView(item, view) {
  if (view === "Kids") return item.isKids;
  if (view === "Favorites") return item.favorite;
  return !item.isKids && item.kind === view;
}

// ---- A to Z ---------------------------------------------------------------------------------------------
// Alphabetical library order. Case, accents, a leading "The" and a channel tag such as "US:" or "[UK]" are
// ignored; titles that start with a digit or a non-Latin letter come first, under "#".
export const LETTERS = "#ABCDEFGHIJKLMNOPQRSTUVWXYZ";
const SORT_TAG = /^\s*(?:\[[A-Z]{2,3}\]|\|[A-Z]{2,3}\||[A-Z]{2,3}\s*[|:])\s*/;
const MARKS = /\p{Mn}/gu, LEADING = /^[^\p{L}\p{N}]+/u, PLAIN = /^[\x00-\x7f]*$/;
export function sortKey(name) {
  let text = name.replace(SORT_TAG, "");
  if (!PLAIN.test(text)) text = text.normalize("NFD").replace(MARKS, "");
  text = text.replace(LEADING, "").toUpperCase();
  return text.startsWith("THE ") && text.length > 4 ? text.slice(4).trimStart() : text;
}
// One string that orders "#" titles first, then by sort key (titles with the same key go by their full name).
function makeOrderKey(name) {
  const key = sortKey(name);
  return (key.length > 0 && key[0] >= "A" && key[0] <= "Z" ? "1" : "0") + key;
}
function compareOrder(a, b) {
  const x = orderKey(a), y = orderKey(b);
  if (x !== y) return x < y ? -1 : 1;
  return a.name === b.name ? 0 : a.name.toUpperCase() < b.name.toUpperCase() ? -1 : 1;
}
function orderKey(item) {
  if (item._orderName !== item.name) { item._orderKey = makeOrderKey(item.name); item._orderName = item.name; }
  return item._orderKey;
}
/** "#" or "A" to "Z": the letter an item is listed under. */
export function letterOf(item) { const key = orderKey(item); return key[0] === "1" ? key[1] : "#"; }
/**
 * A to Z copy of the items. Playlists can hold hundreds of thousands of entries, so the library is sorted once
 * when it loads; a filtered view of it is then already in order, which this checks in one pass instead of sorting.
 */
export function order(items) {
  const list = items.slice();
  for (let i = 1; i < list.length; i++)
    if (compareOrder(list[i - 1], list[i]) > 0) { list.sort(compareOrder); break; }
  return list;
}
/** Newest first: by the server's stream number, then by playlist position (later is newer). */
export function newest(items) {
  return items.slice().sort((a, b) => (b.streamId ?? -1) - (a.streamId ?? -1) || (b.playlistIndex ?? 0) - (a.playlistIndex ?? 0));
}

// ---- Movies ---------------------------------------------------------------------------------------------
export function movieLookup(title) {
  let clean = title.trim().replace(/^\s*(?:\[[A-Z]{2,3}\]|[A-Z]{2,3}\s*[|:])\s*/, "");
  clean = clean.replace(/\s*(?:\[|\()?\b(?:2160p|1080p|720p|4K|UHD|FHD|HD)\b(?:\]|\))?\s*$/i, "").trim();
  const y = clean.match(/\s*[\[(]((?:19|20)\d{2})[\])]\s*$/);
  return { title: y ? clean.slice(0, y.index).trim() : clean, year: y ? y[1] : "" };
}
export const movieKey = (movie) => "movie:" + (movie.isKids ? "kids:" : "general:") + squash(movie.name).toUpperCase();
export const normalize = (v) => v.replace(/[^\p{L}\p{N}]/gu, "").toUpperCase();
export function isExactMovieMatch(playlistTitle, match) {
  const q = movieLookup(playlistTitle);
  return normalize(q.title) === normalize(match.name) && (!q.year || q.year === match.year);
}

// ---- Watch history --------------------------------------------------------------------------------------
export const tracksHistory = (item) => item.kind === "Series" || item.kind === "Movies";
export const historyKey = (item) => item.kind === "Movies" ? movieKey(item) : seriesKey(item);

export class WatchHistory {
  constructor(load, save) { this.saveFn = save; this.entries = load() ?? {}; }
  get(item) { return this.entries[historyKey(item)] ?? null; }
  save(item, positionMs, durationMs, ended = false) {
    if (!tracksHistory(item) || (positionMs < 0 && !ended)) return true;
    // Movies count as finished once the credits are likely rolling; episodes only near the very end.
    const remaining = item.kind === "Movies" ? durationMs / 20 : Math.min(30000, durationMs / 50);
    this.entries[historyKey(item)] = {
      url: item.url, episodeName: item.name, season: item.seasonNumber, episode: item.episodeNumber,
      positionMs: Math.max(0, ended ? durationMs : positionMs), durationMs: Math.max(0, durationMs), updated: Date.now(),
      completed: ended || (durationMs > 0 && positionMs >= durationMs - remaining),
    };
    return this.saveFn(this.entries);
  }
}

/** What "resume" should play for a movie or series card, or { item: null }. */
export function resumeTarget(card, progress) {
  if (!progress) return { item: null, position: 0 };
  if (card.kind === "Movies") return progress.completed || progress.positionMs <= 0 ? { item: null, position: 0 } : { item: card, position: progress.positionMs };
  return resolveSeries(card, progress);
}
export function resolveSeries(series, progress) {
  if (!progress || !series.episodes) return { item: null, position: 0 };
  const episodes = series.episodes.slice().sort(byEpisode);
  const match = episodes.find((e) => e.url === progress.url)
    ?? (progress.season != null && progress.episode != null
      ? episodes.find((e) => e.seasonNumber === progress.season && e.episodeNumber === progress.episode)
      : episodes.find((e) => e.name === progress.episodeName));
  if (!match) return { item: null, position: 0 };
  if (progress.completed) return { item: episodes[episodes.indexOf(match) + 1] ?? null, position: 0 };
  return { item: match, position: Math.max(0, progress.positionMs) };
}

export function formatTime(ms, alwaysHours = false) {
  const t = Math.max(0, Math.floor(ms / 1000)); const h = Math.floor(t / 3600), m = Math.floor(t % 3600 / 60), s = t % 60;
  const pad = (n) => String(n).padStart(2, "0");
  return h > 0 || alwaysHours ? `${alwaysHours ? pad(h) : h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}
export function initials(name) {
  const words = name.replace(/[^\p{L}\p{N}\s]/gu, " ").trim().split(/\s+/).filter(Boolean);
  return (words.length >= 2 ? words[0][0] + words[1][0] : (words[0] ?? "?").slice(0, 2)).toUpperCase();
}
