// Which language(s) each live channel is in, for the Live TV language filter (LanguageDirectory in the desktop
// app). Playlists rarely say, so this uses the iptv-org database (free, no key): its feeds list languages per
// channel, matched by the playlist's tvg-id ("CNN.us@SD"). Channels it doesn't know fall back to their country's
// main language, from the tvg-id's country code or a tag in the name such as "US:" or "[FR]". The tables are
// kept in this browser (IndexedDB: they are too big for localStorage) and refreshed weekly.
const API = "https://iptv-org.github.io/api/";
const WEEK = 7 * 24 * 3600 * 1000;

// ---- A one-entry store ----------------------------------------------------------------------------------
function database() {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open("stream", 1);
    open.onupgradeneeded = () => open.result.createObjectStore("files");
    open.onsuccess = () => resolve(open.result); open.onerror = () => reject(open.error);
  });
}
async function stored(key) {
  try {
    const db = await database();
    return await new Promise((resolve) => { const r = db.transaction("files").objectStore("files").get(key); r.onsuccess = () => resolve(r.result ?? null); r.onerror = () => resolve(null); });
  } catch { return null; } // private browsing, or storage switched off
}
async function store(key, value) {
  try { const db = await database(); db.transaction("files", "readwrite").objectStore("files").put(value, key); } catch { /* not kept; it downloads again next time */ }
}

// ---- The tables -----------------------------------------------------------------------------------------
async function json(file, signal) {
  const response = await fetch(API + file, { signal });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}
async function download(signal) {
  const [languages, feeds, countries] = await Promise.all([json("languages.json", signal), json("feeds.json", signal), json("countries.json", signal)]);
  const names = new Map(languages.map((l) => [String(l.code ?? "").toLowerCase(), l.name ?? ""]));
  const name = (code) => names.get(String(code ?? "").toLowerCase()) || String(code ?? "");
  // feeds: "channel.cc@feed" and "channel.cc" (main feed), lower case → language names.
  // countries: ISO country code, upper case → that country's main language.
  const index = { at: Date.now(), feeds: {}, countries: {} };
  for (const feed of feeds) {
    if (!Array.isArray(feed.languages)) continue;
    const langs = [...new Set(feed.languages.map(name).filter(Boolean))];
    if (!langs.length) continue;
    const channel = String(feed.channel ?? "").toLowerCase(), id = String(feed.id ?? "").toLowerCase();
    index.feeds[channel + "@" + id] = langs;
    // A tvg-id without "@feed" means the channel's main feed.
    if (feed.is_main === true || !(channel in index.feeds)) index.feeds[channel] = langs;
  }
  for (const c of countries) if (Array.isArray(c.languages) && c.languages.length) index.countries[String(c.code ?? "").toUpperCase()] = name(c.languages[0]);
  return index;
}

/** The language tables: this browser's copy when it is recent, else downloaded (the old copy if that fails). */
export async function loadLanguages(signal) {
  const cached = await stored("channel-languages");
  const usable = cached && cached.feeds && Object.keys(cached.feeds).length > 0;
  if (usable && Date.now() - cached.at < WEEK) return new LanguageIndex(cached);
  try { const fresh = await download(signal); store("channel-languages", fresh); return new LanguageIndex(fresh); }
  catch (error) { if (usable && !signal?.aborted) return new LanguageIndex(cached); throw error; }
}

// "US: CNN", "US| CNN", "|US| CNN", "[US] CNN", "US - CNN" in a channel name or its group.
const TAG = /^\s*(?:\[([A-Z]{2,3})\]|\|([A-Z]{2,3})\||([A-Z]{2,3})\s*(?:[|:]|\s-\s))/;
// Tags that are languages or regions rather than ISO country codes.
const TAG_LANGUAGES = { UK: "English", EN: "English", ENG: "English", AR: "Arabic", ARA: "Arabic", LAT: "Spanish", LATAM: "Spanish", SP: "Spanish", ESP: "Spanish", FRA: "French", GER: "German", ITA: "Italian", POR: "Portuguese", TUR: "Turkish", RUS: "Russian", HIN: "Hindi", EXYU: "Serbian" };
const TVG_COUNTRY = /\.([a-z]{2})(?:@|$)/i;
const NONE = Object.freeze([]);

export class LanguageIndex {
  constructor(tables) { this.feeds = tables.feeds; this.countries = tables.countries; }
  /** The languages of a channel; empty when unknown. */
  for(channel) {
    const id = channel.tvgId.trim().toLowerCase();
    if (id) {
      if (this.feeds[id]) return this.feeds[id];
      const at = id.indexOf("@");
      if (at > 0 && this.feeds[id.slice(0, at)]) return this.feeds[id.slice(0, at)];
      const spoken = this.countries[id.match(TVG_COUNTRY)?.[1].toUpperCase()];
      if (spoken) return [spoken];
    }
    for (const text of [channel.name, channel.sourceGroup]) {
      const tag = text.match(TAG);
      if (!tag) continue;
      const code = tag[1] ?? tag[2] ?? tag[3];
      if (TAG_LANGUAGES[code]) return [TAG_LANGUAGES[code]];
      if (this.countries[code]) return [this.countries[code]];
    }
    return NONE;
  }
  /** Tags every live channel in the list with its languages. */
  assign(items) { for (const c of items) if (c.kind === "Live TV") c.languages = this.for(c); }
}
