// The consoles' tiles in Games: plays the console and arcade games in the PC's own Games folder
// (STREAM/RomLibrary.cs lists them). The emulators are RetroArch's (see vendor/README.md), started by engine.js;
// systems.js has what differs between the consoles. With ?system=all the page shows the consoles to choose from, and
// opens itself again for the one chosen. It is shared: in the desktop app (WebGameHost) the app lists the games and
// serves the folder; in the web app its server does (/api/roms).
// Progress is kept in this browser: where you left off, one save of your own per game, and the games' battery saves.
import { createPads, leadPressed, setLead } from "../shared/pads.js";
import { start } from "./engine.js";
import { SYSTEMS } from "./systems.js";

const $ = (id) => document.getElementById(id);
const app = window.chrome?.webview;
const post = (msg) => { if (app) app.postMessage(msg); else if (parent !== window) parent.postMessage({ source: "nintendo", ...msg }, location.origin); };
const query = new URLSearchParams(location.search), accent = query.get("accent") || "";
const choosing = query.get("system") === "all", system = SYSTEMS[query.get("system")] ? query.get("system") : "nes", SYSTEM = SYSTEMS[system];
const chosen = query.has("from"); // opened from the consoles: Back returns there
document.title = choosing ? "All Consoles" : SYSTEM.title; document.body.classList.add(choosing ? "choosing" : system);
/** This page again, for another console. In place, so the browser's own Back still leaves it in one step. */
function open(id, extra = {}) {
  const to = new URL(location.href); to.searchParams.set("system", id); for (const k of ["from", "last", "play"]) to.searchParams.delete(k);
  for (const k in extra) to.searchParams.set(k, extra[k]);
  location.replace(to);
}
// PSP games need a page of their own in a browser (see STREAM.Web/Program.cs); it returns to STREAM's first page.
const alone = !app && parent === window;
function back() {
  if (!choosing && chosen) { if (alone) location.replace("/"); else open("all", { last: system }); } else if (alone) location.replace("/"); else post({ type: "back" });
}
if (/^[0-9a-f]{6}$/i.test(accent)) document.documentElement.style.setProperty("--accent", "#" + accent);

// ---- What the emulator sees of the browser -----------------------------------------------------------------
// The controllers are read here (pads.js) and pressed for it, so it must not read them itself as well.
const realPads = navigator.getGamepads?.bind(navigator);
let readingPads = false;
navigator.getGamepads = () => (readingPads && realPads ? realPads() : []);
const poll = createPads(2);
const readPads = () => { readingPads = true; try { return poll(); } finally { readingPads = false; } };

// It draws one frame of the game per animation frame, so a 120 or 144 Hz screen would play at double speed, and a
// European SNES game (50 a second) too fast on any: hand it frames at the game's own rate at most.
const nextFrame = window.requestAnimationFrame.bind(window);
let FRAME = 1000 / 60, due = 0, drawn = -1;
window.requestAnimationFrame = (callback) => nextFrame(function tick(time) {
  if (time !== drawn) { // everything waiting for the same frame gets it
    if (time < due - 2) { nextFrame(tick); return; }
    due = Math.max(due + FRAME, time - FRAME); drawn = time;
  }
  callback(time);
});

// Its sound goes through a volume of ours, for Sound: off.
let muted = localStorage.getItem("nes-muted") === "1", context = null, volume = null;
window.AudioContext = class extends window.AudioContext {
  constructor(...args) {
    super(...args);
    const gain = this.createGain(); gain.gain.value = muted ? 0 : 1; gain.connect(this.destination);
    Object.defineProperty(this, "destination", { value: gain });
    context = this; volume = gain;
  }
};
const wakeSound = () => { if (context?.state === "suspended") context.resume().catch(() => {}); };
for (const name of ["pointerdown", "keydown"]) addEventListener(name, wakeSound, true);

// ---- Saved progress ----------------------------------------------------------------------------------------
// Keys: "<game>|auto" and "<game>|save" ({ state, at }), "<game>|battery", and "<game>|shot" (a picture of where you were).
const db = new Promise((resolve, reject) => {
  const open = indexedDB.open("stream-nes", 1);
  open.onupgradeneeded = () => open.result.createObjectStore("saves");
  open.onsuccess = () => resolve(open.result); open.onerror = () => reject(open.error);
});
async function store(mode, action) {
  const tx = (await db).transaction("saves", mode), request = action(tx.objectStore("saves"));
  return new Promise((resolve, reject) => {
    if (mode === "readonly") request.onsuccess = () => resolve(request.result); else tx.oncomplete = () => resolve();
    tx.onerror = tx.onabort = () => reject(tx.error);
  });
}
const load = (key) => store("readonly", (s) => s.get(key)).catch(() => undefined);
const save = (key, value) => store("readwrite", (s) => s.put(value, key));
const readList = (name) => { try { const v = JSON.parse(localStorage.getItem(name)); return Array.isArray(v) ? v : []; } catch { return []; } };
// Games are known by their path from the console's folder on ("nes/…"), so their progress survives a moved collection.
let favorites = readList(system + "-favorites"), recent = readList(system + "-recent");

// ---- The library -------------------------------------------------------------------------------------------
let games = [], shown = [], selected = 0, tab = "all", urlOf = (file) => "/api/roms/file?path=" + encodeURIComponent(file);
const shots = new Map(); // object URLs of the pictures kept above
const TABS = [["all", "All"], ["recent", "Recent"], ["favorites", "★ Favorites"]]; // and the folders inside the console's own
let everything = []; // what All shows: not the copies in inner folders of games it has already

async function loadLibrary(system) {
  if (app) {
    const reply = await new Promise((resolve) => {
      app.addEventListener("message", function listen(e) { if (e.data?.type === "library") { app.removeEventListener("message", listen); resolve(e.data); } });
      post({ type: "library", system });
    });
    urlOf = (file) => reply.base + file.split("/").map(encodeURIComponent).join("/");
    return reply;
  }
  const response = await fetch("/api/roms/list?system=" + system);
  if (!response.ok) throw new Error("list " + response.status);
  return response.json();
}

function card(game, index) {
  const el = document.createElement("button"); el.className = "card";
  const art = document.createElement("span"); art.className = "art";
  const cart = document.createElement("span"); cart.className = "cart";
  let hue = 0; for (const c of game.name) hue = (hue * 31 + c.charCodeAt(0)) % 360;
  cart.style.setProperty("--hue", hue);
  const label = document.createElement("b"); label.textContent = game.name.split(/[^\p{L}\p{N}]+/u).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join("") || "♦";
  cart.append(label); art.append(cart);
  const picture = shots.get(game.id) ?? (game.art ? urlOf(game.art) : "");
  if (picture) { const img = new Image(); img.alt = ""; img.loading = "lazy"; img.onload = () => cart.remove(); img.onerror = () => img.remove(); img.src = picture; art.append(img); }
  const name = document.createElement("span"); name.className = "name"; name.textContent = game.name;
  el.append(art, name);
  if (favorites.includes(game.id)) { const star = document.createElement("span"); star.className = "star"; star.textContent = "★"; el.append(star); }
  el.addEventListener("click", () => { selected = index; openGame(game); });
  el.addEventListener("focus", () => { selected = index; });
  el.addEventListener("contextmenu", (e) => { e.preventDefault(); selected = index; toggleFavorite(); });
  return el;
}
// A console to choose: its name over the pictures of a few of its games.
function consoleCard(shelf, index) {
  const info = SYSTEMS[shelf.id], el = document.createElement("button"); el.className = "card console";
  const art = document.createElement("span"); art.className = "art"; art.style.setProperty("--hue", (index * 47 + 200) % 360);
  for (const picture of shelf.art) { const img = new Image(); img.alt = ""; img.loading = "lazy"; img.onerror = () => img.remove(); img.src = urlOf(picture); art.append(img); }
  const title = document.createElement("b"); title.textContent = info.title; art.append(title);
  const name = document.createElement("span"); name.className = "name"; name.textContent = `${info.year}  ·  ${shelf.count === 1 ? "1 game" : shelf.count.toLocaleString() + " games"}`;
  el.append(art, name);
  el.addEventListener("click", () => { selected = index; openGame(shelf); });
  el.addEventListener("focus", () => { selected = index; });
  return el;
}
function render(focus = true) {
  if (choosing) {
    const words = $("search").value.trim().toLowerCase().split(/\s+/).filter(Boolean);
    shown = games.filter((s) => words.every((w) => (SYSTEMS[s.id].title + " " + SYSTEMS[s.id].console).toLowerCase().includes(w)));
    selected = Math.max(0, Math.min(selected, shown.length - 1));
    $("grid").replaceChildren(...shown.map(consoleCard)); $("grid").hidden = !shown.length; $("empty").hidden = !!shown.length;
    $("empty").textContent = games.length ? "No console matches that search." : "No games were found. Put them in the Games folder of your Windows user folder, in a folder for each console (nes, snes, gba, psx, mame…), then open All Consoles again.";
    $("count").textContent = games.reduce((n, s) => n + s.count, 0).toLocaleString() + " games";
    if (focus) focusCard();
    return;
  }
  const words = $("search").value.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const list = tab === "recent" ? recent.map((f) => games.find((g) => g.id === f)).filter(Boolean) : tab === "favorites" ? games.filter((g) => favorites.includes(g.id)) : tab === "all" ? everything : games.filter((g) => "/" + g.group === tab);
  shown = list.filter((g) => { const n = g.name.toLowerCase(); return words.every((w) => n.includes(w)); });
  selected = Math.max(0, Math.min(selected, shown.length - 1));
  $("tabs").replaceChildren(...TABS.map(([id, label]) => {
    const b = document.createElement("button"); b.textContent = label; b.setAttribute("aria-pressed", id === tab);
    b.addEventListener("click", () => showTab(id)); return b;
  }));
  $("grid").replaceChildren(...shown.map(card)); $("grid").hidden = !shown.length; $("empty").hidden = !!shown.length;
  if (!shown.length) $("empty").textContent = !games.length ? `No ${SYSTEM.console} games were found. Put them in a folder named ${system} in the Games folder of your Windows user folder, then open ${SYSTEM.title} again.`
    : words.length ? "No games match that search." : tab === "recent" ? "Games you play appear here." : `No favorites yet. Press ${names().favorite} on a game, or right-click it.`;
  $("count").textContent = shown.length === 1 ? "1 game" : shown.length + " games";
  if (focus) { if (shown.length) focusCard(); else focusTabs(); }
}
// The buttons above the games: back to the consoles, and the lists (All, Recent, Favorites). Up from the first row reaches them.
const headerButtons = () => (choosing ? [] : [$("home"), ...$("tabs").children].filter((b) => !b.hidden));
const inHeader = () => headerButtons().includes(document.activeElement);
function focusTabs() { if (!choosing && !$("library").hidden) $("tabs").querySelector("[aria-pressed=true]")?.focus(); }
function showTab(id) { tab = id; selected = 0; render(); }
function focusCard() { const el = $("grid").children[selected]; if (el && !$("library").hidden) { el.focus({ preventScroll: true }); el.scrollIntoView({ block: "nearest" }); } }
function columns() { const c = $("grid").children; let n = 1; while (n < c.length && c[n].offsetTop === c[0].offsetTop) n++; return n; }
function move(dir) {
  if (inHeader()) {
    if (dir === "down") focusCard();
    else if (dir !== "up") { const all = headerButtons(); all[all.indexOf(document.activeElement) + (dir === "left" ? -1 : 1)]?.focus(); }
    return;
  }
  if (!shown.length) { if (dir === "up") focusTabs(); return; }
  const by = dir === "left" ? -1 : dir === "right" ? 1 : dir === "up" ? -columns() : columns();
  if (dir === "up" && selected + by < 0) { focusTabs(); return; }
  selected = Math.max(0, Math.min(shown.length - 1, selected + by)); focusCard();
}
const letterOf = (g) => { if (choosing) return g.id; const c = (g.name[0] ?? "").toUpperCase(); return c >= "A" && c <= "Z" ? c : "#"; };
function jumpLetter(by) {
  if (!shown.length) return;
  const here = letterOf(shown[selected]);
  let i = selected;
  while (i >= 0 && i < shown.length && letterOf(shown[i]) === here) i += by;
  if (i < 0 || i >= shown.length) return;
  if (by < 0) { const l = letterOf(shown[i]); while (i > 0 && letterOf(shown[i - 1]) === l) i--; } // to the first of that letter
  selected = i; focusCard();
}
const favoriteItem = (game, then) => [favorites.includes(game.id) ? "★ Remove from favorites" : "☆ Add to favorites", () => { then?.(); toggleFavorite(game); }];
function toggleFavorite(game = shown[selected]) {
  if (!game || choosing) return;
  const had = favorites.includes(game.id);
  favorites = had ? favorites.filter((f) => f !== game.id) : [...favorites, game.id];
  localStorage.setItem(system + "-favorites", JSON.stringify(favorites)); render(); toast(had ? "Removed from favorites" : "Added to favorites");
}

// ---- Playing -----------------------------------------------------------------------------------------------
let now = null; // the game being played: { game, emulator, down: [Set, Set], timer }
let busy = false;

async function openGame(game) {
  if (busy || now) return;
  if (choosing) { busy = true; open(game.id, { from: "all" }); return; }
  busy = true;
  const auto = await load(game.id + "|auto");
  busy = false;
  if (!auto) { play(game); return; }
  showMenu(game.name, "You were playing this " + ago(auto.at) + ".", [
    ["Continue", () => play(game, auto.state)], ["Start over", () => play(game)], favoriteItem(game), ["Back to the games", () => {}]], () => focusCard());
}
function ago(at) {
  const m = Math.round((Date.now() - at) / 60000);
  return m < 2 ? "a moment ago" : m < 60 ? m + " minutes ago" : m < 120 ? "an hour ago" : m < 1440 ? Math.round(m / 60) + " hours ago" : "on " + new Date(at).toLocaleDateString();
}

// Player 1 is the controller that opened the game; opened with the mouse or the keyboard, the first one pressed in it.
let padAt = -Infinity, unclaimed = false;
async function play(game, state) {
  if (busy || now) return;
  unclaimed = performance.now() - padAt > 1500;
  busy = true;
  $("library").hidden = true; $("play").hidden = false; hint("Loading " + game.name + "…", 0);
  const canvas = document.createElement("canvas"); canvas.tabIndex = 0; canvas.setAttribute("aria-label", game.name); $("screen").replaceChildren(canvas);
  canvas.addEventListener("webglcontextlost", () => recover(canvas));
  if (SYSTEM.threads && typeof SharedArrayBuffer === "undefined") {
    busy = false; closePlay();
    if (!alone && isSecureContext) { const to = new URL(location.href); to.searchParams.set("play", game.id); parent.location.href = to; return; }
    toast(SYSTEM.console + " games play in the desktop app, or in a browser on the PC itself."); return;
  }
  let emulator = null;
  try {
    const response = await fetch(urlOf(game.file));
    if (!response.ok) throw new Error("The game's file couldn't be read.");
    const { files, system: parts, fps, settings } = await SYSTEM.read(new Uint8Array(await response.arrayBuffer()), game, { titles, urlOf });
    emulator = await start({ canvas, core: game.core ?? SYSTEM.core, files, system: parts, state, battery: await load(game.id + "|battery"), settings: { ...SYSTEM.settings, ...settings }, memory: SYSTEM.memory, keys: SYSTEM.keys });
    FRAME = 1000 / (fps ?? (emulator.fps || SYSTEM.fps));
    emulator.resize({ width: $("screen").clientWidth, height: $("screen").clientHeight });
    // A big console's snapshot holds it up for a moment, so it is kept less often.
    now = { game, emulator, down: [new Set(), new Set()], timer: setInterval(() => { if (!paused()) keep(); }, SYSTEM.big ? 300000 : 60000), choose: SYSTEM.choose && !state };
    wakeSound(); canvas.focus(); if (SYSTEM.typing) emulator.typing?.(true);
    recent = [game.id, ...recent.filter((f) => f !== game.id)].slice(0, 60); localStorage.setItem(system + "-recent", JSON.stringify(recent));
    hint(document.body.classList.contains("touch") ? "" : layout(readPads()[0]).hint, 7000);
  } catch (error) {
    console.error(error);
    try { emulator?.exit(); } catch { /* it never started */ }
    context?.close().catch(() => {}); context = volume = null;
    // Arcade collections are made for one emulator or another: what one can't start the other often can.
    if (SYSTEM.other && !game.core) { game.core = SYSTEM.other; busy = false; return await play(game); }
    delete game.core; closePlay(); toast("“" + game.name + "” couldn't be started." + (SYSTEM.arcade ? " Its files are for another emulator." : ""));
  } finally { busy = false; }
}
// The browser's graphics restarted (resizing the window does that on some PCs). The emulator can't draw any more,
// but the game itself is still in memory: start it again from this very moment.
async function recover(canvas) {
  const playing = now; if (!playing || $("screen").firstChild !== canvas) return;
  const { game, emulator } = playing;
  clearInterval(playing.timer); now = null; busy = true; closeMenu();
  let state, mine;
  try {
    emulator.resume();
    mine = await Promise.race([emulator.saveState(), new Promise((r) => setTimeout(r, 3000))]);
    state = mine?.state;
    if (state) { await save(game.id + "|auto", { state, at: Date.now() }); await keepBattery(playing); }
  } catch (e) { console.error(e); }
  state ??= (await load(game.id + "|auto"))?.state;
  try { emulator.exit(); } catch (e) { console.error(e); }
  context?.close().catch(() => {}); context = volume = null;
  busy = false;
  await play(game, state);
}
const paused = () => !$("veil").hidden;

// Remembers where the game is: for Continue, its picture in the list, and its own battery save.
async function keepBattery({ game, emulator }) { const battery = await emulator.saveBattery(); if (battery?.size) await save(game.id + "|battery", battery); }
let keeping = null;
function keep() {
  const playing = now; if (!playing) return Promise.resolve();
  return keeping ??= (async () => {
    const file = playing.game.id;
    try {
      await keepBattery(playing);
      const { state, thumbnail } = await playing.emulator.saveState();
      await save(file + "|auto", { state, at: Date.now() });
      if (thumbnail) { await save(file + "|shot", thumbnail); setShot(file, thumbnail); }
    } catch (error) { console.error(error); } finally { keeping = null; }
  })();
}
function setShot(file, blob) { if (shots.has(file)) URL.revokeObjectURL(shots.get(file)); shots.set(file, URL.createObjectURL(blob)); }

function press(player, button, on) {
  const down = now.down[player]; if (down.has(button) === on) return;
  if (on) down.add(button); else down.delete(button);
  now.emulator.press(player, button, on);
}
function releaseAll() { if (!now) return; now.down.forEach((down, p) => { for (const b of [...down]) press(p, b, false); }); typed.clear(); now.point?.up(); if (SYSTEM.sticks) for (const p of [0, 1]) for (const s of [0, 1]) now.emulator.stick(p, s, 0, 0); }

// Emulators that don't read the keyboard themselves are given it here: a key is a button ("b") or a stick's way ("lx-").
const typed = new Set();
if (SYSTEM.keyboard) for (const type of ["keydown", "keyup"]) addEventListener(type, (e) => {
  const key = SYSTEM.keyboard[e.code]; if (!key || !now || paused() || busy) return;
  e.preventDefault(); if (type === "keydown") typed.add(key); else typed.delete(key);
});
// An N64 controller has its own buttons in N64 games.
const layout = (s) => (s?.held.n64 && SYSTEM.n64pad) || SYSTEM;
let entered = false;
addEventListener("keydown", (e) => { if (e.key === "Enter" && now?.choose === true && !paused()) entered = true; });
const typedStick = (axis) => (typed.has(axis + "+") ? 1 : 0) - (typed.has(axis + "-") ? 1 : 0);
function sendSticks(s, p) {
  const key = p === 0 ? typedStick : () => 0, c = layout(s).right ?? {};
  let rx = s.held.rx || key("rx"), ry = s.held.ry || key("ry");
  for (const b in c) if (s.held[b]) { rx = c[b][0] || rx; ry = c[b][1] || ry; }
  const all = [s.held.lx || key("lx"), s.held.ly || key("ly"), rx, ry], was = (now.sticks ??= [])[p];
  if (was?.every((v, i) => v === all[i])) return;
  now.sticks[p] = all; now.emulator.stick(p, 0, all[0], all[1]); now.emulator.stick(p, 1, all[2], all[3]);
}
// The DS's touch screen from a controller: the right stick moves a pointer over the game and R2 touches.
function pointer(canvas) {
  const dot = document.createElement("i"); dot.id = "dot"; dot.hidden = true; $("screen").append(dot);
  let x = 0.5, y = 0.75, down = false;
  const send = (type) => { const box = canvas.getBoundingClientRect(); canvas.dispatchEvent(new MouseEvent(type, { bubbles: true, clientX: box.left + x * box.width, clientY: box.top + y * box.height, button: 0, buttons: down ? 1 : 0 })); };
  return {
    read({ held }) {
      if (held.rx || held.ry) { x = Math.min(1, Math.max(0, x + held.rx * 0.012)); y = Math.min(1, Math.max(0, y + held.ry * 0.016)); dot.hidden = false; dot.style.left = x * 100 + "%"; dot.style.top = y * 100 + "%"; send("mousemove"); }
      if (!!held.r2 !== down) { down = !down; send("mousemove"); send(down ? "mousedown" : "mouseup"); }
    },
    up() { if (down) { down = false; send("mouseup"); } },
  };
}

async function openGameMenu() {
  if (!now || paused() || busy) return;
  const { game, emulator } = now;
  busy = true; releaseAll(); hint("");
  if (keeping) await keeping;
  emulator.pause();
  const mine = await load(game.id + "|save");
  busy = false;
  const others = readPads(), resume = () => { emulator.resume(); wakeSound(); $("screen").firstChild?.focus(); };
  showMenu(game.name, mine ? "Your save is from " + new Date(mine.at).toLocaleString([], { dateStyle: "medium", timeStyle: "short" }) + "." : "STREAM remembers where you leave off; Save here keeps a spot of your own.", [
    ["Resume", resume],
    ["Save here", async () => { resume(); if (keeping) await keeping; try { const { state } = await emulator.saveState(); await save(game.id + "|save", { state, at: Date.now() }); toast("Saved"); } catch (e) { console.error(e); toast("This game can't be saved."); } }],
    ...(mine ? [["Load your save", async () => { resume(); if (keeping) await keeping; try { await emulator.loadState(mine.state); toast("Loaded"); } catch (e) { console.error(e); toast("That save couldn't be loaded."); } }]] : []),
    favoriteItem(game, resume),
    ...(others[1]?.connected ? [["Swap controllers (players 1 and 2)", () => { setLead(others[1].index); unclaimed = false; resume(); toast("Controllers swapped"); }]] : []),
    ["Restart the game", () => { resume(); emulator.restart(); }],
    ["Sound: " + (muted ? "off" : "on"), () => { muted = !muted; localStorage.setItem("nes-muted", muted ? "1" : "0"); if (volume) volume.gain.value = muted ? 0 : 1; resume(); toast("Sound " + (muted ? "off" : "on")); }],
    [fullScreen ? "Leave full screen" : "Full screen", () => { resume(); setFullScreen(!fullScreen); }],
    ["Choose another game", () => { resume(); leaveGame(); }]], resume);
}
async function leaveGame() {
  if (!now || busy) return;
  busy = true; releaseAll(); clearInterval(now.timer);
  await Promise.race([keep(), new Promise((r) => setTimeout(r, 4000))]);
  try { now.emulator.exit(); } catch (e) { console.error(e); }
  context?.close().catch(() => {}); context = volume = null;
  if (now.emulator.untidy) { open(system, { ...(chosen && { from: "all" }), last: now.game.id }); return; } // afresh, back where you were
  now = null; busy = false; closePlay();
}
function closePlay() {
  $("screen").replaceChildren(); $("play").hidden = true; $("library").hidden = false; hint("");
  if (tab === "recent") selected = 0;
  render();
}

let fullScreen = false;
function setFullScreen(on) {
  if (app) { fullScreen = on; post({ type: "fullscreen", on }); } // the app's window does it
  else if (on) document.documentElement.requestFullscreen().catch(() => toast("The browser needs a click or a key press for full screen."));
  else document.exitFullscreen().catch(() => {});
}
document.addEventListener("fullscreenchange", () => { if (!app) fullScreen = !!document.fullscreenElement; });
new ResizeObserver(() => { if (now) now.emulator.resize({ width: $("screen").clientWidth, height: $("screen").clientHeight }); }).observe($("screen"));

// ---- Menus and notes ---------------------------------------------------------------------------------------
let dismiss = null;
function showMenu(title, line, items, onDismiss) {
  const h = document.createElement("h2"), p = document.createElement("p"); h.textContent = title; p.textContent = line;
  $("menu").setAttribute("aria-label", title);
  $("menu").replaceChildren(h, p, ...items.map(([label, action]) => {
    const b = document.createElement("button"); b.textContent = label;
    b.addEventListener("click", () => { closeMenu(); action(); if (!now && !busy) focusCard(); }); return b;
  }));
  dismiss = onDismiss; $("veil").hidden = false; $("menu").querySelector("button").focus();
}
function closeMenu() { $("veil").hidden = true; dismiss = null; }
function dismissMenu() { const d = dismiss; closeMenu(); d?.(); }
function moveMenu(by) { const all = [...$("menu").querySelectorAll("button")], i = all.indexOf(document.activeElement); all[i < 0 ? 0 : (i + by + all.length) % all.length].focus(); }
let hintTimer = 0, toastTimer = 0;
function hint(text, ms) { clearTimeout(hintTimer); if (text) $("hint").textContent = text; $("hint").style.opacity = text ? 1 : 0; if (text && ms) hintTimer = setTimeout(() => { $("hint").style.opacity = 0; }, ms); }
function toast(text) { $("toast").textContent = text; $("toast").hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => { $("toast").hidden = true; }, 2200); }

// ---- Keyboard ----------------------------------------------------------------------------------------------
const DIRS = { ArrowLeft: "left", ArrowRight: "right", ArrowUp: "up", ArrowDown: "down" };
addEventListener("keydown", (e) => {
  if (paused()) {
    if (e.key === "Enter" || e.key === " ") { if (e.repeat) e.preventDefault(); return; } // presses the focused button, as usual
    e.preventDefault();
    if (e.key === "Escape") dismissMenu(); else if (e.key === "ArrowUp" || (e.key === "Tab" && e.shiftKey)) moveMenu(-1); else if (e.key === "ArrowDown" || e.key === "Tab") moveMenu(1);
    return;
  }
  if (now || busy) { if (e.key === "Escape") { e.preventDefault(); openGameMenu(); } return; }
  const typing = document.activeElement === $("search");
  if (e.key === "Escape") { e.preventDefault(); if (typing && $("search").value) { $("search").value = ""; render(false); } else back(); return; }
  if (typing && (e.key === "ArrowDown" || e.key === "Enter")) { e.preventDefault(); focusCard(); return; }
  if (typing || e.ctrlKey || e.altKey || e.metaKey) return;
  if (DIRS[e.key]) {
    e.preventDefault();
    // The lists come first above the games, and the search box after them.
    const buttons = headerButtons(), at = buttons.indexOf(document.activeElement);
    if ((e.key === "ArrowUp" && (at >= 0 || (choosing && selected < columns()))) || (e.key === "ArrowRight" && at >= 0 && at === buttons.length - 1)) $("search").focus();
    else move(DIRS[e.key]);
  }
  else if (e.key === "/") { e.preventDefault(); $("search").focus(); }
});
$("search").addEventListener("input", () => { selected = 0; render(false); });

// ---- Controllers -------------------------------------------------------------------------------------------
const touched = new Set(); // what fingers press on a touch screen (below)
// The line under the games names the buttons as they are on the controller in use.
let n64InHand = null;
const names = () => (n64InHand ? { favorite: "C-left", list: "C-down", letters: "L R" } : { favorite: "Ⓧ", list: "⋯", letters: "L1 R1" });
function inHand(states) {
  const s = states.find((s) => ["a", "b", "x", "y", "l1", "r1", "l2", "r2", "select", "start", "up", "down", "left", "right"].some((b) => s.pressed(b)));
  if (s) document.body.classList.add("pad");
  const pad = s ?? (n64InHand === null ? states.find((s) => s.connected) : null);
  if (!pad || pad.held.n64 === n64InHand) return;
  n64InHand = !!pad.held.n64; showNames();
}
function showNames() {
  const n = names();
  document.querySelector("footer").textContent = choosing ? "Controller:  Ⓐ open   ·   Ⓑ back"
    : `Controller:  Ⓐ play   ·   ${n.favorite}  add to favorites   ·   ${n.list}  All / Recent / Favorites (or up from the top row)   ·   ${n.letters}  previous / next letter   ·   Ⓑ back`;
  if (!shown.length && tab === "favorites" && !choosing) render(false);
}
addEventListener("pointerdown", () => document.body.classList.remove("pad"), true);
showNames();
let repeatDir = null, repeatAt = 0;
function direction(states, time) { // one step per press, then repeating while held
  for (const d of ["up", "down", "left", "right"]) if (states.some((s) => s.pressed(d))) { repeatDir = d; repeatAt = time + 350; return d; }
  if (!repeatDir || !states.some((s) => s.held[repeatDir])) { repeatDir = null; return null; }
  if (time < repeatAt) return null;
  repeatAt = time + 90; return repeatDir;
}
function frame(time) {
  nextFrame(frame);
  const states = readPads(), pressedBy = (s, b) => (b.startsWith("select+") ? s.held.select && s.pressed(b.slice(7)) : s.pressed(b)), pressed = (b) => states.some((s) => pressedBy(s, b));
  if (!app && !document.hasFocus()) { releaseAll(); return; }
  inHand(states);
  if (!now && !busy && leadPressed(states)) padAt = performance.now();
  if (now && unclaimed && !paused() && leadPressed(states)) { unclaimed = false; return; }
  // ☰ with L1 or R1 is STREAM's previous or next section: the app moves (and this page pauses as it goes out of sight).
  if (states.some((s) => s.held.start && (s.pressed("l1") || s.pressed("r1")))) { releaseAll(); return; }
  // ☰ and ⋯ together leave: the game for the list, and the list for STREAM's games.
  if (states.some((s) => !(now && layout(s) !== SYSTEM) && s.held.start && s.held.select && (s.pressed("start") || s.pressed("select")))) {
    if (paused()) dismissMenu();
    if (now) leaveGame(); else if (!busy) back();
    return;
  }
  if (paused()) {
    const d = direction(states, time);
    if (d === "up" || d === "down") moveMenu(d === "up" ? -1 : 1);
    else if (pressed("a")) document.activeElement?.click?.();
    else if (pressed("b") || pressed("start") || SYSTEM.menu.some(pressed)) dismissMenu();
    return;
  }
  if (busy) return;
  if (now) {
    if (states.some((s) => (layout(s) === SYSTEM ? SYSTEM.menu.some((b) => pressedBy(s, b)) : s.held.start && s.pressed("l2")))) { openGameMenu(); return; }
    // The Amstrad first lists a disk's programs, and only starts one if the button is held for a moment: hold it for them.
    if (now.choose) {
      if (now.choose === true && (["a", "b", "x", "y"].some(pressed) || touched.size || entered)) { now.choose = time + 1000; press(0, SYSTEM.choose, true); }
      if (now.choose !== true && time > now.choose) { now.choose = null; press(0, SYSTEM.choose, false); }
      else { states.forEach((s) => { for (const b of ["up", "down"]) press(0, b, !!s.held[b]); }); entered = false; return; }
    }
    states.forEach((s, p) => { const map = layout(s).buttons; for (const b in SYSTEM.buttons) press(p, b, (map[b] ?? []).some((n) => !!s.held[n]) || (p === 0 && (touched.has(b) || typed.has(b)))); if (SYSTEM.sticks) sendSticks(s, p); });
    if (SYSTEM.pointer) (now.point ??= pointer($("screen").firstChild)).read(states[0]);
    return;
  }
  const d = direction(states, time);
  if (d) move(d);
  if ((pressed("a") || pressed("start")) && inHeader()) document.activeElement.click();
  else if (pressed("a") || pressed("start")) { if (shown[selected]) openGame(shown[selected]); }
  else if (pressed("b")) back();
  else if (pressed("x")) { if (!inHeader()) toggleFavorite(); }
  else if (pressed("l1")) jumpLetter(-1);
  else if (pressed("r1")) jumpLetter(1);
  else if (pressed("select") && !choosing) showTab(TABS[(TABS.findIndex(([id]) => id === tab) + 1) % TABS.length][0]);
}
nextFrame(frame);

// ---- Touch screens -----------------------------------------------------------------------------------------
if (!choosing && matchMedia("(hover: none) and (pointer: coarse)").matches) {
  document.body.classList.add("touch"); $("touch").hidden = false;
  const places = { up: ["▲", "left:62px;bottom:124px"], down: ["▼", "left:62px;bottom:20px"], left: ["◀", "left:10px;bottom:72px"], right: ["▶", "left:114px;bottom:72px"],
    select: ["⋯", "left:calc(50% - 60px);bottom:14px;height:40px"], start: ["☰", "left:calc(50% + 4px);bottom:14px;height:40px"], ...SYSTEM.touch };
  for (const [button, [label, place]] of Object.entries(places)) { const el = document.createElement("b"); el.textContent = label; el.dataset.button = button; el.style.cssText = place; $("touch").append(el); }
  const fingers = new Map(); // a finger may slide from one button to the next
  const update = (e, on) => {
    e.preventDefault();
    const el = on ? document.elementFromPoint(e.clientX, e.clientY)?.closest("#touch b") : null;
    if (on) fingers.set(e.pointerId, el?.dataset.button); else fingers.delete(e.pointerId);
    touched.clear(); for (const b of fingers.values()) if (b) touched.add(b);
    if (touched.has("menu")) { touched.clear(); fingers.clear(); openGameMenu(); }
  };
  $("touch").addEventListener("pointerdown", (e) => { e.target.releasePointerCapture?.(e.pointerId); update(e, true); });
  addEventListener("pointermove", (e) => { if (fingers.has(e.pointerId)) update(e, true); }, { passive: false });
  for (const name of ["pointerup", "pointercancel"]) addEventListener(name, (e) => { if (fingers.has(e.pointerId)) update(e, false); });
}

// The app says when its window or section goes out of sight, and when its own Back button is used: the desktop app
// through WebView2, the web app (whose frame this page is) by a message from its page.
async function fromApp(e) {
  if (e.data?.type !== "away" && e.data?.type !== "leave") return;
  if (now && !busy) { if (paused()) dismissMenu(); await keep(); }
  if (e.data.type === "leave") post({ type: "back" }); else openGameMenu();
}
app?.addEventListener("message", fromApp);
if (!app && parent !== window) addEventListener("message", (e) => { if (e.source === parent && e.origin === location.origin) fromApp(e); });
// Out of sight (another section, a minimized window): pause. Moving to full screen hides the page for an instant only.
document.addEventListener("visibilitychange", () => { if (document.hidden) setTimeout(() => { if (document.hidden) openGameMenu(); }, 400); });

// ---- Start -------------------------------------------------------------------------------------------------
let titles = {}; // arcade games by their short name: [title, the one it needs beside it, which emulators know it (1 MAME, 2 FBNeo, 3 both)]
async function openConsole() {
  games = (await loadLibrary(system)).games;
  if (SYSTEM.arcade) {
    titles = await (await fetch(new URL("arcade.json", import.meta.url))).json();
    const codes = games.map((g) => g.file.slice(g.file.lastIndexOf("/") + 1, -4).toLowerCase()), bare = codes.map((c) => titles[c]?.[0].replace(/ \(.*$/, "").replace(/ \/ .*$/, "")), times = {};
    codes.forEach((c, i) => { games[i].code = c; });
    for (const name of new Set(codes.map((c, i) => bare[i] + "|" + c))) { const n = name.slice(0, name.lastIndexOf("|")); times[n] = (times[n] ?? 0) + 1; }
    games.forEach((g, i) => { if (bare[i]) g.name = times[bare[i]] > 1 ? titles[codes[i]][0] : bare[i]; const knows = titles[codes[i]]?.[2], mine = SYSTEM.core === "fbneo" ? 2 : 1; if (knows && !(knows & mine)) g.core = SYSTEM.other; });
    games.sort((a, b) => a.name.localeCompare(b.name));
  }
  const same = (g) => g.code ?? g.name.toLowerCase(), names = new Set(games.filter((g) => !g.group).map(same));
  everything = games.filter((g) => { const name = same(g); if (!g.group) return true; if (names.has(name)) return false; names.add(name); return true; });
  for (const group of [...new Set(games.map((g) => g.group))].filter(Boolean).sort()) TABS.push(["/" + group, group]);
  const ids = new Set(games.map((g) => g.id)), keys = await store("readonly", (s) => s.getAllKeys()).catch(() => []);
  for (const key of keys) if (key.endsWith("|shot") && ids.has(key.slice(0, -5))) { const blob = await load(key); if (blob) setShot(key.slice(0, -5), blob); }
  tab = recent.some((f) => ids.has(f)) ? "recent" : "all";
  if (chosen) { $("home").hidden = false; $("home").textContent = "‹ Consoles"; $("home").addEventListener("click", back); }
  const last = query.get("last"); if (last && tab === "recent") selected = Math.max(0, recent.filter((f) => ids.has(f)).indexOf(last));
  render();
  const wanted = alone && games.find((g) => g.id === query.get("play")); if (wanted) openGame(wanted);
}
async function openConsoles() {
  $("tabs").hidden = true; $("search").placeholder = "Search consoles";
  games = (await loadLibrary("all")).consoles.filter((s) => SYSTEMS[s.id]);
  selected = Math.max(0, games.findIndex((s) => s.id === query.get("last")));
  render();
}
try {
  await (choosing ? openConsoles() : openConsole());
} catch (error) {
  console.error(error);
  $("grid").hidden = true; $("empty").hidden = false; $("empty").textContent = "The list of games couldn't be read. Open " + SYSTEM.title + " again to retry.";
}
post({ type: "ready" });
