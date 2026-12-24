// Local persistence. The desktop app kept these files under %LOCALAPPDATA%/IPTVDashboard; the web app keeps
// the same data in this browser's localStorage under "stream:" keys.
const PREFIX = "stream:";

export function load(key, fallback) {
  try { const raw = localStorage.getItem(PREFIX + key); return raw == null ? fallback : JSON.parse(raw); }
  catch { return fallback; }
}
export function save(key, value) {
  try { localStorage.setItem(PREFIX + key, JSON.stringify(value)); return true; }
  catch { return false; } // quota exceeded or storage disabled
}
export function remove(key) { try { localStorage.removeItem(PREFIX + key); } catch { /* ignore */ } }

export const DEFAULT_PLAYLIST = "https://iptv-org.github.io/iptv/index.m3u";

export function loadSettings() {
  const s = load("settings", {});
  return {
    playlists: Array.isArray(s.playlists) ? s.playlists : [DEFAULT_PLAYLIST],
    lastSelectedIndex: Number.isInteger(s.lastSelectedIndex) ? s.lastSelectedIndex : 0,
    loadAllPlaylists: s.loadAllPlaylists !== false,
    metadataSource: s.metadataSource === "OMDb" ? "OMDb" : "TVmaze",
    themeName: s.themeName || "Midnight",
    customThemes: Array.isArray(s.customThemes) ? s.customThemes : [],
    favorites: new Set(Array.isArray(s.favorites) ? s.favorites : []),
    volume: Number.isFinite(s.volume) ? s.volume : 80,
    // Radio visuals style (see visualizer.js): "off" until chosen.
    visuals: ["off", "psychedelic", "spectrum", "oscilloscope", "rings"].includes(s.visuals) ? s.visuals : "off",
    // Live TV language filter; empty for all languages.
    liveLanguage: typeof s.liveLanguage === "string" ? s.liveLanguage : "",
    // Movies order: "newest" (last uploaded first) or "az".
    movieSort: s.movieSort === "az" ? "az" : "newest",
    // Audio track and subtitles last chosen, by name ("off": no subtitles); empty leaves it to the stream.
    audioTrack: typeof s.audioTrack === "string" ? s.audioTrack : "",
    subtitleTrack: typeof s.subtitleTrack === "string" ? s.subtitleTrack : "",
  };
}
export function saveSettings(settings) {
  return save("settings", { ...settings, favorites: [...settings.favorites] });
}

// Small time-limited cache for directory and metadata responses.
export function cacheGet(key, maxAgeMs) {
  const entry = load("cache:" + key, null);
  if (!entry) return null;
  return { value: entry.value, fresh: Date.now() - entry.at < maxAgeMs };
}
export function cacheSet(key, value) {
  if (save("cache:" + key, { at: Date.now(), value })) return;
  // Out of room: drop the oldest cache entries and try once more.
  const entries = [];
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (k && k.startsWith(PREFIX + "cache:")) { try { entries.push([k, JSON.parse(localStorage.getItem(k)).at || 0]); } catch { entries.push([k, 0]); } }
  }
  entries.sort((a, b) => a[1] - b[1]).slice(0, Math.max(1, Math.ceil(entries.length / 3))).forEach(([k]) => localStorage.removeItem(k));
  save("cache:" + key, { at: Date.now(), value });
}
