// STREAM's Music page: the search, lists, queue and player bar, used by both apps.
// In the desktop app, MusicHost.cs hosts it: the app finds songs, plays them out of sight and keeps the library
// file, and the two talk by message. In the web app the page does that work itself (see "The web app's host"
// below): the server finds songs, YouTube's embedded player plays them, and the library is kept by the browser.
"use strict";
const $ = (id) => document.getElementById(id);
const host = window.chrome && window.chrome.webview;
let web = null;
const send = (message) => { if (host) host.postMessage(message); else if (web) web.handle(message); };

const ICONS = {
  play: "M8 5v14l11-7z", pause: "M6 5h4v14H6zm8 0h4v14h-4z", prev: "M6 6h2v12H6zm3.5 6 8.5 6V6z", next: "M16 6h2v12h-2zM6 18l8.5-6L6 6z",
  shuffle: "M10.6 9.2 5.4 4 4 5.4l5.2 5.2zM14.5 4l2 2L4 18.6 5.4 20 18 7.5l2 2V4zm.3 9.4-1.4 1.4 3.1 3.1-2 2.1H20v-5.5l-2 2z",
  repeat: "M7 7h10v3l4-4-4-4v3H5v6h2zm10 10H7v-3l-4 4 4 4v-3h12v-6h-2z",
  repeatOne: "M7 7h10v3l4-4-4-4v3H5v6h2zm10 10H7v-3l-4 4 4 4v-3h12v-6h-2zm-4-2V9h-1l-2 1v1h1.5v4z",
  heart: "m12 21-1.5-1.3C5.4 15.4 2 12.3 2 8.5 2 5.4 4.4 3 7.5 3c1.7 0 3.4.8 4.5 2.1C13.1 3.8 14.8 3 16.5 3 19.6 3 22 5.4 22 8.5c0 3.8-3.4 6.9-8.5 11.2z",
  heartLine: "M16.5 3c-1.7 0-3.4.8-4.5 2.1C10.900 3.800 9.200 3 7.500 3 4.400 3 2 5.400 2 8.500c0 3.800 3.400 6.900 8.500 11.200L12 21l1.500-1.300C18.600 15.400 22 12.300 22 8.500 22 5.400 19.600 3 16.500 3zm-4.400 15.600-.1.100-.1-.100C7.100 14.200 4 11.400 4 8.500 4 6.500 5.500 5 7.500 5c1.500 0 3 1 3.600 2.400h1.900C13.500 6 15 5 16.500 5c2 0 3.500 1.500 3.500 3.500 0 2.900-3.100 5.700-7.900 10.100z",
  more: "M6 10a2 2 0 1 0 0 4 2 2 0 0 0 0-4zm12 0a2 2 0 1 0 0 4 2 2 0 0 0 0-4zm-6 0a2 2 0 1 0 0 4 2 2 0 0 0 0-4z",
  radio: "M12 3a9 9 0 0 0-9 9h2a7 7 0 0 1 14 0h2a9 9 0 0 0-9-9zm0 4a5 5 0 0 0-5 5h2a3 3 0 0 1 6 0h2a5 5 0 0 0-5-5zm-1 5v9h2v-9z",
  home: "M10 20v-6h4v6h5v-8h3L12 3 2 12h3v8z",
  search: "M15.500 14h-.800l-.300-.300A6.500 6.500 0 1 0 14 15.500l.300.300v.800l5 5 1.500-1.500zm-6 0a4.500 4.500 0 1 1 0-9 4.500 4.500 0 0 1 0 9z",
  recent: "M13 3a9 9 0 0 0-9 9H1l4 4 4-4H6a7 7 0 1 1 2 4.900l-1.400 1.400A9 9 0 1 0 13 3zm-1 5v5l4.300 2.500.700-1.200-3.500-2.100V8z",
  queue: "M3 6h12v2H3zm0 4h12v2H3zm0 4h8v2H3zm14-4v6.200a3 3 0 1 0 2 2.800V12h3v-2z",
  list: "M3 5h2v2H3zm4 0h14v2H7zm-4 6h2v2H3zm4 0h14v2H7zm-4 6h2v2H3zm4 0h14v2H7z",
  visuals: "M3 10h3v10H3zm5-6h3v16H8zm5 4h3v12h-3zm5 5h3v7h-3z",
  plus: "M11 5h2v6h6v2h-6v6h-2v-6H5v-2h6z",
};
function icon(name) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg"); svg.setAttribute("viewBox", "0 0 24 24");
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path"); path.setAttribute("d", ICONS[name]); svg.append(path);
  return svg;
}
function h(tag, props, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props || {})) {
    if (key === "class") el.className = value; else if (key.startsWith("on")) el.addEventListener(key.slice(2), value); else if (value !== false && value != null) el.setAttribute(key, value === true ? "" : value);
  }
  el.append(...children.filter((c) => c != null && c !== false));
  return el;
}
const setIcon = (button, name) => button.replaceChildren(icon(name));

const VISUAL_STYLES = [["psychedelic", "Psychedelic"], ["spectrum", "Spectrum"], ["oscilloscope", "Oscilloscope"], ["rings", "Rings"]];

// ---- Library (saved by the app) ---------------------------------------------------------------------------
const lib = { favorites: [], playlists: [], recent: [], volume: 80, shuffle: false, repeat: "off", autoplay: true, visuals: "psychedelic" };
const cleanTrack = (t) => t && typeof t.id === "string" && /^[A-Za-z0-9_-]{11}$/.test(t.id)
  ? { id: t.id, title: String(t.title || "Untitled"), artist: String(t.artist || ""), album: String(t.album || ""), duration: String(t.duration || ""), thumb: typeof t.thumb === "string" && t.thumb.startsWith("https://") ? t.thumb : "" } : null;
const cleanList = (list) => (Array.isArray(list) ? list.map(cleanTrack).filter(Boolean) : []);
function loadLibrary(saved) {
  if (!saved || typeof saved !== "object") return;
  lib.favorites = cleanList(saved.favorites); lib.recent = cleanList(saved.recent).slice(0, 100);
  lib.playlists = (Array.isArray(saved.playlists) ? saved.playlists : []).filter((p) => p && typeof p.name === "string")
    .map((p, i) => ({ id: typeof p.id === "string" ? p.id : "p" + Date.now() + i, name: p.name.slice(0, 80), tracks: cleanList(p.tracks) }));
  if (Number.isFinite(saved.volume)) lib.volume = Math.min(100, Math.max(0, Math.round(saved.volume)));
  lib.shuffle = saved.shuffle === true; lib.autoplay = saved.autoplay !== false;
  if (VISUAL_STYLES.some(([id]) => id === saved.visuals)) lib.visuals = saved.visuals;
  lib.repeat = ["off", "all", "one"].includes(saved.repeat) ? saved.repeat : "off";
}
let saveTimer = 0;
function save() { clearTimeout(saveTimer); saveTimer = setTimeout(() => send({ type: "save", library: lib }), 400); }
const isFavorite = (track) => lib.favorites.some((t) => t.id === track.id);
function toggleFavorite(track) {
  if (isFavorite(track)) lib.favorites = lib.favorites.filter((t) => t.id !== track.id); else lib.favorites.unshift(track);
  save(); render(); renderBar();
}

// ---- Playing --------------------------------------------------------------------------------------------
let queue = [], pos = -1, now = null, finished = false, loading = false, watchdog = 0;
let state = { time: 0, duration: 0, paused: true };
let radioRequest = 0, radioThenPlay = false;

function playFrom(list, index) {
  queue = list.slice(); pos = index;
  if (lib.shuffle) { const first = queue.splice(pos, 1)[0]; shuffle(queue); queue.unshift(first); pos = 0; }
  start();
}
function shuffle(list, from = 0) {
  for (let i = list.length - 1; i > from; i--) { const j = from + Math.floor(Math.random() * (i - from + 1)); [list[i], list[j]] = [list[j], list[i]]; }
}
function start() {
  now = queue[pos]; if (!now) return;
  finished = false; loading = true; state = { time: 0, duration: 0, paused: false };
  send({ type: "volume", v: lib.volume }); send({ type: "play", id: now.id });
  lib.recent = [now, ...lib.recent.filter((t) => t.id !== now.id)].slice(0, 100); save();
  // A song that can't be played (removed, or not available here) would otherwise hold up the queue.
  clearTimeout(watchdog);
  const id = now.id;
  watchdog = setTimeout(() => {
    if (!loading || !now || now.id !== id) return;
    // A phone's browser may hold a song back until the player itself is tapped.
    if (web && web.waitingForTap()) { loading = false; state.paused = true; renderBar(); web.askForTap(); toast("Tap the player to start the music."); return; }
    toast("“" + now.title + "” couldn't be played."); next(true, true);
  }, web ? 8000 : 25000);
  render(); renderBar();
}
function stop() {
  clearTimeout(watchdog); loading = false; finished = true; state.paused = true; state.time = 0;
  send({ type: "pause" }); renderBar();
}
function next(auto, skipping) {
  if (!now) return;
  if (auto && !skipping && lib.repeat === "one") { start(); return; }
  if (pos + 1 < queue.length) { pos++; start(); return; }
  if (lib.repeat === "all" && queue.length > 0 && !skipping) { pos = 0; start(); return; }
  if (lib.autoplay) { radioThenPlay = true; send({ type: "radio", id: now.id, n: ++radioRequest }); if (auto) { finished = true; loading = true; renderBar(); } return; }
  if (auto) stop();
}
function previous() {
  if (!now) return;
  if (state.time > 3 || pos <= 0) { if (finished) start(); else { send({ type: "seek", t: 0 }); state.time = 0; renderBar(); } return; }
  pos--; start();
}
function togglePlay() {
  if (!now) return;
  if (finished) { start(); return; }
  send({ type: state.paused ? "resume" : "pause" }); state.paused = !state.paused; renderBar();
}
// Something else in STREAM starts playing: pause, and don't let a song that is still on its way start over it.
function interrupt() {
  if (!now || (state.paused && !loading)) return;
  radioThenPlay = false;
  if (finished) { stop(); return; }
  clearTimeout(watchdog); loading = false; state.paused = true;
  send({ type: "pause" }); renderBar();
}
function addRadio(items, thenPlay) {
  const have = new Set(queue.map((t) => t.id));
  const fresh = cleanList(items).filter((t) => !have.has(t.id));
  if (fresh.length === 0) { if (thenPlay) stop(); return; }
  queue.push(...fresh);
  if (thenPlay) { pos++; start(); } else render();
}

// ---- Views ----------------------------------------------------------------------------------------------
// Home (recommendations), search results (songs, playlists, albums), a playlist or album found there
// ("collection"), and the library's own lists: favorites, recently played, the queue and your playlists.
let view = { kind: "home" }, searching = false, searchError = "", searchRequest = 0, lastQuery = "", searchTab = "songs";
let results = [], resultPlaylists = [], resultAlbums = [];
let home = null, homeError = "", homeRequest = 0, homeAsked = 0;
const expanded = new Set(); // home rows of songs shown in full
let collection = null, collectionRequest = 0;
const cleanCard = (c) => c && typeof c.id === "string" && /^(VL|MPREb_)[A-Za-z0-9_-]{5,80}$/.test(c.id)
  ? { id: c.id, title: String(c.title || "Untitled"), subtitle: String(c.subtitle || ""), thumb: typeof c.thumb === "string" && c.thumb.startsWith("https://") ? c.thumb : "" } : null;
const cleanCards = (list) => (Array.isArray(list) ? list.map(cleanCard).filter(Boolean) : []);
const currentPlaylist = () => lib.playlists.find((p) => p.id === view.id);
function show(kind, id) { view = { kind, id }; if (kind === "home") askHome(); render(); $("list").scrollTop = 0; }
function askHome() {
  if (Date.now() - homeAsked < (home ? 30 * 60000 : 5000)) return;
  homeAsked = Date.now(); homeError = ""; send({ type: "home", n: ++homeRequest });
}
function openCollection(card) {
  collection = { ...card, tracks: [], loading: true, error: "" };
  view = { kind: "collection", id: card.id, back: view.kind === "collection" ? view.back : view };
  send({ type: "collection", id: card.id, n: ++collectionRequest });
  render(); $("list").scrollTop = 0;
}

function renderRail() {
  const item = (label, iconName, kind, id) => h("button", { class: view.kind === kind && view.id === id ? "on" : "", title: label, onclick: () => show(kind, id) }, icon(iconName), h("span", null, label));
  $("rail").replaceChildren(
    item("Home", "home", "home"), item("Search", "search", "search"), item("Favorites", "heart", "favorites"), item("Recently played", "recent", "recent"), item("Queue", "queue", "queue"),
    h("div", { class: "label" }, "PLAYLISTS"),
    ...lib.playlists.map((p) => item(p.name, "list", "playlist", p.id)),
    h("button", { title: "New playlist", onclick: () => newPlaylist() }, icon("plus"), h("span", null, "New playlist")));
}

function trackRow(track, list, index) {
  const current = now && now.id === track.id && (view.kind !== "queue" || index === pos);
  const art = track.thumb ? h("img", { src: track.thumb, alt: "", loading: "lazy", referrerpolicy: "no-referrer" }) : h("div", { class: "noart" });
  const fav = h("button", { class: "icon" + (isFavorite(track) ? " on" : ""), title: isFavorite(track) ? "Remove from favorites" : "Add to favorites", onclick: (e) => { e.stopPropagation(); toggleFavorite(track); } }, icon(isFavorite(track) ? "heart" : "heartLine"));
  const more = h("button", { class: "icon", title: "More", onclick: (e) => { e.stopPropagation(); trackMenu(e.currentTarget, track, index); } }, icon("more"));
  return h("div", { class: "row" + (current ? " current" : ""), onclick: () => { if (view.kind === "queue") { pos = index; start(); } else playFrom(list, index); } },
    art, h("div", { class: "meta" }, h("div", { class: "t" }, track.title), h("div", { class: "s" }, [track.artist, track.album].filter(Boolean).join(" • "))),
    h("div", { class: "d" }, track.duration), fav, more);
}
// A playlist or an album found on the home screen or by searching.
function cardTile(card) {
  const art = card.thumb ? h("img", { src: card.thumb, alt: "", loading: "lazy", referrerpolicy: "no-referrer" }) : h("div", { class: "noart" });
  return h("button", { class: "card", title: card.title, onclick: () => openCollection(card) }, art, h("div", { class: "ct" }, card.title), h("div", { class: "cs" }, card.subtitle));
}
const emptyNote = (text) => h("div", { class: "empty", style: "white-space: pre-line" }, text);
const playButton = (items, label) => h("button", { class: "btn", onclick: () => playFrom(items, 0) }, label || "▶  Play");
const songCount = (n) => n + (n === 1 ? " song" : " songs");

function renderHome(head, list) {
  head.replaceChildren(h("h1", null, "Home"));
  if (!home) { list.replaceChildren(emptyNote(homeError || "Loading recommendations…")); return; }
  list.replaceChildren(...home.map((section) => {
    if (section.songs.length > 0) {
      const all = expanded.has(section.title), shown = all ? section.songs : section.songs.slice(0, 6);
      return h("section", { class: "shelf" },
        h("div", { class: "shelf-head" }, h("h2", null, section.title), playButton(section.songs),
          section.songs.length > 6 && h("button", { class: "btn", onclick: () => { if (all) expanded.delete(section.title); else expanded.add(section.title); render(); } }, all ? "Show fewer" : "Show all " + section.songs.length)),
        ...shown.map((t, i) => trackRow(t, section.songs, i)));
    }
    return h("section", { class: "shelf" }, h("div", { class: "shelf-head" }, h("h2", null, section.title)), h("div", { class: "strip" }, ...section.collections.map(cardTile)));
  }));
}

function renderCollection(head, list) {
  const c = collection, back = view.back || { kind: "home" };
  head.replaceChildren(h("button", { class: "btn", onclick: () => { view = back; render(); } }, "‹  Back"));
  const shuffled = () => { const copy = c.tracks.slice(); shuffle(copy); playFrom(copy, 0); };
  const keep = () => {
    lib.playlists.push({ id: "p" + Date.now(), name: c.title.slice(0, 80), tracks: c.tracks.slice() }); save();
    toast("Saved to your playlists"); render();
  };
  const hero = h("div", { class: "hero" },
    c.thumb ? h("img", { src: c.thumb, alt: "", referrerpolicy: "no-referrer" }) : h("div", { class: "noart" }),
    h("div", { class: "hero-text" }, h("h1", null, c.title), h("div", { class: "s" }, c.subtitle || (c.tracks.length > 0 ? songCount(c.tracks.length) : "")),
      c.tracks.length > 0 && h("div", { class: "hero-actions" }, playButton(c.tracks), h("button", { class: "btn", onclick: shuffled }, "Shuffle"), h("button", { class: "btn", onclick: keep }, "＋  Save to my playlists"))));
  const body = c.loading ? [emptyNote("Loading…")] : c.error ? [emptyNote(c.error)] : c.tracks.length === 0 ? [emptyNote("There are no playable songs in this one.")] : c.tracks.map((t, i) => trackRow(t, c.tracks, i));
  list.replaceChildren(hero, ...body);
}

function renderSearch(head, list) {
  const tab = (name, label, count) => h("button", { class: "chip" + (searchTab === name ? " on" : ""), onclick: () => { searchTab = name; render(); $("list").scrollTop = 0; } }, label + (count > 0 ? "  " + count : ""));
  const found = lastQuery && !searching && !searchError;
  head.replaceChildren(h("h1", null, lastQuery ? "Results for “" + lastQuery + "”" : "Search"),
    ...(found ? [h("div", { class: "chips" }, tab("songs", "Songs", results.length), tab("playlists", "Playlists", resultPlaylists.length), tab("albums", "Albums", resultAlbums.length)),
      searchTab === "songs" && results.length > 0 && playButton(results)] : []));
  if (!found) { list.replaceChildren(emptyNote(searching ? "Searching…" : searchError || "Type a song, an artist, an album or a kind of playlist above.")); return; }
  if (searchTab === "songs") { list.replaceChildren(...(results.length > 0 ? results.map((t, i) => trackRow(t, results, i)) : [emptyNote("No songs found for that.")])); return; }
  const cards = searchTab === "playlists" ? resultPlaylists : resultAlbums;
  list.replaceChildren(cards.length > 0 ? h("div", { class: "cards" }, ...cards.map(cardTile)) : emptyNote("No " + searchTab + " found for that."));
}

function render() {
  const head = $("head"), list = $("list");
  if (view.kind === "playlist" && !currentPlaylist()) view = { kind: "home" };
  if (view.kind === "collection" && !collection) view = { kind: "home" };
  renderRail();
  if (view.kind === "home") { renderHome(head, list); return; }
  if (view.kind === "collection") { renderCollection(head, list); return; }
  if (view.kind === "search") { renderSearch(head, list); return; }
  let title = "", tracks = [], empty = "", actions = [];
  switch (view.kind) {
    case "favorites": title = "Favorites"; tracks = lib.favorites; empty = "No favorites yet. Use the heart on any song to keep it here."; break;
    case "recent": title = "Recently played"; tracks = lib.recent; empty = "Nothing played yet."; break;
    case "queue": title = "Queue"; tracks = queue; empty = "The queue is empty. Play a song, or add songs from their ⋯ menu."; break;
    case "playlist": {
      const p = currentPlaylist(); title = p.name; tracks = p.tracks; empty = "This playlist is empty. Add songs from their ⋯ menu.";
      actions = [h("button", { class: "btn", onclick: () => renamePlaylist(p) }, "Rename"), h("button", { class: "btn danger", onclick: () => deletePlaylist(p) }, "Delete")];
      break;
    }
  }
  if (view.kind === "queue" && queue.length > 0) actions = [h("button", { class: "btn", onclick: () => { queue = now ? [now] : []; pos = now ? 0 : -1; render(); } }, "Clear")];
  else if (tracks.length > 0) actions.unshift(playButton(tracks));
  head.replaceChildren(h("h1", null, title), h("span", { class: "count" }, tracks.length > 0 ? songCount(tracks.length) : ""), ...actions);
  if (tracks.length === 0) list.replaceChildren(emptyNote(empty));
  else list.replaceChildren(...tracks.map((t, i) => trackRow(t, tracks, i)));
}

const clock = (seconds) => { seconds = Math.max(0, Math.floor(seconds || 0)); const m = Math.floor(seconds / 60), s = seconds % 60; return (m >= 60 ? Math.floor(m / 60) + ":" + String(m % 60).padStart(2, "0") : m) + ":" + String(s).padStart(2, "0"); };
let seeking = false;
function renderBar() {
  $("now-title").textContent = now ? now.title : "Nothing playing";
  $("now-sub").textContent = now ? [now.artist, now.album].filter(Boolean).join(" • ") : "Search for a song to start";
  const art = $("now-art"); art.hidden = !(now && now.thumb); if (now && now.thumb && art.src !== now.thumb) art.src = now.thumb;
  setIcon($("play"), now && !state.paused && !finished ? "pause" : "play"); $("play").classList.toggle("busy", loading);
  setIcon($("favorite"), now && isFavorite(now) ? "heart" : "heartLine"); $("favorite").classList.toggle("on", !!now && isFavorite(now));
  setIcon($("repeat"), lib.repeat === "one" ? "repeatOne" : "repeat"); $("repeat").classList.toggle("on", lib.repeat !== "off");
  $("repeat").title = lib.repeat === "one" ? "Repeat: this song" : lib.repeat === "all" ? "Repeat: the queue" : "Repeat: off";
  $("visual-title").textContent = $("now-title").textContent; $("visual-sub").textContent = now ? now.artist : "";
  const cover = $("visual-art"); cover.hidden = art.hidden; if (!art.hidden && cover.src !== now.thumb) cover.src = now.thumb;
  $("shuffle").classList.toggle("on", lib.shuffle); $("autoplay").classList.toggle("on", lib.autoplay);
  renderTime();
}
function renderTime() {
  quietVisuals();
  const seek = $("seek"); seek.disabled = $("skip-back").disabled = $("skip-forward").disabled = !now || finished || !(state.duration > 0);
  if (!seeking) { seek.value = state.duration > 0 ? Math.round(state.time / state.duration * 1000) : 0; $("time").textContent = clock(state.time); }
  $("length").textContent = state.duration > 0 ? clock(state.duration) : now ? now.duration || "0:00" : "0:00";
}

// ---- Visuals --------------------------------------------------------------------------------------------
// Radio's visualizer, shared. The desktop app sends what the speakers play ("frame" messages) while these are
// on screen. A web page can't hear YouTube's embedded player, so in the web app they move on their own, and
// rest while the music is paused.
let visualizer = null, visualsOn = false, visualsQuiet = null, idleTimer = 0;
async function showVisuals(on) {
  visualsOn = on;
  $("visual-view").hidden = !on; $("rail").inert = document.querySelector(".main").inert = on;
  $("visuals").classList.toggle("on", on); $("visuals").setAttribute("aria-pressed", on);
  send({ type: "visuals", on });
  if (!on) { if (visualizer) visualizer.stop(); setFullScreen(false); return; }
  wakeVisuals();
  if (!visualizer) {
    try { const { Visualizer } = await import("../js/visualizer.js"); if (!visualizer) visualizer = new Visualizer($("visual-canvas"), null); }
    catch (e) { if (visualsOn) { showVisuals(false); toast("The visuals couldn't be loaded."); } return; }
    if (!visualsOn) return;
    if (web) toast("In the browser, the visuals move on their own rather than to the beat");
  }
  setVisualStyle(lib.visuals);
}
function setVisualStyle(style) {
  if (lib.visuals !== style) { lib.visuals = style; save(); }
  for (const chip of $("visual-styles").children) { chip.classList.toggle("on", chip.dataset.style === style); chip.setAttribute("aria-pressed", chip.dataset.style === style); }
  visualsQuiet = null; quietVisuals();
  if (visualizer && visualsOn) visualizer.start(style, false);
}
function quietVisuals() {
  if (!web || !visualizer) return;
  const quiet = !now || finished || loading || state.paused;
  if (quiet === visualsQuiet) return;
  visualsQuiet = quiet;
  if (quiet) visualizer.feed(new Uint8Array(1024), new Float32Array(1024)); else visualizer.fed = false;
}
function wakeVisuals() { $("visual-view").classList.remove("idle"); clearTimeout(idleTimer); idleTimer = setTimeout(() => $("visual-view").classList.add("idle"), 3000); }
// In the desktop app the window itself fills the screen and the page only hides its player bar.
let fullScreen = false;
function setFullScreen(on) {
  if (on === fullScreen) return;
  if (host) { showFullScreen(on); send({ type: "fullscreen", on }); }
  else if (on) $("visual-view").requestFullscreen().catch(() => {});
  else if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
}
function showFullScreen(on) { fullScreen = on; $("bar").hidden = !!host && on; $("visual-full").textContent = on ? "Exit full screen" : "Full screen"; }

// ---- Menus and dialogs ----------------------------------------------------------------------------------
function closeMenu() { $("menu").hidden = true; }
function trackMenu(anchor, track, index) {
  const menu = $("menu"), item = (label, action) => h("button", { onclick: () => { closeMenu(); action(); } }, label);
  const items = [
    item("Play next", () => { if (!now) { playFrom([track], 0); return; } queue.splice(pos + 1, 0, track); toast("Playing next"); if (view.kind === "queue") render(); }),
    item("Add to queue", () => { if (!now) { playFrom([track], 0); return; } queue.push(track); toast("Added to the queue"); if (view.kind === "queue") render(); }),
    item("Start radio", () => { playFrom([track], 0); radioThenPlay = false; send({ type: "radio", id: track.id, n: ++radioRequest }); }),
  ];
  if (view.kind === "queue" && index !== pos) items.push(item("Remove from queue", () => { queue.splice(index, 1); if (index < pos) pos--; render(); }));
  if (view.kind === "playlist") items.push(item("Remove from this playlist", () => { const p = currentPlaylist(); if (p) { p.tracks.splice(index, 1); save(); render(); } }));
  if (view.kind === "recent") items.push(item("Remove from recently played", () => { lib.recent = lib.recent.filter((t) => t.id !== track.id); save(); render(); }));
  items.push(h("div", { class: "label" }, "ADD TO PLAYLIST"));
  for (const p of lib.playlists) items.push(item(p.name, () => addToPlaylist(p, track)));
  items.push(item("＋ New playlist…", () => newPlaylist(track)));
  menu.replaceChildren(...items); menu.hidden = false;
  const r = anchor.getBoundingClientRect();
  menu.style.left = Math.max(8, Math.min(r.right - menu.offsetWidth, innerWidth - menu.offsetWidth - 8)) + "px";
  menu.style.top = (r.bottom + menu.offsetHeight + 8 > innerHeight ? Math.max(8, r.top - menu.offsetHeight) : r.bottom) + "px";
}
function addToPlaylist(playlist, track) {
  if (playlist.tracks.some((t) => t.id === track.id)) { toast("Already in “" + playlist.name + "”"); return; }
  playlist.tracks.push(track); save(); toast("Added to “" + playlist.name + "”"); if (view.kind === "playlist") render();
}
function dialog(title, body, confirmLabel, onConfirm, danger) {
  const close = () => { $("veil").hidden = true; };
  const confirm = () => { if (onConfirm() !== false) close(); };
  $("dialog").replaceChildren(h("h2", null, title), body,
    h("div", { class: "actions" }, h("button", { class: "btn", onclick: close }, "Cancel"), h("button", { class: "btn " + (danger ? "danger" : "primary"), onclick: confirm }, confirmLabel)));
  $("veil").hidden = false; $("veil").onclick = (e) => { if (e.target === $("veil")) close(); };
  $("dialog").onkeydown = (e) => { if (e.key === "Enter") confirm(); else if (e.key === "Escape") close(); e.stopPropagation(); };
  const input = $("dialog").querySelector("input"); if (input) { input.focus(); input.select(); } else $("dialog").querySelector(".actions button:last-child").focus();
}
function newPlaylist(track) {
  const input = h("input", { type: "text", maxlength: "80", placeholder: "Playlist name" });
  dialog("New playlist", input, "Create", () => {
    const name = input.value.trim(); if (!name) return false;
    const playlist = { id: "p" + Date.now(), name, tracks: track ? [track] : [] };
    lib.playlists.push(playlist); save();
    if (track) { toast("Added to “" + name + "”"); render(); } else show("playlist", playlist.id);
  });
}
function renamePlaylist(playlist) {
  const input = h("input", { type: "text", maxlength: "80", value: playlist.name });
  dialog("Rename playlist", input, "Rename", () => { const name = input.value.trim(); if (!name) return false; playlist.name = name; save(); render(); });
}
function deletePlaylist(playlist) {
  dialog("Delete playlist", h("p", null, "Delete “" + playlist.name + "” and its list of " + playlist.tracks.length + " songs? This can't be undone."), "Delete", () => {
    lib.playlists = lib.playlists.filter((p) => p !== playlist); save(); show("home");
  }, true);
}
let toastTimer = 0;
function toast(text) { const t = $("toast"); t.textContent = text; t.hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, 2600); }

// ---- Wiring ---------------------------------------------------------------------------------------------
function applyTheme(query) {
  const params = new URLSearchParams(query);
  for (const name of ["bg", "surface", "accent", "text", "muted"]) { const v = params.get(name); if (v && /^[0-9a-f]{6}$/i.test(v)) document.documentElement.style.setProperty("--" + name, "#" + v); }
}
applyTheme(location.search);
setIcon($("prev"), "prev"); setIcon($("next"), "next"); setIcon($("shuffle"), "shuffle"); setIcon($("autoplay"), "radio");

$("search-form").addEventListener("submit", (e) => {
  e.preventDefault();
  const q = $("search").value.trim(); if (!q) return;
  lastQuery = q; searching = true; searchError = ""; searchTab = "songs"; send({ type: "search", q, n: ++searchRequest }); show("search");
});
$("play").addEventListener("click", togglePlay);
setIcon($("visuals"), "visuals");
$("visual-styles").append(...VISUAL_STYLES.map(([id, name]) => h("button", { class: "chip", "data-style": id, onclick: () => setVisualStyle(id) }, name)));
$("visuals").addEventListener("click", () => showVisuals(!visualsOn));
$("visual-close").addEventListener("click", () => showVisuals(false));
$("visual-full").addEventListener("click", () => setFullScreen(!fullScreen)); $("visual-full").hidden = !host && !document.fullscreenEnabled;
$("visual-canvas").addEventListener("dblclick", () => setFullScreen(!fullScreen));
document.addEventListener("fullscreenchange", () => { if (!host) showFullScreen(!!document.fullscreenElement); });
for (const name of ["pointermove", "pointerdown", "keydown"]) $("visual-view").addEventListener(name, wakeVisuals);
$("next").addEventListener("click", () => next(false));
$("prev").addEventListener("click", previous);
$("favorite").addEventListener("click", () => { if (now) toggleFavorite(now); });
$("shuffle").addEventListener("click", () => { lib.shuffle = !lib.shuffle; if (lib.shuffle && pos >= 0) { shuffle(queue, pos + 1); if (view.kind === "queue") render(); } save(); renderBar(); });
$("repeat").addEventListener("click", () => { lib.repeat = { off: "all", all: "one", one: "off" }[lib.repeat]; save(); renderBar(); });
$("autoplay").addEventListener("click", () => { lib.autoplay = !lib.autoplay; save(); renderBar(); toast(lib.autoplay ? "Similar songs will keep playing when the queue ends" : "Playback stops when the queue ends"); });
$("volume").addEventListener("input", () => { lib.volume = Number($("volume").value); send({ type: "volume", v: lib.volume }); save(); });
$("seek").addEventListener("input", () => { seeking = true; $("time").textContent = clock($("seek").value / 1000 * state.duration); });
$("seek").addEventListener("change", () => { seeking = false; skipped = null; if (state.duration > 0) { state.time = $("seek").value / 1000 * state.duration; send({ type: "seek", t: state.time }); } });
// The player reports its new time a moment later, so quick presses add up from where the last one aimed.
let skipped = null;
function skip(by) {
  if (!now || finished || !(state.duration > 0)) return;
  const from = skipped && skipped.song === now && Date.now() - skipped.at < 1000 ? skipped.t : state.time;
  const t = Math.max(0, Math.min(state.duration - 1, from + by));
  skipped = { song: now, t, at: Date.now() }; state.time = t; send({ type: "seek", t }); renderTime();
}
$("skip-back").addEventListener("click", () => skip(-10));
$("skip-forward").addEventListener("click", () => skip(10));
document.addEventListener("click", (e) => { if (!$("menu").hidden && !$("menu").contains(e.target)) closeMenu(); }, true);
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") { if (!$("menu").hidden) closeMenu(); else if (fullScreen) setFullScreen(false); else if (visualsOn) showVisuals(false); }
  if (e.target instanceof HTMLInputElement && e.target.type === "text") return;
  if (e.key.toLowerCase() === "v" && !e.ctrlKey && !e.altKey && !e.metaKey && !e.repeat) { e.preventDefault(); showVisuals(!visualsOn); }
  if (e.key === " ") { e.preventDefault(); togglePlay(); }
  else if (e.key === "/" && !visualsOn) { e.preventDefault(); $("search").focus(); }
});

function receive(m) {
  if (!m || typeof m !== "object") return;
  switch (m.type) {
    case "init": loadLibrary(m.library); $("volume").value = lib.volume; view = { kind: "home" }; askHome(); render(); renderBar(); break;
    case "theme": applyTheme(m.query); break;
    case "interrupt": interrupt(); break;
    case "frame": if (visualizer && visualsOn) visualizer.feed(m.f, m.w); break;
    case "exit-fullscreen": if (fullScreen) showFullScreen(false); break;
    case "results":
      if (m.n !== searchRequest) break;
      searching = false; searchError = m.error || ""; results = cleanList(m.items); resultPlaylists = cleanCards(m.playlists); resultAlbums = cleanCards(m.albums);
      if (view.kind === "search") render();
      break;
    case "home":
      if (m.n !== homeRequest) break;
      if (Array.isArray(m.sections)) {
        const sections = m.sections.filter((x) => x && typeof x.title === "string").map((x) => ({ title: x.title.slice(0, 80), songs: cleanList(x.songs), collections: cleanCards(x.collections) })).filter((x) => x.songs.length > 0 || x.collections.length > 0);
        if (sections.length > 0) home = sections; else homeError = "There are no recommendations right now.";
      } else { homeError = m.error || "Recommendations aren't available right now."; homeAsked = 0; }
      if (view.kind === "home") render();
      break;
    case "collection":
      if (m.n !== collectionRequest || !collection || collection.id !== m.id) break;
      collection.loading = false;
      if (m.error || !Array.isArray(m.tracks)) collection.error = m.error || "This list couldn't be opened.";
      else { collection.tracks = cleanList(m.tracks); if (m.title) collection.title = String(m.title); if (m.subtitle) collection.subtitle = String(m.subtitle); if (typeof m.thumb === "string" && m.thumb.startsWith("https://")) collection.thumb = m.thumb; }
      if (view.kind === "collection") render();
      break;
    case "radio":
      if (m.n !== radioRequest || !now || m.id !== now.id) break;
      addRadio(m.items, radioThenPlay); radioThenPlay = false;
      break;
    case "state":
      if (!now || m.id !== now.id || finished) break;
      if (m.time > 0 && loading) { loading = false; clearTimeout(watchdog); }
      state = { time: m.time, duration: m.duration, paused: m.paused && !loading };
      setIcon($("play"), state.paused ? "play" : "pause"); $("play").classList.toggle("busy", loading); renderTime();
      break;
    case "ended": if (now && m.id === now.id && !finished) { loading = false; clearTimeout(watchdog); next(true); } break;
    case "unplayable": if (now && m.id === now.id && !finished) { loading = false; clearTimeout(watchdog); toast("“" + now.title + "” can't be played here."); next(true, true); } break;
  }
}

// ---- The web app's host ---------------------------------------------------------------------------------
// What MusicHost.cs does for the desktop app, done in the page: songs come from the server's /api/music, they
// play in YouTube's embedded player, and the library is kept in this browser. Only the sound is wanted, so the
// player is out of sight; it appears only if the browser won't start a song until the player itself is tapped.
function createWebHost() {
  const STORE = "stream-music-library", box = $("embed-box");
  let player = null, ready = false, want = "", pending = "", volume = 80, held = false, begun = false; // held: asked to pause; begun: the wanted song has played (a pause can come while it loads)
  document.body.classList.add("web");
  new ResizeObserver(() => document.documentElement.style.setProperty("--bar-h", $("bar").offsetHeight + "px")).observe($("bar"));
  window.onYouTubeIframeAPIReady = () => {
    player = new YT.Player("embed", {
      host: "https://www.youtube-nocookie.com", width: "100%", height: "100%",
      playerVars: { playsinline: 1, rel: 0, origin: location.origin },
      events: {
        onReady: () => { ready = true; player.setVolume(volume); if (pending) { if (held) player.cueVideoById(pending); else player.loadVideoById(pending); pending = ""; } },
        onStateChange: (e) => { if (e.data === 1) { if (held && !begun) { begun = true; player.pauseVideo(); return; } begun = true; held = false; box.classList.remove("tap"); } if (e.data === 0 && want) receive({ type: "ended", id: want }); else report(); },
        onError: () => { if (want) receive({ type: "unplayable", id: want }); },
      },
    });
  };
  document.head.append(Object.assign(document.createElement("script"), { src: "https://www.youtube.com/iframe_api" }));
  const playerState = () => { try { return ready ? player.getPlayerState() : -1; } catch (e) { return -1; } };
  function report() {
    const st = playerState();
    if (!want || !(st === 1 || st === 2 || st === 3)) return;
    try {
      if (player.getVideoData().video_id !== want) return;
      receive({ type: "state", id: want, time: player.getCurrentTime() || 0, duration: player.getDuration() || 0, paused: st === 2 || (st === 3 && held) });
    } catch (e) {}
  }
  setInterval(report, 500);
  const ask = async (path, reply) => {
    try { const r = await fetch("../api/music/" + path); if (!r.ok) throw new Error(); receive({ ...(await r.json()), ...reply }); }
    catch (e) { receive({ ...reply, items: [], error: "That isn't available right now. Check the connection and try again." }); }
  };
  const call = (action) => { if (ready) try { action(); } catch (e) {} };
  // Another part of STREAM starts playing, or its theme changes (the page is shown in a frame of the web app).
  window.addEventListener("message", (e) => { if (e.origin === location.origin && e.source === parent && e.data && e.data.type === "stream-pause") interrupt(); });
  try {
    const top = parent.document.documentElement;
    const copy = () => { const style = parent.getComputedStyle(top); for (const name of ["bg", "surface", "accent", "text", "muted"]) { const v = style.getPropertyValue("--" + name).trim(); if (v) document.documentElement.style.setProperty("--" + name, v); } };
    if (parent !== window) { copy(); new MutationObserver(copy).observe(top, { attributes: true, attributeFilter: ["style"] }); }
  } catch (e) {}
  return {
    waitingForTap: () => { const st = playerState(); return st === -1 || st === 5; },
    askForTap: () => box.classList.add("tap"),
    handle(m) {
      switch (m.type) {
        case "ready": { let library = null; try { library = JSON.parse(localStorage.getItem(STORE)); } catch (e) {} receive({ type: "init", library }); break; }
        case "save": try { localStorage.setItem(STORE, JSON.stringify(m.library)); } catch (e) {} break;
        case "search": ask("search?q=" + encodeURIComponent(m.q), { type: "results", n: m.n }); break;
        case "radio": ask("radio?id=" + encodeURIComponent(m.id), { type: "radio", n: m.n, id: m.id }); break;
        case "home": ask("home", { type: "home", n: m.n }); break;
        case "collection": ask("collection?id=" + encodeURIComponent(m.id), { type: "collection", n: m.n, id: m.id }); break;
        case "play": want = m.id; held = begun = false; box.classList.remove("tap"); if (ready) call(() => player.loadVideoById(m.id)); else pending = m.id; break;
        case "pause": held = true; call(() => player.pauseVideo()); break;
        case "resume": held = false; call(() => player.playVideo()); break;
        case "seek": call(() => player.seekTo(m.t, true)); break;
        case "volume": volume = m.v; call(() => player.setVolume(m.v)); break;
        case "stop": want = ""; box.classList.remove("tap"); call(() => player.stopVideo()); break;
      }
    },
  };
}

if (host) host.addEventListener("message", (e) => receive(e.data)); else web = createWebHost();
render(); renderBar();
send({ type: "ready" });
