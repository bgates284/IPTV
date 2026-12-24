// Brings the desktop app's library into this browser: playlists (including provider logins in their
// addresses), favorites, watch history, radio favorites, game scores, themes and the OMDb and TMDb keys. The local
// server reads them from %LOCALAPPDATA%/IPTVDashboard and Windows Credential Manager on request.
import { load, save } from "./store.js";

const camelTheme = (t) => ({ name: t.Name, background: t.Background, surface: t.Surface, accent: t.Accent, text: t.Text, muted: t.Muted });

/** Fetches and stores the desktop data. Resolves to true if anything was imported. */
export async function importDesktop() {
  const response = await fetch("api/desktop-import", { cache: "no-store" });
  if (!response.ok) return false;
  const data = await response.json();
  if (!data.found) return false;
  const s = data.settings ?? {};
  const current = load("settings", {});
  save("settings", {
    ...current,
    playlists: Array.isArray(s.Playlists) ? s.Playlists : current.playlists,
    lastSelectedIndex: Number.isInteger(s.LastSelectedIndex) ? s.LastSelectedIndex : 0,
    loadAllPlaylists: s.LoadAllPlaylists !== false,
    metadataSource: s.MetadataSource === "OMDb" ? "OMDb" : "TVmaze",
    themeName: s.ThemeName || current.themeName || "Midnight",
    customThemes: (s.CustomThemes ?? []).map(camelTheme),
    favorites: [...new Set([...(current.favorites ?? []), ...(s.Favorites ?? [])])],
    liveLanguage: typeof s.LiveLanguage === "string" ? s.LiveLanguage : current.liveLanguage ?? "",
    movieSort: s.MovieSort === "az" || s.MovieSort === "newest" ? s.MovieSort : current.movieSort ?? "newest",
    audioTrack: s.AudioTrack || current.audioTrack || "",
    subtitleTrack: s.SubtitleTrack || current.subtitleTrack || "",
  });
  if (data.watchHistory) {
    const history = load("watch-history", {});
    for (const [key, p] of Object.entries(data.watchHistory)) {
      const entry = { url: p.Url, episodeName: p.EpisodeName, season: p.Season, episode: p.Episode, positionMs: p.PositionMs, durationMs: p.DurationMs, completed: p.Completed, updated: Date.parse(p.UpdatedUtc) || 0 };
      if (!history[key] || (history[key].updated ?? 0) < entry.updated) history[key] = entry; // keep whichever is newer
    }
    save("watch-history", history);
  }
  if (data.games) {
    const scores = load("games", {});
    for (const [game, score] of Object.entries(data.games)) scores[game] = Math.max(scores[game] ?? 0, score);
    save("games", scores);
  }
  if (Array.isArray(data.radioFavorites)) {
    const existing = load("radio-favorites", []), urls = new Set(existing.map((r) => r.url));
    const added = data.radioFavorites.filter((r) => !urls.has(r.Url)).map((r) => ({ name: r.Name, url: r.Url, artworkUrl: r.ArtworkUrl, country: r.Country, tags: r.Tags, stationId: r.StationId }));
    save("radio-favorites", [...existing, ...added]);
  }
  if (data.omdbKey) save("omdb-key", data.omdbKey);
  if (data.tmdbKey) save("tmdb-key", data.tmdbKey);
  save("desktop-imported", Date.now());
  return true;
}

/** First run in this browser: import automatically if the desktop app's data is there. */
export async function importOnFirstRun() {
  if (load("settings", null) || load("desktop-imported", null)) return false;
  try { return await importDesktop(); } catch { return false; }
}
