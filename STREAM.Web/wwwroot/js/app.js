// STREAM for the web — the dashboard (MainForm in the desktop app): sections, library filters, shelves,
// favorites, playback, resume, Radio, News, YouTube and Games.
import * as catalog from "./catalog.js";
import { CardGrid, DEFAULT_EMPTY, Picker } from "./grid.js";
import { Player, isLiveItem } from "./player.js";
import { PipPanel, moveVideo } from "./pip.js";
import { STYLES, STYLE_NAMES, Visualizer } from "./visualizer.js";
import { Details } from "./details.js";
import { GAMES, GameRunner, best, drawPreview, loadGames, submit } from "./games.js";
import { createPads, leadPressed } from "../games/shared/pads.js";
import { openSettings, openThemes } from "./dialogs.js";
import * as dirs from "./directories.js";
import * as theme from "./theme.js";
import { canImportDesktop, fetchJson, fetchText, hasServer, imageUrl } from "./net.js";
import { load, loadSettings, save, saveSettings } from "./store.js";
import { importDesktop, importOnFirstRun } from "./desktop-import.js";
import { loadLanguages } from "./languages.js";
import { normalize as normalizeTitle, isTelevision } from "./people.js";

const $ = (id) => document.getElementById(id);
const NAV = [["Live TV", "◉"], ["Movies", "▶"], ["Series", "▤"], ["Radio", "♫"], ["Music", "♪"], ["Kids", "☺"], ["Favorites", "★"], ["YouTube", "▷"], ["Games", "◆"], ["Settings", "⚙"]];
const SHELF_ALL = "All", SHELF_RECENT = "Recently watched", SHELF_FAVORITES = "Favorites";
const FAV_ALL = "All", FAV_MOVIES = "Movies", FAV_SHOWS = "Shows", FAV_LIVE = "Live & Radio";
const PHONE_MORE = ["Kids", "YouTube", "Games", "Settings"]; // behind "More" on phones
const RADIO_DEFAULT_COUNTRY = "The United States Of America"; // Radio Browser's name for the US
// Live TV language filter: languages come from the iptv-org database (see languages.js).
const ALL_LANGUAGES = "All languages", UNKNOWN_LANGUAGE = "Unknown language";

// ---- State ----------------------------------------------------------------------------------------------
let settings = loadSettings();
const history = new catalog.WatchHistory(() => load("watch-history", {}), (entries) => save("watch-history", entries));
let channels = [];
let view = "Live TV", shelf = SHELF_ALL, favoriteKind = FAV_ALL;
let newsChannels = dirs.featuredNews(), newsLoaded = false, newsLoading = false, inNews = false, newsDefault = false;
const newsFolder = catalog.newItem({ name: "News", kind: "Folder", group: "Free live news channels" });
let radioPopular = [], radioFavorites = dirs.loadRadioFavorites(), radioResults = [], radioResultsQuery = "";
let radioLoaded = false, radioLoading = false, radioCountryDefault = false, radioRequest = null;
let current = null, endedRecorded = false, nextHistorySave = 0, loadVersion = 0, server = false;
let cursorTimer = 0; // hides the pointer over full-screen video (see the stage's pointermove)
const lifetime = new AbortController();
let languageIndex = null;
// Details pages opened from one another (a film, then an actor, then another of their films) stack up, so Back
// returns along the same path. A page is { card } for a movie or series, or { person } for an actor.
const detailsHistory = [];
let currentDetails = null;

// ---- Components -----------------------------------------------------------------------------------------
theme.apply(theme.find(settings.themeName, settings.customThemes));
const grid = new CardGrid($("grid"), {
  onPlay: selectCard, onLeftEdge: focusMenu, onTopEdge: focusLists,
  // A long press gives no other sign it worked, so say what changed.
  onFavorite: (item, byTouch) => { toggleFavorite(item); if (byTouch && item.kind !== "Folder") toast(item.favorite ? `★  Added ${item.name} to Favorites` : `Removed ${item.name} from Favorites`); },
});
const categories = new Picker($("categories"), { onChange: () => applyFilters() });
const languages = new Picker($("languages"), { onChange: () => { settings.liveLanguage = languages.selected === ALL_LANGUAGES ? "" : languages.selected; persist(); applyFilters(); } });
languages.setChoices([], ALL_LANGUAGES);
function createPlayer(video) {
  const p = new Player(video, { audio: $("radio-audio"), onChange: (event) => {
    if (p === player) { updatePlaybackUI(); if (event === "ended") playbackEnded(); return; }
    const pip = pips.find((x) => x.player === p); if (!pip) return;
    pip.show(); if (event === "ended") pipEnded(pip);
  } });
  return p;
}
const pips = []; // popped out, the newest last (see "Picture in picture")
let player = createPlayer($("video")); // with #video, changes hands when something is popped out
const visuals = new Visualizer($("visuals"), $("radio-audio"));
const details = new Details($("details"), {
  history, settings: () => settings,
  onBack: detailsBack, onPlay: (item) => startPlayback(item, 0), onResume: startPlayback, onFavorite: toggleFavorite,
  onPerson: (person) => openDetails({ person }), onOpen: (card) => openDetails({ card }), onTrailer: playTrailer, findInLibrary,
});
const games = new GameRunner($("game-canvas"));
games.onBack = () => showGamesMenu(); // Ⓑ on a controller
let pageGame = null; // a game shown in #game-frame (one with a page of its own) while it is open
const search = $("search");
const isFavorite = (c) => settings.favorites.has(c.url) || (c.kind === "Series" && settings.favorites.has(seriesFavoriteKey(c)));
const seriesFavoriteKey = (c) => "series:" + catalog.seriesKey(c);
for (const c of newsChannels) c.favorite = isFavorite(c);

function setStatus(text) { $("status").textContent = text; $("status").title = text; }
function toast(text) { const t = $("toast"); (document.fullscreenElement ?? document.body).append(t); t.textContent = text; t.hidden = false; clearTimeout(toast.timer); toast.timer = setTimeout(() => { t.hidden = true; }, 4500); }
function persist() { if (!saveSettings(settings)) setStatus("Unable to save preferences"); }

// ---- Navigation -----------------------------------------------------------------------------------------
const navButtons = new Map();
for (const [name, icon] of NAV) {
  const b = document.createElement("button");
  b.className = "nav-button" + (PHONE_MORE.includes(name) ? " secondary" : ""); b.title = name; b.setAttribute("aria-label", name);
  b.innerHTML = `<span class="icon"></span><span class="label"></span>`;
  b.querySelector(".icon").textContent = icon; b.querySelector(".label").textContent = name;
  b.addEventListener("click", () => name === "Settings" ? showSettings() : switchView(name));
  navButtons.set(name, b); $("nav").append(b);
}

// Phones: the tab bar holds six sections plus More, which opens a sheet with the rest (and Themes).
const moreButton = document.createElement("button");
moreButton.className = "nav-button more"; moreButton.title = "More"; moreButton.setAttribute("aria-label", "More");
moreButton.innerHTML = `<span class="icon">⋯</span><span class="label">More</span>`;
$("nav").append(moreButton);
const moreMenu = document.createElement("div"); moreMenu.id = "more-menu"; moreMenu.hidden = true; document.body.append(moreMenu);
for (const name of [...PHONE_MORE, "Themes"]) {
  const item = document.createElement("button"); item.className = "btn";
  item.textContent = (name === "Themes" ? "◐" : NAV.find(([n]) => n === name)[1]) + "   " + name;
  item.addEventListener("click", () => { moreMenu.hidden = true; if (name === "Themes") openThemes(settings, persist); else navButtons.get(name).click(); });
  moreMenu.append(item);
}
moreButton.addEventListener("click", (e) => { e.stopPropagation(); moreMenu.hidden = !moreMenu.hidden; });
document.addEventListener("pointerdown", (e) => { if (!moreMenu.hidden && !moreMenu.contains(e.target) && !moreButton.contains(e.target)) moreMenu.hidden = true; });

function switchView(name) {
  // Clicking the section being watched or read about is a way back to its list: the place in it is kept.
  const goingBack = name === view && shelf === SHELF_ALL && !inNews && !search.value && categories.selected === "All categories" && (!$("playback").hidden || details.visible);
  closeDetails();
  // A built-in game ends. A game page stays until Games is opened again, told to save and pause meanwhile (as the desktop app does).
  if (games.game && !pageGame) showGamesMenu();
  else if (pageGame && name !== "Games") $("game-frame").contentWindow?.postMessage({ type: "away" }, location.origin);
  else if (pageGame) showGamesMenu();
  view = name; shelf = SHELF_ALL; inNews = false;
  $("heading").textContent = name;
  for (const [n, b] of navButtons) b.classList.toggle("active", n === name);
  moreButton.classList.toggle("active", PHONE_MORE.includes(name));
  $("library-view").hidden = name === "YouTube" || name === "Games" || name === "Music";
  $("youtube-view").hidden = name !== "YouTube";
  $("music-view").hidden = name !== "Music";
  // The Music page is loaded the first time it is opened, and then stays (it keeps playing in other sections).
  if (name === "Music" && !$("music-frame").getAttribute("src")) $("music-frame").src = "music/index.html";
  $("games-view").hidden = name !== "Games";
  if (name === "Games") renderGamesMenu();
  if (name === "YouTube") renderYouTubeRecent();
  if (name === "Radio") { radioCountryDefault = true; loadRadio(); }
  if (search.value) search.value = "";
  categories.selectChoice("All categories");
  updateShelfHeader();
  showLibrary(); applyFilters(goingBack);
}

const toggleDefs = {
  shelves: [[SHELF_ALL, "All"], [SHELF_RECENT, "⟲  Recently watched"], [SHELF_FAVORITES, "★  Favorites"]],
  favorites: [[FAV_ALL, "All"], [FAV_MOVIES, "▶  Movies"], [FAV_SHOWS, "▤  Shows"], [FAV_LIVE, "◉  Live & Radio"]],
};
const shelvesVisible = () => view === "Movies" || view === "Series";
const movieSortShown = () => view === "Movies" && shelf !== SHELF_RECENT;
function updateShelfHeader() {
  const box = $("toggles"); box.replaceChildren();
  const add = (label, active, onClick) => { const b = document.createElement("button"); b.className = "btn" + (active ? " active" : ""); b.textContent = label; b.addEventListener("click", onClick); box.append(b); };
  if (shelvesVisible()) for (const [name, label] of toggleDefs.shelves) add(label, name === shelf, () => { shelf = name; updateShelfHeader(); applyFilters(); grid.el.focus(); });
  if (view === "Favorites") for (const [name, label] of toggleDefs.favorites) add(label, name === favoriteKind, () => { favoriteKind = name; updateShelfHeader(); applyFilters(); grid.el.focus(); });
  // Movies: newest uploads first, or A to Z (remembered). Recently watched goes by last watched instead.
  if (movieSortShown()) add(settings.movieSort === "az" ? "⇅  A – Z" : "⇅  Newest first", false, () => { settings.movieSort = settings.movieSort === "az" ? "newest" : "az"; persist(); updateShelfHeader(); applyFilters(); grid.el.focus(); });
  if (view === "Live TV" && inNews) add("‹  Live TV", false, exitNews);
  $("languages").hidden = !(view === "Live TV" && !inNews && languageIndex);

  if (view === "Live TV" && inNews) grid.emptyMessage = newsLoading ? "Loading news channels…" : "No news channels match. Try another name or country.";
  else if (view === "Radio") grid.emptyMessage = radioLoading ? "Loading radio stations…" : search.value.trim() ? "No stations found. Try a station name, a genre such as jazz, or a city." : "Radio stations are unavailable right now. Check your connection and open Radio again.";
  else if (view === "Favorites") {
    const kind = { [FAV_MOVIES]: "movies", [FAV_SHOWS]: "shows", [FAV_LIVE]: "channels or stations" }[favoriteKind] ?? "items";
    grid.emptyMessage = `No favorite ${kind} yet. Right-click a card, press Ⓧ on a controller (C-left on an N64 one), or use Add to Favorites on its details page.`;
  } else {
    const noun = view === "Movies" ? "movies" : "shows";
    grid.emptyMessage = !shelvesVisible() || shelf === SHELF_ALL ? (channels.length ? DEFAULT_EMPTY : loadVersion ? "Loading your playlist…" : DEFAULT_EMPTY)
      : shelf === SHELF_RECENT ? `No recently watched ${noun} yet. Anything you start watching appears here, even after closing the browser.`
        : `No favorite ${noun} yet. Right-click a card, press Ⓧ on a controller (C-left on an N64 one), or use Add to Favorites on its details page.`;
  }
}

// ---- Library filtering ----------------------------------------------------------------------------------
function applyFilters(keepScroll = false) {
  grid.posterMode = view === "Movies" || view === "Series" || (view === "Favorites" && (favoriteKind === FAV_MOVIES || favoriteKind === FAV_SHOWS));
  grid.server = server; grid.alphabetical = false;
  if (view === "Radio") return applyRadioFilters(keepScroll);
  if (view === "Live TV" && inNews) return applyNewsFilters(keepScroll);
  if (view === "YouTube" || view === "Games" || view === "Music") return;
  const seen = new Set();
  const source = view === "Favorites" ? [...channels, ...radioFavorites, ...newsChannels].filter((c) => !seen.has(c.url) && seen.add(c.url)) : [...channels, ...radioFavorites];
  let items = source.filter((c) => catalog.inView(c, view));
  if (view === "Live TV" && languageIndex) items = filterByLanguage(items);
  if (view === "Favorites" && favoriteKind !== FAV_ALL)
    items = items.filter((c) => favoriteKind === FAV_MOVIES ? c.kind === "Movies" : favoriteKind === FAV_SHOWS ? c.kind === "Series" : c.kind === "Live TV" || c.kind === "Radio");
  categories.setCategories(items.map((c) => c.group));
  const category = categories.selected, text = search.value.trim();
  const filtered = items.filter((c) => category === "All categories" || c.group.toLowerCase() === category.toLowerCase());
  const cards = catalog.cards(filtered, text);
  const watched = new Map();
  for (const card of cards) { const at = annotateProgress(card); if (at) watched.set(card, at); }
  const last = (c) => watched.get(c) ?? 0;
  // Live TV, Series and Kids list A to Z (with the letter rail beside the list); Movies list the last uploaded first
  // unless A to Z is chosen; Recently watched stays newest first.
  const byNewest = movieSortShown() && settings.movieSort !== "az";
  const alphabetical = (view === "Live TV" || view === "Movies" || view === "Series" || view === "Kids") && !(shelvesVisible() && shelf === SHELF_RECENT) && !byNewest;
  let shown = !shelvesVisible() || shelf === SHELF_ALL ? (alphabetical || byNewest ? cards : stableSort(cards, (a, b) => (b.episodes ? last(b) : 0) - (a.episodes ? last(a) : 0)))
    : shelf === SHELF_RECENT ? cards.filter((c) => watched.has(c)).sort((a, b) => last(b) - last(a))
      : cards.filter((c) => c.favorite || c.episodes?.some((e) => e.favorite));
  if (byNewest) shown = catalog.newest(shown);
  if (view === "Live TV") {
    // The News folder leads Live TV; a search also finds news channels by name. It stays pinned whatever language
    // is chosen (the language filter is remembered, and News has its own countries inside).
    if (text) { const urls = new Set(cards.map((c) => c.url)); shown = shown.concat(newsChannels.filter((c) => !urls.has(c.url) && c.name.toLowerCase().includes(text.toLowerCase()))); }
    shown = catalog.order(shown);
    if (category === "All categories" && (!text || "news".includes(text.toLowerCase()))) { newsFolder.group = `${newsChannels.length.toLocaleString()} free live news channels`; shown = [newsFolder, ...shown]; }
  } else if (alphabetical) shown = catalog.order(shown);
  grid.alphabetical = alphabetical;
  grid.setItems(shown, keepScroll);
}
// Lists the languages present in Live TV (A to Z, with a search box), then keeps the channels in the chosen one.
// The choice is remembered.
function filterByLanguage(items) {
  const present = new Map(); let unknown = false;
  for (const c of items) { if (!c.languages.length) unknown = true; else for (const l of c.languages) if (!present.has(l.toLowerCase())) present.set(l.toLowerCase(), l); }
  const list = [...present.values()].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" }));
  if (unknown) list.push(UNKNOWN_LANGUAGE);
  languages.setChoices(list, ALL_LANGUAGES);
  if (settings.liveLanguage && languages.selected === ALL_LANGUAGES) languages.selectChoice(settings.liveLanguage);
  const chosen = languages.selected;
  if (chosen === ALL_LANGUAGES) return items;
  if (chosen === UNKNOWN_LANGUAGE) return items.filter((c) => !c.languages.length);
  const wanted = chosen.toLowerCase();
  return items.filter((c) => c.languages.some((l) => l.toLowerCase() === wanted));
}
// The language tables load once at start (from this browser's copy when it is recent); Live TV then shows the
// language picker.
async function loadLanguageIndex() {
  try {
    const index = await loadLanguages(lifetime.signal);
    index.assign(channels); index.assign(newsChannels);
    languageIndex = index;
    updateShelfHeader();
    if (view === "Live TV" && !$("library-view").hidden) applyFilters(true);
  } catch { /* no language picker this time */ }
}
const stableSort = (list, cmp) => list.map((v, i) => [v, i]).sort((a, b) => cmp(a[0], b[0]) || a[1] - b[1]).map(([v]) => v);

/** Sets the card's resume label and progress bar; returns when it was last watched (or 0). */
function annotateProgress(card) {
  card.resumeSummary = ""; card.progress = 0;
  if (!catalog.tracksHistory(card)) return 0;
  const progress = history.get(card);
  if (!progress) return 0;
  const target = catalog.resumeTarget(card, progress);
  if (card.kind === "Movies") {
    if (target.item) {
      card.resumeSummary = progress.durationMs > 0 ? `Resume · ${catalog.formatTime(progress.durationMs - progress.positionMs)} left` : `Resume · ${catalog.formatTime(progress.positionMs)}`;
      card.progress = progress.durationMs > 0 ? progress.positionMs / progress.durationMs : 0;
    } else if (progress.completed) card.resumeSummary = "Watched";
  } else if (target.item) {
    card.resumeSummary = `Resume · S${target.item.seasonNumber ?? "?"} E${target.item.episodeNumber ?? "?"}`;
    if (target.position > 0 && progress.durationMs > 0) card.progress = target.position / progress.durationMs;
  } else if (progress.completed) card.resumeSummary = "Series completed";
  return progress.updated;
}

function selectCard(card) {
  // Recently watched is for picking up quickly: a click resumes immediately instead of opening details.
  if (shelvesVisible() && shelf === SHELF_RECENT) {
    const target = catalog.resumeTarget(card, history.get(card));
    if (target.item) { startPlayback(target.item, target.position); return; }
  }
  if (card.kind === "Folder") { enterNews(); return; }
  if (card.kind === "Movies" || card.episodes) { detailsHistory.length = 0; currentDetails = null; openDetails({ card }); return; }
  startPlayback(card, 0);
}
// Opens a movie, series or person page; push false is for going back to one.
function openDetails(page, push = true) {
  if (push && currentDetails) detailsHistory.push(currentDetails);
  currentDetails = page;
  const nested = detailsHistory.length > 0;
  details.server = server;
  if (page.person) details.showPerson(page.person);
  else if (page.card.kind === "Movies") details.showMovie(page.card, { nested });
  else details.showSeries(page.card, { nested });
  $("library-view").hidden = true;
  if (!layers.includes("details")) pushLayer("details");
  details.root.querySelector("button")?.focus();
}
function detailsBack() {
  if (detailsHistory.length) openDetails(detailsHistory.pop(), false);
  else closeDetails();
}
// Playlist titles matching an actor's role: films by title (and year when both have one), series by show name.
let libraryIndex = null;
function findInLibrary(credit) {
  const title = (name) => normalizeTitle(catalog.movieLookup(name).title);
  if (libraryIndex?.source !== channels) {
    const movies = new Map(), shows = new Map();
    for (const c of channels) if (c.kind === "Movies") { const k = title(c.name); const list = movies.get(k); if (list) list.push(c); else movies.set(k, [c]); }
    for (const card of catalog.cards(channels.filter((c) => c.kind === "Series"), "")) { const k = title(card.name); if (!shows.has(k)) shows.set(k, card); }
    libraryIndex = { source: channels, movies, shows };
  }
  const key = normalizeTitle(credit.title);
  if (!key) return null;
  if (isTelevision(credit)) return libraryIndex.shows.get(key) ?? null;
  const found = libraryIndex.movies.get(key);
  if (!found) return null;
  const year = (movie) => { const y = parseInt(catalog.movieLookup(movie.name).year, 10); return Number.isFinite(y) ? y : null; };
  // A remake shares the title: when both years are known they must agree.
  return found.find((m) => credit.year != null && year(m) != null && Math.abs(year(m) - credit.year) <= 1)
    ?? found.find((m) => credit.year == null || year(m) == null) ?? null;
}
function closeDetails() {
  detailsHistory.length = 0; currentDetails = null;
  if (!details.visible) return;
  closeLayer("details");
  details.hide();
  $("library-view").hidden = view === "YouTube" || view === "Games" || view === "Music";
  if (!$("library-view").hidden) grid.el.focus({ preventScroll: true });
}

// ---- News -----------------------------------------------------------------------------------------------
function enterNews() {
  inNews = true; newsDefault = true; $("heading").textContent = "News"; pushLayer("news");
  if (search.value) search.value = "";
  updateShelfHeader(); loadNews(); applyFilters(); grid.el.focus();
}
function exitNews() {
  inNews = false; $("heading").textContent = view; closeLayer("news");
  if (search.value) search.value = "";
  categories.selectChoice("All categories");
  updateShelfHeader(); applyFilters(); grid.el.focus();
}
async function loadNews() {
  if (newsLoaded || newsLoading) return;
  newsLoading = true; if (inNews) updateShelfHeader();
  try {
    const loaded = await dirs.loadNews(lifetime.signal);
    for (const c of loaded) c.favorite = isFavorite(c);
    newsChannels = loaded; newsLoaded = true;
  } catch { if (inNews) setStatus("Worldwide news list unavailable • featured channels shown"); }
  finally { newsLoading = false; if (view === "Live TV" || view === "Favorites") { updateShelfHeader(); applyFilters(true); } }
}
function applyNewsFilters(keepScroll) {
  const text = search.value.trim().toLowerCase();
  const pool = newsChannels.filter((c) => !text || c.name.toLowerCase().includes(text) || c.group.toLowerCase().includes(text));
  const groups = [...new Set(pool.map((c) => c.group))].sort((a, b) => (a === dirs.FEATURED ? 0 : 1) - (b === dirs.FEATURED ? 0 : 1) || a.localeCompare(b));
  categories.setChoices(groups, "All categories");
  if (newsDefault) { categories.selectChoice(dirs.FEATURED); newsDefault = false; }
  const country = categories.selected;
  grid.setItems(pool.filter((c) => country === "All categories" || c.group.toLowerCase() === country.toLowerCase()), keepScroll);
}

// ---- Radio ----------------------------------------------------------------------------------------------
async function loadRadio() {
  if (radioLoaded || radioLoading) return;
  radioLoading = true; updateShelfHeader(); setStatus("Loading radio stations…");
  try {
    const stations = await dirs.popularStations(lifetime.signal);
    markFavorites(stations); radioPopular = stations; radioLoaded = true;
    setStatus(`●  Radio: ${stations.length.toLocaleString()} popular stations`);
  } catch { setStatus("Radio directory unavailable • open Radio to retry"); }
  finally { radioLoading = false; if (view === "Radio") { updateShelfHeader(); applyFilters(); } }
}
async function searchRadio() {
  const text = search.value.trim();
  if (text && text.toLowerCase() === radioResultsQuery.toLowerCase()) return;
  radioRequest?.abort(); radioRequest = null;
  if (text.length < 2) { radioResultsQuery = ""; radioResults = []; return; }
  const request = radioRequest = new AbortController();
  setStatus("Searching all radio stations…");
  try {
    const found = await dirs.searchStations(text, request.signal);
    if (request.signal.aborted) return;
    markFavorites(found); radioResults = found; radioResultsQuery = text;
    setStatus(`●  Radio: ${found.length.toLocaleString()} stations for “${text}”`);
    if (view === "Radio") { updateShelfHeader(); applyFilters(); }
  } catch { if (!request.signal.aborted) setStatus("Radio search unavailable • showing matching popular stations"); }
}
const markFavorites = (stations) => { for (const s of stations) s.favorite = settings.favorites.has(s.url); };
function applyRadioFilters(keepScroll) {
  const text = search.value.trim(), lower = text.toLowerCase();
  let pool;
  if (text.length >= 2 && lower === radioResultsQuery.toLowerCase()) pool = radioResults;
  else {
    const seen = new Set();
    pool = [...radioFavorites, ...radioPopular].filter((s) => !seen.has(s.url) && seen.add(s.url));
    if (text) pool = pool.filter((s) => s.name.toLowerCase().includes(lower) || s.sourceGroup.toLowerCase().includes(lower) || s.group.toLowerCase().includes(lower));
  }
  categories.setCategories(pool.map((s) => s.group));
  if (radioCountryDefault && pool.length) {
    const us = pool.map((s) => s.group).find((g) => g.toLowerCase() === RADIO_DEFAULT_COUNTRY.toLowerCase() || g.toLowerCase() === "united states");
    if (us) categories.selectChoice(us);
    radioCountryDefault = false;
  }
  const country = categories.selected;
  grid.setItems(pool.filter((s) => country === "All categories" || s.group.toLowerCase() === country.toLowerCase()), keepScroll);
}

// ---- Favorites ------------------------------------------------------------------------------------------
// A favorited series is stored by show, so episodes added to the playlist later stay in Favorites.
function toggleFavorite(c) {
  if (!c || c.kind === "Folder" || c.kind === "YouTube") return;
  const isSeries = !!c.episodes;
  const targets = isSeries ? c.episodes : [c];
  const state = isSeries ? !(c.favorite || targets.every((t) => t.favorite)) : !targets.every((t) => t.favorite);
  if (isSeries) state ? settings.favorites.add(seriesFavoriteKey(c)) : settings.favorites.delete(seriesFavoriteKey(c));
  const urls = new Set(targets.map((t) => t.url));
  for (const url of urls) state ? settings.favorites.add(url) : settings.favorites.delete(url);
  const key = isSeries ? catalog.seriesKey(c) : null;
  for (const item of channels) if (urls.has(item.url) || (isSeries && item.kind === "Series" && catalog.seriesKey(item) === key)) item.favorite = state;
  for (const item of targets) item.favorite = state;
  for (const item of [...radioPopular, ...radioResults, ...radioFavorites, ...newsChannels]) if (urls.has(item.url)) item.favorite = state;
  if (c.kind === "Radio") {
    radioFavorites = radioFavorites.filter((s) => !urls.has(s.url));
    if (state) radioFavorites.unshift(c);
    if (!dirs.saveRadioFavorites(radioFavorites)) setStatus("Unable to save radio favorites");
  }
  c.favorite = state;
  if (current && urls.has(current.url)) current.favorite = state;
  updateFavoriteButton();
  persist(); details.refreshFavorite();
  if (!$("library-view").hidden) applyFilters(true);
}

// ---- Playback -------------------------------------------------------------------------------------------
// Music (a page of its own, in #music-frame) gives way when a channel, film, station or video starts.
function pauseMusic() { $("music-frame").contentWindow?.postMessage({ type: "stream-pause" }, location.origin); }
function startPlayback(item, resumeMs) {
  // Already in a small window: that one comes back, rather than a second connection to the same stream.
  const open = pips.find((p) => p.item.url === item.url); if (open) { bringBack(open); return; }
  captureProgress(); pauseMusic();
  if (!current) quietPips();
  stopYouTube();
  endedRecorded = false; nextHistorySave = Date.now() + 10000;
  const isRadio = item.kind === "Radio"; if (isRadio) dirs.countClick(item.stationId);
  showPlaying(item);
  player.server = server;
  // Visuals need the sound routed through Web Audio, which a browser only starts on a click: this is one.
  player.visuals = isRadio && settings.visuals !== "off"; if (player.visuals) visuals.ensureAudio();
  player.play(item.url, { radio: isRadio, startAtMs: resumeMs, live: isLiveItem(item) });
  updatePlaybackUI();
}
/** The player page for something that starts, or comes back from a small window. */
function showPlaying(item) {
  current = item;
  $("now-playing").textContent = item.name;
  const isRadio = item.kind === "Radio";
  $("radio-art").hidden = !isRadio; $("video").hidden = isRadio;
  if (isRadio) showRadioArt(item);
  showPlayback();
  tracksSeen = ""; closeTracks();
  // The poster is fetched now, so it is there the moment the picture is paused.
  if (item.kind === "Movies" || item.kind === "Series") for (const url of postersFor(item)) { const img = new Image(); img.referrerPolicy = "no-referrer"; img.src = imageUrl(url, server); }
  updateFavoriteButton(); updatePlaybackUI();
}
function showRadioArt(station) {
  const logo = document.querySelector("#radio-art .radio-logo");
  logo.textContent = catalog.initials(station.name);
  if (station.artworkUrl) { const img = new Image(); img.referrerPolicy = "no-referrer"; img.onload = () => logo.replaceChildren(img); img.src = imageUrl(station.artworkUrl, server); }
  document.querySelector("#radio-art .radio-name").textContent = station.name;
  document.querySelector("#radio-art .radio-meta").textContent = catalog.cardSubtitle(station);
}
function showPlayback() {
  if ($("playback").hidden) pushLayer("player");
  $("library").hidden = true; $("playback").hidden = false;
  updateResponsive();
}
function showLibrary() {
  if (!$("playback").hidden) closeLayer("player");
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  setExpanded(false);
  if (current) {
    captureProgress();
    player.stop(); stopYouTube();
    current = null;
    $("now-playing").textContent = "Choose something to watch";
    updatePlaybackUI();
  }
  details.refreshProgress(); details.refreshFavorite();
  const wasHidden = $("library").hidden;
  $("playback").hidden = true; $("library").hidden = false;
  if (wasHidden) applyFilters(true);
  updateResponsive();
  if (wasHidden && !$("library-view").hidden) grid.el.focus({ preventScroll: true }); // the arrow keys and the controller carry on from there
}
function updateFavoriteButton() { $("player-favorite").textContent = current?.favorite ? "★ Favorited" : "☆ Favorite"; }

function syncVisuals() {
  const radio = current?.kind === "Radio", style = radio ? settings.visuals : "off", on = style !== "off";
  $("visuals-button").hidden = !radio; $("visuals-button").textContent = `♫  Visuals: ${STYLE_NAMES[settings.visuals] || "Off"}`;
  $("radio-art").classList.toggle("visual", on);
  if (on) visuals.start(style, player.analysed); else visuals.stop();
  $("visuals-note").hidden = !(on && player.state === "playing" && !player.analysed);
}
// While something plays (a stream, radio or a YouTube video) the screen stays on, so the device doesn't sleep either.
// Browsers drop the lock when the page is hidden; it is asked for again when the page comes back.
let wakeLock = null, wakeWanted = false, wakePending = false;
async function syncWakeLock() {
  const el = player.video;
  wakeWanted = !!current && (current.kind === "YouTube" || (!!el && !el.paused && !el.ended)) || pips.some((p) => p.player.playing);
  if (!("wakeLock" in navigator)) return;
  if (wakeWanted && !wakeLock && !wakePending && document.visibilityState === "visible") {
    wakePending = true;
    try { wakeLock = await navigator.wakeLock.request("screen"); wakeLock.addEventListener("release", () => { wakeLock = null; }); }
    catch { wakeLock = null; /* refused, e.g. battery saver */ }
    wakePending = false;
    if (!wakeWanted) wakeLock?.release().catch(() => {});
  } else if (!wakeWanted && wakeLock) { const lock = wakeLock; wakeLock = null; lock.release().catch(() => {}); }
}
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") syncWakeLock(); });
function updatePlaybackUI() {
  $("player-favorite").hidden = $("popout-button").hidden = !!current?.trailer;
  syncWakeLock();
  syncVisuals();
  syncPauseCard();
  syncTracks();
  const pause = $("pause"), seek = $("seek"), timing = $("timing"), message = $("stage-message");
  $("skip-back").disabled = $("skip-forward").disabled = !current || current.kind === "YouTube" || !player.seekable;
  if (!current) { pause.textContent = "▶  Play"; seek.disabled = true; seek.value = 0; timing.textContent = "00:00 / LIVE"; message.hidden = true; return; }
  if (current.trailer) { pause.disabled = $("skip-back").disabled = $("skip-forward").disabled = false; pause.textContent = current.playing ? "Ⅱ  Pause" : "▶  Play"; seek.disabled = true; timing.textContent = "Trailer"; message.hidden = true; return; }
  if (current.kind === "YouTube") { pause.disabled = seek.disabled = true; timing.textContent = "YouTube"; message.hidden = true; return; }
  pause.disabled = false;
  pause.textContent = player.playing || player.reconnecting ? "Ⅱ  Pause" : "▶  Play";
  seek.disabled = !player.seekable;
  if (!seek.matches(":active") && player.seekable) seek.value = Math.round(player.video.currentTime / player.video.duration * 1000) || 0;
  timing.textContent = player.state === "error" ? "Playback failed" : !player.live ? `${catalog.formatTime(player.timeMs, true)} / ${catalog.formatTime(player.durationMs, true)}`
    : player.state === "connecting" || player.video.readyState < 2 && player.state !== "paused" ? player.reconnecting ? "Reconnecting…" : "Connecting…" : "● LIVE";
  const text = player.state === "error" ? player.message + (pips.length && !player.wasUp ? " Your provider may not allow this many streams at once; close a popped-out one and try again." : "") : player.state === "connecting" ? player.reconnecting ? "The channel dropped. Reconnecting…" : "Connecting…" : player.state === "paused" && player.message ? player.message : "";
  message.textContent = text; message.hidden = !text;
  $("radio-art").classList.toggle("paused", !player.playing);
}

// ---- Paused, and the end of an episode -----------------------------------------------------------------
// Paused, a film or episode shows its poster, title, season and episode over the picture; full screen brings back
// the controls (the timeline and the button out of full screen) until playback resumes.
let pauseCardFor = null;
function syncPauseCard() {
  const el = player.video, box = $("pause-card");
  const paused = !!current && current.kind !== "YouTube" && (player.state === "playing" || player.state === "paused") && !!el && el.paused && !el.ended;
  $("playback").classList.toggle("paused", paused);
  if (paused) { $("stage").classList.remove("hide-cursor"); clearTimeout(cursorTimer); }
  const card = paused && (current.kind === "Movies" || current.kind === "Series");
  if (!card) { pauseCardFor = null; box.hidden = true; return; }
  if (pauseCardFor !== current) { pauseCardFor = current; fillPauseCard(current); }
  const d = player.durationMs, t = player.timeMs;
  box.querySelector(".pause-progress").hidden = box.querySelector(".pause-time").hidden = !(d > 0);
  if (d > 0) {
    box.querySelector(".pause-progress i").style.width = `${Math.min(100, Math.max(0, t / d * 100))}%`;
    box.querySelector(".pause-time").textContent = `${catalog.formatTime(t)}  /  ${catalog.formatTime(d)}   ·   ${catalog.formatTime(d - t)} left`;
  }
  box.hidden = false;
}
function fillPauseCard(item) {
  const box = $("pause-card"), posters = postersFor(item), series = item.kind === "Series";
  const posterBox = box.querySelector(".pause-poster"), backdrop = box.querySelector(".pause-backdrop");
  const movie = series ? null : catalog.movieLookup(item.name);
  const title = series ? item.seriesTitle || item.name : movie.title || item.name;
  posterBox.textContent = catalog.initials(title); backdrop.replaceChildren(); box.classList.add("no-poster");
  // Best first; one that can't be loaded gives way to the next.
  const show = (n) => {
    if (n >= posters.length || pauseCardFor !== item) return;
    const img = new Image(); img.alt = ""; img.referrerPolicy = "no-referrer";
    img.onload = () => {
      if (pauseCardFor !== item) return;
      const blurred = img.cloneNode(); blurred.referrerPolicy = "no-referrer";
      posterBox.replaceChildren(img); backdrop.replaceChildren(blurred); box.classList.remove("no-poster");
    };
    img.onerror = () => show(n + 1);
    img.src = imageUrl(posters[n], server);
  };
  show(0);
  box.querySelector(".pause-title").textContent = title;
  box.querySelector(".pause-line").textContent = series
    ? [item.seasonNumber == null ? "" : item.seasonNumber === 0 ? "Specials" : `Season ${item.seasonNumber}`, item.episodeNumber == null ? "" : `Episode ${item.episodeNumber}`].filter(Boolean).join("   ·   ")
    : movie.year;
  box.querySelector(".pause-episode").textContent = series ? item.episodeTitle : "";
  const { next } = nextEpisode(item), button = box.querySelector(".pause-next");
  button.hidden = !next;
  button.textContent = !next ? "" : next.seasonNumber != null && next.episodeNumber != null ? `▶▶   Next episode   ·   S${next.seasonNumber} E${next.episodeNumber}` : "▶▶   Next episode";
  box.querySelector(".pause-hint").textContent = matchMedia("(pointer: coarse)").matches ? "Tap to resume" : "Space or click to resume";
}
// The posters known, best first: the details page's (often the provider's larger one), then the playlist's artwork.
function postersFor(item) {
  const page = details.item, posters = [];
  if (page && details.posterUrl) {
    if (item.kind === "Movies" && page.url === item.url) posters.push(details.posterUrl);
    if (item.kind === "Series" && page.episodes && catalog.seriesKey(page) === catalog.seriesKey(item)) posters.push(details.posterUrl);
  }
  if (item.kind === "Series") posters.push(seriesCardFor(item)?.artworkUrl);
  posters.push(item.artworkUrl);
  return [...new Set(posters.filter(Boolean))];
}

// ---- Picture in picture ---------------------------------------------------------------------------------
// What is playing moves into a small floating panel (see pip.js) and the app is free for something else: another
// channel, a film, radio, Music or a game. Up to four at once, each with its own sound.
const MOST_PIPS = 4;
function popOut(at = null) {
  if (!current) return;
  if (current.kind === "YouTube") { toast("YouTube videos can't be popped out."); return; }
  if (!at && pips.length >= MOST_PIPS) { toast(`${MOST_PIPS} are popped out already. Close one first.`); return; }
  captureProgress();
  const p = player, item = current, moved = $("video"), radio = item.kind === "Radio";
  const fresh = document.createElement("video"); fresh.playsInline = true; moved.after(fresh); moved.removeAttribute("id"); fresh.id = "video";
  // The visuals' sound element stays with the player page, so a station using it starts again in a plain one.
  const again = p.analysed; if (again) p.stop();
  p.audio = null; p.video = moved; p.visuals = false;
  player = createPlayer(fresh); player.server = server;
  const pip = new PipPanel(item, p, 100, { onBack: bringBack, onClose: closePip, art: radio ? stationArt(item) : null });
  pip.recorded = endedRecorded; if (at) pip.putAt(at); else pip.putBeside(pips);
  pips.push(pip);
  if (again) p.play(item.url, { radio: true, live: true });
  if (!at) { showLibrary(); toast("Popped out. Choose something else to play, or a game."); }
}
function stationArt(station) {
  const art = document.createElement("div"); art.className = "pip-art"; art.textContent = catalog.initials(station.name);
  if (station.artworkUrl) { const img = new Image(); img.referrerPolicy = "no-referrer"; img.alt = ""; img.onload = () => art.replaceChildren(img); img.src = imageUrl(station.artworkUrl, server); }
  return art;
}
/** Back into the player page. Whatever plays there takes the small window's place. */
function bringBack(pip) {
  const at = pips.indexOf(pip); if (at < 0) return;
  pips.splice(at, 1);
  if (document.fullscreenElement && document.fullscreenElement !== $("playback")) document.exitFullscreen().catch(() => {});
  if (current?.kind === "YouTube") { stopYouTube(); current = null; }
  else if (current) { popOut(pip.bounds); pips.at(-1).muted = true; }
  current = null;
  // With visuals on, a station has to play through the element they listen to.
  if (pip.item.kind === "Radio" && settings.visuals !== "off") { pip.player.stop(); pip.remove(); startPlayback(pip.item, 0); return; }
  const idle = $("video"), video = pip.player.main;
  player.stop(); idle.removeAttribute("id"); moveVideo(video, $("stage"), idle); idle.remove(); video.id = "video"; video.muted = false;
  pip.remove();
  player = pip.player; player.audio = $("radio-audio"); player.setVolume(1);
  endedRecorded = pip.recorded; nextHistorySave = Date.now() + 10000;
  showPlaying(pip.item);
}
function closePip(pip) {
  const at = pips.indexOf(pip); if (at < 0) return;
  pips.splice(at, 1); pip.recorded = saveProgress(pip.item, pip.player, pip.recorded);
  pip.player.stop(); pip.remove(); details.refreshProgress(); syncWakeLock();
}
// An episode goes on to the next one in the same small window; a film, or the last episode, closes it.
function pipEnded(pip) {
  pip.recorded = saveProgress(pip.item, pip.player, pip.recorded);
  if (pip.item.kind !== "Movies" && pip.item.kind !== "Series") return;
  const { next } = nextEpisode(pip.item);
  if (!next) { closePip(pip); return; }
  pip.setItem(next); pip.player.play(next.url);
}
// Two soundtracks at once is noise, so the small windows go quiet when something starts on the player page. Their
// speaker buttons turn any of them back on, together if wanted. A game leaves them as they are.
function quietPips() {
  if (pips.every((p) => p.muted)) return;
  for (const p of pips) p.muted = true;
  toast("Popped-out sound muted; click a speaker to hear it too.");
}
function tickPips() {
  for (const pip of [...pips]) {
    pip.player.tick(); pip.show();
    if (Date.now() >= pip.nextSave) { pip.recorded = saveProgress(pip.item, pip.player, pip.recorded); pip.nextSave = Date.now() + 10000; }
  }
}
$("popout-button").addEventListener("click", () => popOut());
document.addEventListener("fullscreenchange", () => { for (const p of pips) p.raise(); });
addEventListener("resize", () => { for (const p of pips) p.place(p.bounds.x, p.bounds.y); });

// ---- Audio tracks and subtitles ------------------------------------------------------------------------
// The choice is remembered, so the next episode or film starts the same way when it has a matching track.
let tracksSeen = "", trackAttempts = 0, lastSubtitles = "";
const findTrack = (tracks, name) => name ? tracks.find((t) => t.name.toLowerCase() === name.toLowerCase()) : undefined;
function syncTracks() {
  const button = $("tracks-button");
  if (!current || current.kind === "Radio" || current.kind === "YouTube") { button.hidden = true; closeTracks(); return; }
  const audio = player.audioTracks, subtitles = player.subtitleTracks;
  button.hidden = audio.length < 2 && !subtitles.length;
  const seen = JSON.stringify([audio.map((t) => t.name), subtitles.map((t) => t.name)]);
  if (seen !== tracksSeen) { tracksSeen = seen; trackAttempts = 0; }
  // The stream picks its own default a moment after its tracks are listed, so the choice is put back when that
  // happens (but not forever, should a track refuse).
  if (trackAttempts >= 5) return;
  let asked = false;
  const a = findTrack(audio, settings.audioTrack); if (a && !a.on) { player.setAudioTrack(a.id); asked = true; }
  if (settings.subtitleTrack === "off") { if (subtitles.some((t) => t.on)) { player.setSubtitleTrack(-1); asked = true; } }
  else { const s = findTrack(subtitles, settings.subtitleTrack); if (s && !s.on) { player.setSubtitleTrack(s.id); asked = true; } }
  if (asked) trackAttempts++;
}
function chooseAudio(track) { trackAttempts = 0; settings.audioTrack = track.name; persist(); player.setAudioTrack(track.id); toast("Audio: " + track.name); }
function chooseSubtitles(track) { trackAttempts = 0; settings.subtitleTrack = track?.name ?? "off"; persist(); player.setSubtitleTrack(track?.id ?? -1); toast("Subtitles: " + (track?.name ?? "Off")); }
function nextAudio() {
  const tracks = player.audioTracks;
  if (tracks.length < 2) { toast("No other audio tracks"); return; }
  chooseAudio(tracks[(tracks.findIndex((t) => t.on) + 1) % tracks.length]);
}
function toggleSubtitles() {
  const tracks = player.subtitleTracks, on = tracks.find((t) => t.on);
  if (!tracks.length) { toast("No subtitles available"); return; }
  if (on) { lastSubtitles = on.name; chooseSubtitles(null); } else chooseSubtitles(findTrack(tracks, lastSubtitles) ?? tracks[0]);
}
function closeTracks() { $("tracks-menu").hidden = true; }
function openTracks() {
  if ($("tracks-button").hidden) return;
  const menu = $("tracks-menu"); menu.replaceChildren();
  const heading = (text) => menu.append(Object.assign(document.createElement("h4"), { textContent: text }));
  const choice = (text, on, choose) => {
    const b = Object.assign(document.createElement("button"), { type: "button", textContent: (on ? "●   " : "○   ") + text });
    b.setAttribute("role", "menuitemradio"); b.setAttribute("aria-checked", on);
    b.addEventListener("click", () => { closeTracks(); choose(); });
    menu.append(b);
  };
  const audio = player.audioTracks, subtitles = player.subtitleTracks;
  if (audio.length) { heading("AUDIO"); for (const t of audio) choice(t.name, t.on, () => chooseAudio(t)); }
  heading("SUBTITLES");
  if (!subtitles.length) heading("None available");
  else { choice("Off", !subtitles.some((t) => t.on), () => chooseSubtitles(null)); for (const t of subtitles) choice(t.name, t.on, () => chooseSubtitles(t)); }
  menu.hidden = false;
  (menu.querySelector("[aria-checked=true]") ?? menu.querySelector("button"))?.focus();
}
$("tracks-button").addEventListener("click", () => $("tracks-menu").hidden ? openTracks() : closeTracks());
$("tracks-menu").addEventListener("keydown", (e) => {
  const items = [...$("tracks-menu").querySelectorAll("button")], i = items.indexOf(document.activeElement);
  if (e.key === "ArrowDown" || e.key === "ArrowUp") items[(i + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length]?.focus();
  else if (e.key === "Escape") closeTracks();
  else return;
  e.preventDefault(); e.stopPropagation();
});
document.addEventListener("pointerdown", (e) => { if (!e.target.closest?.("#tracks-menu, #tracks-button")) closeTracks(); });
// A clicked button lets go of the focus, so Space goes on meaning pause rather than pressing that button again.
$("player-controls").addEventListener("click", (e) => { if (e.detail) e.target.closest("button")?.blur(); });
$("pause-card").addEventListener("click", () => player.togglePause());
const pauseNext = document.querySelector("#pause-card .pause-next");
pauseNext.addEventListener("mousedown", (e) => e.preventDefault()); // keeps the focus where it was, so Space still pauses
pauseNext.addEventListener("click", (e) => { e.stopPropagation(); skipToNextEpisode(); });
const canSkipToNext = () => !$("pause-card").hidden && !pauseNext.hidden;
// The show an episode belongs to, with its episodes in order (as on its page). Cached for the current playlist.
let seriesCardCache = null;
function seriesCardFor(episode) {
  const key = catalog.seriesKey(episode);
  if (seriesCardCache?.source === channels && seriesCardCache.key === key) return seriesCardCache.card;
  const card = catalog.cards(channels.filter((c) => c.kind === "Series" && catalog.seriesKey(c) === key), "")[0] ?? null;
  seriesCardCache = { source: channels, key, card };
  return card;
}
// An episode that plays to its end goes straight on to the next one; after the last, the show's page comes back.
// A movie goes back to its own page.
function playbackEnded() {
  const finished = current;
  if (!finished || !player.ended) return;
  captureProgress();
  if (finished.kind === "Movies") {
    showLibrary();
    // Already there (with its way back) unless the movie was started from a shelf or stepped to with the controller.
    if (details.visible && details.item?.url === finished.url) details.root.querySelector("button")?.focus();
    else { detailsHistory.length = 0; currentDetails = null; openDetails({ card: finished }); }
    return;
  }
  if (finished.kind !== "Series" || finished.episodes) return;
  const { show, next } = nextEpisode(finished);
  if (next) { playNext(next); return; }
  showLibrary();
  if (!show) return;
  if (details.visible && details.item?.episodes && catalog.seriesKey(details.item) === catalog.seriesKey(show)) { details.closeEpisodes(); details.refreshProgress(); }
  else { detailsHistory.length = 0; currentDetails = null; openDetails({ card: show }); }
}

function playNext(next) {
  startPlayback(next, 0);
  toast(next.seasonNumber != null && next.episodeNumber != null ? `▶  Up next: S${next.seasonNumber} E${next.episodeNumber}` : `▶  Up next: ${next.name}`);
}
/** The pause screen's button (or N): on to the next episode without finishing this one, whose place is kept. */
function skipToNextEpisode() { const { next } = canSkipToNext() ? nextEpisode(current) : {}; if (next) playNext(next); }
function nextEpisode(episode) {
  if (episode.kind !== "Series" || episode.episodes) return {};
  const show = seriesCardFor(episode), i = show ? show.episodes.findIndex((e) => e.url === episode.url) : -1;
  return { show, next: i >= 0 ? show.episodes[i + 1] : undefined };
}

function captureProgress() { if (current) endedRecorded = saveProgress(current, player, endedRecorded); }
/** Returns whether the end has been recorded (it is saved once). */
function saveProgress(item, p, recorded) {
  if (!catalog.tracksHistory(item) || p.pendingSeek != null) return recorded;
  const ended = p.ended;
  if (ended && recorded) return recorded;
  const time = p.timeMs;
  if (!ended && (time <= 0 || p.state === "connecting" || p.state === "error" || p.state === "idle")) return recorded;
  if (!history.save(item, time, p.durationMs, ended)) { setStatus("Unable to save watch history"); return recorded; }
  return ended;
}

$("pause").addEventListener("click", () => { if (current && !togglePlay()) startPlayback(current, 0); });
$("seek").addEventListener("input", (e) => player.seekFraction(e.target.value / 1000));
for (const [id, by] of [["skip-back", -10], ["skip-forward", 10]]) {
  $(id).addEventListener("mousedown", (e) => e.preventDefault()); // keeps the focus where it was, so Space still pauses
  $(id).addEventListener("click", () => { skipBy(by); updatePlaybackUI(); });
}
// Visuals for radio: each click moves to the next style. Turning them on or off restarts the station, because
// the sound moves to (or from) the element the visuals listen to; between styles it carries straight on.
$("visuals-button").addEventListener("click", () => {
  if (current?.kind !== "Radio") return;
  const was = settings.visuals; settings.visuals = STYLES[(STYLES.indexOf(was) + 1) % STYLES.length]; persist();
  if ((was === "off") !== (settings.visuals === "off")) startPlayback(current, 0); else updatePlaybackUI();
});
$("player-favorite").addEventListener("click", () => current && toggleFavorite(current));
$("fullscreen-button").addEventListener("click", toggleFullscreen);
$("player-back").addEventListener("click", showLibrary);
$("stage").addEventListener("dblclick", toggleFullscreen);

function setExpanded(on) { if (on && !current) return; document.body.classList.toggle("expanded", on); updateResponsive(); }
function toggleFullscreen() {
  if (!current) return;
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  // The whole player goes full screen (not just the picture), so the controls can come back while paused.
  else if ($("playback").requestFullscreen) $("playback").requestFullscreen().then(() => screen.orientation?.lock?.("landscape").catch(() => {})).catch(() => toast("Fullscreen isn't available here."));
  // iPhone Safari can only make the video element itself fullscreen.
  else if (!$("video").hidden && $("video").webkitEnterFullscreen) $("video").webkitEnterFullscreen();
  else toast("Fullscreen isn't available here.");
}
document.addEventListener("fullscreenchange", () => {
  if (!document.fullscreenElement) screen.orientation?.unlock?.();
  const on = !!document.fullscreenElement;
  $("fullscreen-button").textContent = on ? "✕  Exit full screen" : "⛶  Fullscreen"; $("fullscreen-button").classList.toggle("active", on);
});

// Fullscreen / expanded playback hides the pointer after a short pause; any movement brings it back.
$("stage").addEventListener("pointermove", () => {
  $("stage").classList.remove("hide-cursor"); clearTimeout(cursorTimer);
  if ((document.fullscreenElement || document.body.classList.contains("expanded")) && !$("playback").classList.contains("paused")) cursorTimer = setTimeout(() => $("stage").classList.add("hide-cursor"), 2000);
});

// One clock: the time, pending resume seeks, and progress saved every ten seconds.
setInterval(() => {
  $("clock").textContent = new Date().toLocaleString(undefined, { weekday: "short", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false }).replace(",", "").replace(/,\s*/, "   ");
  tickPips();
  if (!current || current.kind === "YouTube") { if (pips.length || wakeLock) syncWakeLock(); return; }
  const problem = player.tick(); if (problem) setStatus(problem);
  if (Date.now() >= nextHistorySave || (player.ended && !endedRecorded)) { captureProgress(); nextHistorySave = Date.now() + 10000; }
  updatePlaybackUI();
}, 1000);
// After an import the page reloads; saving the old in-memory settings then would overwrite what was imported.
let reloading = false;
function reloadAfterImport() { reloading = true; location.reload(); }
addEventListener("pagehide", () => { if (reloading) return; captureProgress(); for (const p of pips) saveProgress(p.item, p.player, p.recorded); persist(); });
document.addEventListener("visibilitychange", () => { if (document.hidden) captureProgress(); });

// ---- Playlists ------------------------------------------------------------------------------------------
// Loads the selected playlist and shows it at once; then (if enabled) merges in the others one by one,
// skipping channels whose address is already listed.
async function loadPlaylists() {
  const version = ++loadVersion;
  if (!settings.playlists.length) { closeDetails(); channels = []; setStatus("No playlist loaded"); updateShelfHeader(); applyFilters(); return; }
  const first = Math.min(Math.max(0, settings.lastSelectedIndex), settings.playlists.length - 1);
  const order = [first, ...(settings.loadAllPlaylists ? settings.playlists.map((_, i) => i).filter((i) => i !== first) : [])];
  const merged = [], seen = new Set(); let loaded = 0, failed = 0;
  updateShelfHeader(); applyFilters();
  for (let n = 0; n < order.length; n++) {
    setStatus(n === 0 ? "Connecting to playlist…" : `●  ${merged.length.toLocaleString()} channels  •  loading playlist ${n + 1} of ${order.length}…`);
    try {
      const text = await fetchText(settings.playlists[order[n]], { signal: lifetime.signal, timeout: 60000 });
      if (version !== loadVersion) return;
      const added = [];
      for (const c of catalog.parsePlaylist(text)) if (!seen.has(c.url)) { seen.add(c.url); c.favorite = isFavorite(c); c.playlistIndex = merged.length; merged.push(c); added.push(c); }
      languageIndex?.assign(added);
      if (loaded++ === 0) closeDetails();
      // Sorted A to Z once here, so the alphabetical views don't have to sort on every switch.
      channels = catalog.order(merged);
      updateShelfHeader(); applyFilters(n > 0); // later playlists refresh the cards without jumping back to the top
    } catch { if (version !== loadVersion) return; failed++; }
  }
  if (version !== loadVersion) return;
  if (!loaded) {
    setStatus("Playlist unavailable • retry in Settings");
    toast(order.length > 1 ? "Could not load any of your playlists. Check the URLs and your connection." : "Could not load the playlist. Check the URL and your connection.");
    updateShelfHeader(); applyFilters(true);
    return;
  }
  setStatus(`●  M3U loaded: ${channels.length.toLocaleString()} channels` + (order.length > 1 ? ` from ${loaded} playlists` : "") + (failed ? `  •  ${failed} unavailable` : ""));
}

async function showSettings() {
  const updated = await openSettings(settings, {
    openThemes: () => openThemes(settings, persist),
    importDesktop: server && canImportDesktop() ? async () => {
      captureProgress();
      if (await importDesktop().catch(() => false)) reloadAfterImport();
      else toast("No desktop STREAM data was found on this computer.");
    } : null,
  });
  if (!updated) return;
  settings = updated; persist();
  await loadPlaylists();
}
$("themes-button").addEventListener("click", () => openThemes(settings, persist));

// ---- YouTube --------------------------------------------------------------------------------------------
function youTubeId(text) {
  const t = text.trim();
  if (/^[\w-]{11}$/.test(t)) return t;
  try {
    const u = new URL(t.includes("://") ? t : "https://" + t);
    if (/(^|\.)youtu\.be$/.test(u.hostname)) return u.pathname.slice(1, 12);
    if (/(^|\.)youtube(-nocookie)?\.com$/.test(u.hostname)) {
      if (u.searchParams.get("v")) return u.searchParams.get("v").slice(0, 11);
      const m = u.pathname.match(/\/(?:embed|shorts|live|v)\/([\w-]{11})/); if (m) return m[1];
    }
  } catch { /* not a link */ }
  return null;
}
const recentVideos = () => load("youtube-recent", []);
async function playYouTube(id, title) {
  captureProgress(); player.stop(); pauseMusic(); if (!current) quietPips();
  current = catalog.newItem({ kind: "YouTube", name: title || "YouTube video", url: "https://www.youtube.com/watch?v=" + id });
  const frame = $("youtube-frame");
  frame.src = `https://www.youtube-nocookie.com/embed/${id}?autoplay=1&rel=0`;
  frame.hidden = false; $("video").hidden = true; $("radio-art").hidden = true;
  $("now-playing").textContent = current.name; showPlayback(); updatePlaybackUI(); updateFavoriteButton();
  const list = recentVideos().filter((v) => v.id !== id); list.unshift({ id, title: title || "" }); save("youtube-recent", list.slice(0, 24));
  if (!title) {
    try {
      const info = await fetchJson("https://www.youtube.com/oembed?format=json&url=" + encodeURIComponent(current.url), { timeout: 10000 });
      const name = info.title || "YouTube video";
      if (current?.kind === "YouTube" && current.url.endsWith(id)) { current.name = name; $("now-playing").textContent = name; }
      save("youtube-recent", recentVideos().map((v) => v.id === id ? { ...v, title: name } : v));
    } catch { /* title stays generic */ }
  }
}
// A movie's trailer: found on YouTube by the server (/api/trailer) and played by trailer/index.html in the player's frame.
// Its end, or going back, returns to the movie's page. Returns false when the movie has none.
async function playTrailer(movie, { title, year }, stillThere) {
  const search = `${title} ${year} official trailer`.replace(/\s+/g, " ");
  // Without STREAM's server there is no way to look it up from the page.
  if (!server) { window.open("https://www.youtube.com/results?search_query=" + encodeURIComponent(search), "_blank", "noopener"); return true; }
  let ids, problem = "The trailer couldn't be looked up. Check the connection and try again.";
  try { const r = await fetch(`api/trailer?title=${encodeURIComponent(title)}&year=${encodeURIComponent(year)}`); const found = await r.json(); if (found.error) problem = found.error; if (!r.ok || !found.ids) throw new Error(problem); ids = found.ids; }
  catch { toast(problem); return true; }
  if (!ids.length) return false;
  if (!stillThere() || current) return true;
  captureProgress(); player.stop(); pauseMusic(); quietPips();
  current = catalog.newItem({ kind: "YouTube", name: `Trailer  ·  ${title}${year ? ` (${year})` : ""}`, url: "https://www.youtube.com/watch?v=" + ids[0] });
  current.trailer = true; current.playing = true;
  const frame = $("youtube-frame"); frame.src = "trailer/index.html?ids=" + ids.join(",");
  frame.hidden = false; $("video").hidden = true; $("radio-art").hidden = true;
  $("now-playing").textContent = current.name; showPlayback(); updatePlaybackUI(); updateFavoriteButton();
  return true;
}
const tellTrailer = (message) => $("youtube-frame").contentWindow?.postMessage(message, location.origin);
window.addEventListener("message", (e) => {
  if (e.origin !== location.origin || e.source !== $("youtube-frame").contentWindow || !current?.trailer) return;
  const said = e.data?.type;
  if (said === "trailer-playing" || said === "trailer-paused") { current.playing = said === "trailer-playing"; updatePlaybackUI(); }
  else if (said === "trailer-ended") showLibrary();
  else if (said === "trailer-back") { if (document.fullscreenElement) document.exitFullscreen(); else if (document.body.classList.contains("expanded")) setExpanded(false); else showLibrary(); }
  else if (said === "trailer-fullscreen") toggleFullscreen();
});
/** Play or pause, and ten seconds either way, for whatever is on: a trailer plays in a frame of its own. */
function togglePlay() { if (current?.trailer) { tellTrailer({ type: "toggle" }); return true; } return player.togglePause(); }
function skipBy(by) { if (current?.trailer) tellTrailer({ type: "skip", by }); else player.skip(by); }
function stopYouTube() { const f = $("youtube-frame"); if (!f.hidden) { f.src = "about:blank"; f.hidden = true; $("video").hidden = false; } }
function renderYouTubeRecent() {
  const box = $("youtube-recent"), list = recentVideos();
  box.replaceChildren(...list.map((v) => {
    const card = document.createElement("div"); card.className = "yt-card";
    const img = new Image(); img.alt = ""; img.loading = "lazy"; img.src = `https://i.ytimg.com/vi/${v.id}/hqdefault.jpg`;
    const label = document.createElement("div"); label.textContent = v.title || v.id;
    const remove = document.createElement("button"); remove.textContent = "×"; remove.title = "Remove";
    remove.addEventListener("click", (e) => { e.stopPropagation(); save("youtube-recent", recentVideos().filter((x) => x.id !== v.id)); renderYouTubeRecent(); });
    card.append(img, label, remove); card.addEventListener("click", () => playYouTube(v.id, v.title));
    return card;
  }));
  if (!list.length) box.innerHTML = `<p class="muted">Videos you play appear here.</p>`;
}
$("youtube-form").addEventListener("submit", (e) => {
  e.preventDefault();
  const id = youTubeId($("youtube-input").value);
  if (!id) { toast("That doesn't look like a YouTube link or video ID."); return; }
  $("youtube-input").value = ""; playYouTube(id);
});

// ---- Games ----------------------------------------------------------------------------------------------
// The consoles, then the games made for STREAM, each under its heading. The consoles arrive once their games are counted.
let gameSelected = 0, menuGames = GAMES, gamesLoading = null;
function renderGamesMenu() {
  gamesLoading ??= loadGames().then((list) => {
    // Kept on the game chosen, if one was; otherwise the first tile (a console now).
    const was = gameSelected > 0 ? menuGames[gameSelected]?.title : null; menuGames = list;
    gameSelected = was ? Math.max(0, list.findIndex((g) => g.title === was)) : 0;
    if (!$("games-menu-view").hidden) renderGamesMenu();
  });
  const menu = $("games-menu"), items = [];
  menuGames.forEach((info, i) => {
    if (info.section && info.section !== menuGames[i - 1]?.section) {
      const h = document.createElement("h2"); h.className = "games-section"; h.textContent = info.section; items.push(h);
    }
    const tile = document.createElement("div"); tile.className = "game-tile" + (i === gameSelected ? " selected" : "");
    const canvas = document.createElement("canvas");
    const h = document.createElement("h3"); h.textContent = info.title;
    const p = document.createElement("p"); p.textContent = info.tagline;
    const score = best(info.title), b = document.createElement("div"); b.className = "best" + (score ? " has" : ""); b.textContent = info.note ?? (score ? `Best ${score.toLocaleString()}` : "Not played yet");
    tile.append(canvas, h, p, b); tile.addEventListener("click", () => { gameSelected = i; launchGame(info); });
    items.push(tile);
  });
  menu.replaceChildren(...items);
  requestAnimationFrame(() => [...menu.querySelectorAll("canvas")].forEach((c, i) => drawPreview(c, menuGames[i])));
}
// ← → move along a row; ↑ ↓ go to the nearest tile in the row above or below, across the sections' headings too.
function moveGameSelection(key) {
  const tiles = [...$("games-menu").querySelectorAll(".game-tile")]; if (!tiles.length || !["ArrowRight", "ArrowLeft", "ArrowDown", "ArrowUp"].includes(key)) return false;
  const at = tiles[gameSelected] ?? tiles[0], top = at.offsetTop, left = at.offsetLeft;
  let next = gameSelected;
  if (key === "ArrowRight") next = tiles[gameSelected + 1]?.offsetTop === top ? gameSelected + 1 : gameSelected;
  else if (key === "ArrowLeft") next = Math.max(0, gameSelected - 1);
  else {
    const rows = [...new Set(tiles.map((t) => t.offsetTop))].sort((a, b) => a - b), row = rows[rows.indexOf(top) + (key === "ArrowDown" ? 1 : -1)];
    if (row !== undefined) next = tiles.reduce((best, t, i) => t.offsetTop === row && (best < 0 || Math.abs(t.offsetLeft - left) < Math.abs(tiles[best].offsetLeft - left)) ? i : best, -1);
  }
  gameSelected = next; tiles.forEach((t, i) => t.classList.toggle("selected", i === gameSelected));
  // The first row of a section brings its heading into view too.
  const heading = tiles[gameSelected].previousElementSibling?.classList.contains("games-section") ? tiles[gameSelected].previousElementSibling : null;
  (heading && heading.offsetTop + heading.offsetHeight >= tiles[gameSelected].offsetTop - 30 ? heading : tiles[gameSelected]).scrollIntoView({ block: "nearest" });
  tiles[gameSelected].scrollIntoView({ block: "nearest" });
  return true;
}
$("games-menu").addEventListener("keydown", (e) => {
  if (moveGameSelection(e.key)) e.preventDefault();
  else if (e.key === "Enter" || e.key === " ") { e.preventDefault(); launchGame(menuGames[gameSelected]); }
});
// A controller moves around the games menu too: the D-pad or stick picks a game (held, it repeats) and Ⓐ starts it.
const menuPads = createPads(2);
let menuRepeat = 0, menuLast = 0;
(function pollMenuPads(now) {
  requestAnimationFrame(pollMenuPads);
  const dt = Math.min(0.1, (now - menuLast) / 1000 || 0); menuLast = now;
  const states = menuPads(); // read every frame, so a press made elsewhere is not seen as new here
  if ($("games-menu-view").hidden || $("games-menu").offsetParent === null || !document.hasFocus() || document.activeElement !== $("games-menu")) return;
  leadPressed(states);
  for (const s of states) if (s.pressed("a") || s.pressed("start")) { launchGame(menuGames[gameSelected]); return; }
  const held = (n) => states.some((s) => s.held[n]), dir = held("right") ? "ArrowRight" : held("left") ? "ArrowLeft" : held("down") ? "ArrowDown" : held("up") ? "ArrowUp" : null;
  if (!dir) { menuRepeat = 0; return; }
  if (states.some((s) => ["up", "down", "left", "right"].some((n) => s.pressed(n)))) menuRepeat = 0.35;
  else if ((menuRepeat -= dt) > 0) return;
  else menuRepeat = 0.12;
  moveGameSelection(dir);
})(performance.now());
// ---- Controllers: the whole app ---------------------------------------------------------------------------
// Either controller runs the app, as the keyboard does:
//   Browsing  D-pad / left stick move · Ⓐ open · Ⓑ back (and to the menu) · Ⓧ favorite · Ⓨ search
//             L1 / R1 previous / next section · ⋯ next list (All, Recently watched, Favorites) · ☰ play / pause what is playing
//   Watching  ← → back / forward 10 s · Ⓐ or ☰ play / pause · Ⓑ back · Ⓧ favorite · Ⓨ audio & subtitles · ⋯ expand
//   Dialogs   D-pad moves between controls · Ⓐ press · Ⓑ close
// Games (and the focused games list) read the controllers themselves; Start + Select together leave a game.
// Browsers don't let a controller press
// switch the page to full screen, so ⋯ expands the player in the window instead.
const appPads = createPads(2);
const FOCUSABLE = "button:not([disabled]), a[href], input:not([disabled]):not([type=hidden]), select:not([disabled]), textarea, [tabindex]:not([tabindex='-1'])";
let appDir = null, appRepeatAt = 0, appLast = 0;
function sendKey(key, target = document.activeElement || document.body) {
  const e = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
  target.dispatchEvent(e); return e.defaultPrevented;
}
// Moves focus to the nearest control in a direction (for buttons, which have no arrow keys of their own).
function moveFocus(dir, root = document) {
  const from = document.activeElement, r = from && from !== document.body ? from.getBoundingClientRect() : null;
  if (!r) { (root.querySelector?.(FOCUSABLE) ?? null)?.focus(); return; }
  const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
  let best = null, bestScore = Infinity;
  for (const el of root.querySelectorAll(FOCUSABLE)) {
    if (el === from || el.closest("[hidden]") || !el.getClientRects().length) continue;
    const b = el.getBoundingClientRect(), x = b.left + b.width / 2, y = b.top + b.height / 2;
    const along = dir === "ArrowRight" ? x - cx : dir === "ArrowLeft" ? cx - x : dir === "ArrowDown" ? y - cy : cy - y;
    if (along <= 4) continue;
    const across = dir === "ArrowRight" || dir === "ArrowLeft" ? Math.abs(y - cy) : Math.abs(x - cx);
    const score = along + across * 2;
    if (score < bestScore) { bestScore = score; best = el; }
  }
  best?.focus(); best?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
}
// Ⓐ: what Enter does where focus is; a button, link or tick box with nothing listening for Enter is pressed.
function padActivate() {
  const el = document.activeElement;
  if (!el || el === document.body) { focusContent(); return; }
  if (sendKey("Enter", el)) return;
  if (el.matches("button, a[href], summary, input[type=checkbox], input[type=radio], [role=button], [role=option]")) el.click();
  else if (el.tagName === "SELECT") el.showPicker?.();
}
// Ⓑ: close what is open, else the player goes back to the library, else focus goes to the section menu.
function padBack() {
  if (!$("playback").hidden) { if (document.body.classList.contains("expanded")) setExpanded(false); else showLibrary(); return; }
  if (details.visible) { details.episodesOpen ? details.closeEpisodes() : detailsBack(); return; }
  if (inNews && !$("library-view").hidden) { exitNews(); return; }
  if (document.activeElement === search && search.value) { search.value = ""; applyFilters(); return; }
  focusMenu();
}
/** Up from the cards goes to the lists (All, Recently watched, Favorites), where there are any. */
function focusLists() { const list = $("toggles").querySelector(".active"); list?.focus(); return !!list; }
// ⋯ in the library: the next list (All, Recently watched, Favorites; or the kinds in Favorites).
function nextList() {
  if (details.visible || $("library-view").hidden) return;
  const count = shelvesVisible() ? toggleDefs.shelves.length : view === "Favorites" ? toggleDefs.favorites.length : 0; if (!count) return;
  const buttons = [...$("toggles").children].slice(0, count);
  buttons[(buttons.findIndex((b) => b.classList.contains("active")) + 1) % count].click();
}
function stepSection(by) {
  const order = [...navButtons.keys()].filter((n) => n !== "Settings" && navButtons.get(n).offsetParent !== null);
  const at = order.indexOf(view); if (at < 0) return;
  navButtons.get(order[(at + by + order.length) % order.length]).click();
  focusContent();
}
(function pollAppPads(now) {
  requestAnimationFrame(pollAppPads);
  const states = appPads(); // read every frame, so a press made while away is not seen as new later
  const pressed = (n) => states.some((s) => s.pressed(n)), held = (n) => states.some((s) => s.held[n]);
  if (!document.hasFocus()) { appDir = null; return; }
  // In a game, which reads the controllers itself, Start and Select together leave it, and Start with L1 or R1
  // moves to the previous or next section.
  if (!$("game-view").hidden && !$("games-view").hidden) {
    appDir = null;
    if (held("start") && held("select") && (pressed("start") || pressed("select"))) showGamesMenu();
    else if (held("start") && (pressed("l1") || pressed("r1"))) stepSection(pressed("l1") ? -1 : 1);
    return;
  }
  leadPressed(states); // whoever goes on to start a game is its player 1
  // One direction at a time, repeating while held.
  const dirNow = held("up") ? "ArrowUp" : held("down") ? "ArrowDown" : held("left") ? "ArrowLeft" : held("right") ? "ArrowRight" : null;
  let step = null;
  if (dirNow && dirNow !== appDir) { step = dirNow; appRepeatAt = now + 380; }
  else if (dirNow && now >= appRepeatAt) { step = dirNow; appRepeatAt = now + 110; }
  appDir = dirNow;
  const modal = $("modal-root");
  if (modal.childElementCount) {
    if (step) { const inList = document.activeElement?.matches?.("[role=listbox], [role=listbox] *, select"); if (!(inList && sendKey(step))) moveFocus(step, modal); }
    if (pressed("a")) padActivate();
    if (pressed("b")) sendKey("Escape");
    return;
  }
  const playing = !$("playback").hidden;
  // L2 pops out what is playing, or turns the newest small window's sound on or off; R2 brings it back.
  if (pressed("l2") && playing && current) { popOut(); focusContent(); return; }
  if (pressed("l2") && pips.length) { pips.at(-1).muted = !pips.at(-1).muted; return; }
  if (pressed("r2") && pips.length) { bringBack(pips.at(-1)); return; }
  if (playing) {
    if (!$("tracks-menu").hidden) {
      if (step === "ArrowUp" || step === "ArrowDown") sendKey(step);
      if (pressed("a")) padActivate();
      if (pressed("b") || pressed("y")) closeTracks();
      return;
    }
    if (pressed("y")) { openTracks(); return; }
    if (pressed("b")) { padBack(); return; }
    // Paused on an episode, ↓ picks the next-episode button and ↑ leaves it.
    if (canSkipToNext() && step === "ArrowDown") { pauseNext.focus(); return; }
    if (canSkipToNext() && step === "ArrowUp") { pauseNext.blur(); return; }
    if (pressed("a") && canSkipToNext() && document.activeElement === pauseNext) { skipToNextEpisode(); return; }
    if (pressed("a") || pressed("start")) { togglePlay(); return; }
    if (pressed("select")) { setExpanded(!document.body.classList.contains("expanded")); return; }
    if (pressed("x")) { $("player-favorite").click(); return; }
    if ((step === "ArrowLeft" || step === "ArrowRight")) skipBy(step === "ArrowRight" ? 10 : -10);
    return;
  }
  if (pressed("l1")) { stepSection(-1); return; }
  if (pressed("r1")) { stepSection(1); return; }
  if (pressed("b")) { padBack(); return; }
  if (pressed("start") && current) { player.togglePause(); return; }
  if (document.activeElement === $("games-menu") && !$("games-menu-view").hidden) return; // the games list reads the controller itself
  if (step) {
    const el = document.activeElement;
    if (!el || el === document.body) focusContent();
    else if (!sendKey(step, el) && !(step === "ArrowUp" && grid.el.contains(el) && focusLists())) moveFocus(step);
  }
  if (pressed("a")) padActivate();
  if (pressed("x")) { if (details.visible) details.favorite?.click(); else sendKey("f"); }
  if (pressed("select")) nextList();
  if (pressed("y")) { search.focus(); search.select(); }
})(performance.now());
// A game with a page of its own (Still Life, Headcount, Rebound, Showdown and Dead Mile, in 3D) runs in a frame; it reports scores and asks to go back by message.
function launchGame(info) {
  $("games-menu-view").hidden = true; $("game-view").hidden = false;
  $("game-title").textContent = info.title; $("game-help").textContent = info.help;
  const frame = $("game-frame"), framed = !!info.page;
  // On a touch screen a game takes over the whole page (css: body.gaming). The console page keeps the bar with Back in it.
  document.body.classList.add("gaming"); $("game-view").classList.toggle("console", !!info.page?.includes("nintendo"));
  $("game-canvas").hidden = framed; frame.hidden = !framed; $("touch-controls").hidden = framed;
  if (framed) {
    games.stop(); pageGame = info;
    const accent = (theme.colors.accent ?? [0, 242, 254]).map((v) => Math.round(v).toString(16).padStart(2, "0")).join("");
    frame.src = `${info.page}${info.page.includes("?") ? "&" : "?"}accent=${accent}&best=${best(info.title)}`;
    frame.addEventListener("load", () => frame.contentWindow?.focus(), { once: true });
  } else games.start(info, $("touch-controls"));
  pushLayer("game");
}
function showGamesMenu() {
  closeLayer("game"); games.stop(); document.body.classList.remove("gaming"); if (document.fullscreenElement === $("game-view")) document.exitFullscreen();
  if (pageGame) { pageGame = null; $("game-frame").src = "about:blank"; $("game-frame").hidden = true; }
  $("game-view").hidden = true; $("games-menu-view").hidden = false; renderGamesMenu(); $("games-menu").focus();
}
addEventListener("message", (e) => {
  if (e.origin !== location.origin || e.source !== $("game-frame").contentWindow || !["still-life", "headcount", "rebound", "showdown", "dead-mile", "minesweeper", "nintendo"].includes(e.data?.source) || !pageGame) return;
  if (e.data.type === "back") showGamesMenu();
  else if (e.data.type === "score" && Number.isFinite(e.data.score)) submit(pageGame.title, Math.round(e.data.score));
});
$("game-back").addEventListener("click", showGamesMenu);
// Full screen, turned sideways where the phone allows it (an iPhone allows neither).
$("game-full").hidden = !document.fullscreenEnabled || !matchMedia("(pointer: coarse)").matches;
$("game-full").addEventListener("click", async () => {
  if (document.fullscreenElement) { document.exitFullscreen(); return; }
  try { await $("game-view").requestFullscreen(); if (!/Headcount|Dead Mile|Stackfall|Minesweeper/.test($("game-title").textContent)) await screen.orientation?.lock?.("landscape"); } catch { /* not allowed here */ }
  (pageGame ? $("game-frame").contentWindow : $("game-canvas"))?.focus();
});

// ---- Back button ----------------------------------------------------------------------------------------
// The player, a details page, the episode list, a game and the News folder each add a browser history entry,
// so the phone's (or browser's) Back button closes them one at a time instead of leaving the app.
// (`history` in this file is the watch history, hence window.history.)
const layers = [];
let pendingBack = 0, ignorePops = 0, handlingPop = false;
function pushLayer(name) {
  if (handlingPop) return;
  layers.push(name);
  window.history.pushState({ streamLayer: layers.length }, "");
}
/** A layer closed from the page itself: drop its history entry (and any above it) without acting on the pop. */
function closeLayer(name) {
  if (handlingPop) return;
  const i = layers.lastIndexOf(name);
  if (i < 0) return;
  if (!pendingBack) queueMicrotask(() => { const n = pendingBack; pendingBack = 0; ignorePops++; window.history.go(-n); });
  pendingBack += layers.length - i;
  layers.length = i;
}
addEventListener("popstate", () => {
  if (ignorePops) { ignorePops--; return; }
  const name = layers.pop();
  if (!name) return;
  handlingPop = true;
  let reopen = false;
  try {
    if (name === "player") showLibrary();
    else if (name === "episodes") details.closeEpisodes();
    // Back from a page that was opened from another details page returns to that one.
    else if (name === "details") { reopen = detailsHistory.length > 0; detailsBack(); }
    else if (name === "game") showGamesMenu();
    else if (name === "news") exitNews();
  } finally { handlingPop = false; }
  if (reopen) pushLayer("details");
});
details.onEpisodes = (open) => open ? pushLayer("episodes") : closeLayer("episodes");

// ---- Keyboard -------------------------------------------------------------------------------------------
function focusMenu() { navButtons.get(view)?.focus(); }
function focusContent() {
  if (!$("games-view").hidden) (pageGame ? $("game-frame").contentWindow : games.game ? $("game-canvas") : $("games-menu")).focus();
  else if (!$("youtube-view").hidden) $("youtube-input").focus();
  else if (!$("music-view").hidden) $("music-frame").contentWindow?.focus();
  else if (details.visible) details.root.querySelector("button")?.focus();
  else grid.el.focus();
}
let debounce = 0;
search.addEventListener("input", () => { clearTimeout(debounce); debounce = setTimeout(() => { applyFilters(); if (view === "Radio") searchRadio(); }, 180); });
search.addEventListener("keydown", (e) => {
  if (e.key === "ArrowDown") { e.preventDefault(); grid.el.focus(); }
  else if (e.key === "ArrowLeft" && search.selectionStart === 0 && search.selectionEnd === 0) { e.preventDefault(); focusMenu(); }
});
$("nav").addEventListener("keydown", (e) => {
  const buttons = [...navButtons.values()], i = buttons.indexOf(document.activeElement);
  if (i < 0) return;
  if (e.key === "ArrowDown" || e.key === "ArrowUp") buttons[Math.max(0, Math.min(buttons.length - 1, i + (e.key === "ArrowDown" ? 1 : -1)))].focus();
  else if (e.key === "ArrowRight") focusContent();
  else return;
  e.preventDefault();
});
document.addEventListener("keydown", (e) => {
  if (document.getElementById("modal-root").childElementCount) return;
  const typing = e.target.matches?.("input[type=text], input[type=search], input[type=url], input[type=password], textarea");
  const playing = !$("playback").hidden;
  if (e.key === "F11" && current) { e.preventDefault(); toggleFullscreen(); return; }
  if (e.key === " " && playing && !typing && e.target.tagName !== "BUTTON") { e.preventDefault(); if (!e.repeat) togglePlay(); return; }
  if (playing && !typing && current && current.kind !== "Radio" && current.kind !== "YouTube" && !e.repeat && !e.ctrlKey && !e.metaKey && !e.altKey) {
    if (e.key === "s" || e.key === "S") { toggleSubtitles(); return; }
    if (e.key === "a" || e.key === "A") { nextAudio(); return; }
  }
  if (playing && !typing && canSkipToNext() && (e.key === "n" || e.key === "N") && !e.repeat && !e.ctrlKey && !e.metaKey && !e.altKey) { skipToNextEpisode(); return; }
  if (playing && !typing && current && (e.key === "p" || e.key === "P") && !e.repeat && !e.ctrlKey && !e.metaKey && !e.altKey) { popOut(); return; }
  if (e.key !== "Escape" || typing && e.target !== search) return;
  if ((games.game || pageGame) && !$("game-view").hidden) { showGamesMenu(); return; }
  if (playing) { if (document.body.classList.contains("expanded")) setExpanded(false); return; }
  if (details.visible) { details.episodesOpen ? details.closeEpisodes() : detailsBack(); return; }
  if (inNews && !$("library-view").hidden) exitNews();
});

// ---- Responsive -----------------------------------------------------------------------------------------
// A small window during playback hides the sidebar and the extra player controls.
function updateResponsive() {
  const playing = !$("playback").hidden;
  document.body.classList.toggle("compact-player", playing && (innerWidth < 1000 || innerHeight < 640));
}
addEventListener("resize", updateResponsive);

// ---- Start ----------------------------------------------------------------------------------------------
switchView("Live TV");
// The loading splash (in index.html) has covered the page until now.
{ const splash = $("splash"); if (splash) { splash.classList.add("done"); setTimeout(() => splash.remove(), 450); } }
loadLanguageIndex();
hasServer().then(async (ok) => {
  // First run in this browser: bring over the desktop app's playlists, favorites, history and API keys.
  if (ok && canImportDesktop() && await importOnFirstRun()) { reloadAfterImport(); return; }
  server = ok; grid.server = ok; player.server = ok;
  if (!ok) setStatus("Static mode: streams without cross-origin access may not play • run STREAM.Web for full playback");
  loadNews();
  return loadPlaylists();
});
