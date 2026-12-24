// The consoles the Nintendo page plays and what differs between them: the emulator core, the controls, and how a
// game's file is read. The page (game.js) picks one by its address (?system=snes); STREAM/RomLibrary.cs finds the
// games of each by the same names.

// The controller's buttons for each of the console's. Where a console has two buttons they go by the letters, as on
// the NES: Ⓐ is A and Ⓑ is B; Ⓧ is B too, since run-and-jump games are easier with the thumb across Ⓧ and Ⓐ. Where
// the buttons sit in the same places as the controller's they go by position, so games feel as they were designed to.
const MOVES = { up: ["up"], down: ["down"], left: ["left"], right: ["right"], start: ["start"], select: ["select"] };
const LETTERS = { ...MOVES, a: ["a", "y"], b: ["b", "x"] };
const PLACES = { ...MOVES, b: ["a"], a: ["b"], y: ["x"], x: ["y"], l: ["l1"], r: ["r1"] };
const ALL = { ...PLACES, l2: ["l2"], r2: ["r2"], l3: ["l3"], r3: ["r3"] };

// RetroArch's names for keys; it listens to the keyboard itself.
const keys = (one, two) => {
  const all = {};
  [one, two].forEach((map, p) => { for (const b of ["up", "down", "left", "right", "a", "b", "x", "y", "l", "r", "l2", "r2", "l3", "r3", "start", "select"]) all[`input_player${p + 1}_${b}`] = map[b] ?? "nul"; });
  return all;
};
const ONE = { up: "up", down: "down", left: "left", right: "right", start: "enter", select: "rshift", a: "x", b: "z" };
const TWO = { up: "i", down: "k", left: "j", right: "l", start: "y", select: "t", a: "g", b: "f" };
const TWO_BUTTONS = keys(ONE, TWO);
// Two-button machines whose first button is RetroArch's B: Z is still the first and X the second.
const SIX_BUTTONS = keys({ ...ONE, x: "s", y: "a", l: "q", r: "w", l2: "e", r2: "r" }, { ...TWO, x: "b", y: "v", l: "u", r: "o" });

const MENU_KEY = "L2 or Esc  menu", START = "☰ Start   ⋯ Select";
const LETTER_HINT = `${MENU_KEY}   ·   Ⓐ A   Ⓑ Ⓧ B   ${START}   ·   Keys: arrows, X is A, Z is B, Enter, right Shift`;
const ARCADE_HINT = `${MENU_KEY}   ·   ⋯ insert coin   ☰ Start   ·   Ⓐ Ⓑ Ⓧ Ⓨ L1 R1 play   ·   Keys: right Shift coin, Enter Start, arrows, Z X A S Q W`;
const SIDE = { menu: ["Menu", "left:calc(50% - 28px);bottom:74px;height:40px;font-size:13px"] };
const TOUCH_TWO = (a = "A", b = "B") => ({ a: [a, "right:14px;bottom:84px"], b: [b, "right:80px;bottom:40px"], ...SIDE });
const TOUCH_SHOULDERS = { l: ["L", "left:2px;bottom:140px;height:40px"], r: ["R", "right:2px;bottom:140px;height:40px"], menu: ["Menu", "left:calc(50% - 28px);bottom:140px;height:40px;font-size:13px"] };
const TOUCH_FOUR = (b = "B", a = "A", y = "Y", x = "X") => ({ b: [b, "right:62px;bottom:20px"], a: [a, "right:6px;bottom:72px"], y: [y, "right:118px;bottom:72px"], x: [x, "right:62px;bottom:124px"], ...TOUCH_SHOULDERS });
const L2R2 = ["l2", "r2"];

const plain = (kinds, name) => async (bytes) => { const { data, kind } = await unpack(bytes, kinds); return { files: [{ name: name ?? "game" + kind, data }] }; };
const GENESIS = `${MENU_KEY}   ·   Ⓧ A   Ⓐ B   Ⓑ C   ·   six-button games: L1 X   Ⓨ Y   R1 Z   ·   ☰ Start   ·   Keys: A, Z, X, Enter`;
const SEGA_HINT = `${MENU_KEY}   ·   Ⓐ or Ⓧ 1   Ⓑ 2   ☰ Start   ·   Keys: arrows, Z is 1, X is 2, Enter`;
const SEGA_TWO = { ...MOVES, b: ["a", "x"], a: ["b", "y"] };

export const SYSTEMS = {
  nes: {
    title: "Nintendo", console: "NES", year: 1983, core: "fceumm", buttons: LETTERS, menu: ["l1", "r1", "l2", "r2"], keys: TWO_BUTTONS,
    hint: LETTER_HINT.replace("L2", "L1"), touch: TOUCH_TWO(), fps: 60.0988, read: plain(/\.(nes|unf|unif)$/i, "game.nes"),
  },
  snes: {
    title: "Super Nintendo", console: "SNES", year: 1990, core: "snes9x", buttons: PLACES, menu: L2R2, keys: SIX_BUTTONS,
    hint: `${MENU_KEY}   ·   Ⓐ B   Ⓑ A   Ⓧ Y   Ⓨ X   L1 R1  L R   ${START}   ·   Keys: arrows, Z B, X A, A Y, S X, Q L, W R, Enter, right Shift`,
    touch: TOUCH_FOUR(),
    async read(bytes) { const { data } = await unpack(bytes, /\.(sfc|smc|swc|fig)$/i); return { files: [{ name: "game.sfc", data }], fps: european(data) ? 50.007 : 60.0988 }; },
  },
  n64: {
    title: "Nintendo 64", console: "Nintendo 64", year: 1996, core: "parallel_n64", settings: { "parallel-n64-pak1": "memory" }, sticks: true, menu: ["r2"], keys: {}, fps: 60,
    // Ⓐ and Ⓧ are A and B; the yellow C buttons are the right stick, with Ⓑ and Ⓨ as C down and C left.
    buttons: { ...MOVES, up: ["padup"], down: ["paddown"], left: ["padleft"], right: ["padright"], b: ["a"], y: ["x"], l2: ["l2"], l: ["l1"], r: ["r1"] }, right: { b: [0, 1], y: [-1, 0] },
    // A Nintendo 64 controller: every button is itself. None is left for the menu, so that is Start held, then Z.
    n64pad: {
      buttons: { up: ["padup"], down: ["paddown"], left: ["padleft"], right: ["padright"], start: ["start"], b: ["a"], y: ["b"], l2: ["l2"], l: ["l1"], r: ["r1"] },
      right: { cup: [0, -1], cdown: [0, 1], cleft: [-1, 0], cright: [1, 0] },
      hint: "N64 controller: every button is itself   ·   hold Start, then press Z (or Esc)  menu",
    },
    keyboard: { ArrowUp: "ly-", ArrowDown: "ly+", ArrowLeft: "lx-", ArrowRight: "lx+", KeyZ: "b", KeyX: "y", KeyA: "l2", KeyQ: "l", KeyW: "r", Enter: "start", KeyI: "ry-", KeyK: "ry+", KeyJ: "rx-", KeyL: "rx+" },
    hint: "R2 or Esc  menu   ·   Ⓐ A   Ⓧ B   L2 Z   L1 R1  L R   ☰ Start   ·   right stick (or Ⓑ Ⓨ)  C buttons   ·   Keys: arrows, Z A, X B, A Z, W R, I J K L",
    touch: { b: ["A", "right:62px;bottom:20px"], y: ["B", "right:118px;bottom:72px"], l2: ["Z", "left:2px;bottom:140px;height:40px"], r: ["R", "right:2px;bottom:140px;height:40px"], ...SIDE },
    // These show only noise with the emulator's usual graphics; its other kind draws them, but leaves others black.
    read: async (bytes, game, tools) => ({ ...await plain(/\.(n64|z64|v64)$/i)(bytes, game, tools), settings: /lamborghini|hybrid heaven|madden|roadsters|superman|spider-man|tony hawk|hyper-?bike|v-rally|virtual chess/i.test(game.file) ? { "parallel-n64-gfxplugin": "gln64" } : {} }),
  },
  gb: {
    title: "Game Boy", console: "Game Boy", year: 1989, core: "gambatte", buttons: LETTERS, menu: ["l1", "r1", "l2", "r2"], keys: TWO_BUTTONS, hint: LETTER_HINT.replace("L2", "L1"), touch: TOUCH_TWO(), fps: 59.7275, read: plain(/\.(gb|gbc|sgb)$/i),
  },
  gbc: {
    title: "Game Boy Color", console: "Game Boy Color", year: 1998, core: "gambatte", buttons: LETTERS, menu: ["l1", "r1", "l2", "r2"], keys: TWO_BUTTONS, hint: LETTER_HINT.replace("L2", "L1"), touch: TOUCH_TWO(), fps: 59.7275, read: plain(/\.(gb|gbc)$/i),
  },
  gba: {
    title: "Game Boy Advance", console: "Game Boy Advance", year: 2001, core: "mgba", buttons: { ...LETTERS, l: ["l1"], r: ["r1"] }, menu: L2R2, keys: SIX_BUTTONS,
    hint: LETTER_HINT.replace("B   ☰", "B   L1 R1  L R   ☰") + ", Q L, W R", touch: { a: ["A", "right:14px;bottom:74px"], b: ["B", "right:80px;bottom:34px"], ...TOUCH_SHOULDERS }, fps: 59.7275, read: plain(/\.gba$/i),
  },
  nds: {
    title: "Nintendo DS", console: "Nintendo DS", year: 2004, core: "desmume2015", pointer: true, menu: ["l2"], keys: {}, fps: 59.8261,
    buttons: PLACES,
    keyboard: { ArrowUp: "up", ArrowDown: "down", ArrowLeft: "left", ArrowRight: "right", KeyZ: "b", KeyX: "a", KeyA: "y", KeyS: "x", KeyQ: "l", KeyW: "r", Enter: "start", ShiftRight: "select" },
    hint: `${MENU_KEY}   ·   Ⓐ B   Ⓑ A   Ⓧ Y   Ⓨ X   L1 R1  L R   ${START}   ·   touch screen: the mouse, or the right stick and R2`,
    touch: TOUCH_FOUR(), read: plain(/\.nds$/i), settings: { desmume_screens_layout: "left/right", desmume_pointer_mouse: "enabled", desmume_pointer_type: "touch", desmume_frameskip: "1" },
  },
  sg1000: { title: "Sega SG-1000", console: "SG-1000", year: 1983, core: "genesis_plus_gx", buttons: SEGA_TWO, menu: ["l1", "r1", "l2", "r2"], keys: TWO_BUTTONS, hint: SEGA_HINT, touch: TOUCH_TWO("2", "1"), fps: 59.9227, read: plain(/\.(sg|bin)$/i, "game.sg") },
  sms: { title: "Master System", console: "Master System", year: 1985, core: "genesis_plus_gx", buttons: SEGA_TWO, menu: ["l1", "r1", "l2", "r2"], keys: TWO_BUTTONS, hint: SEGA_HINT, touch: TOUCH_TWO("2", "1"), fps: 59.9227, read: plain(/\.(sms|bin)$/i, "game.sms") },
  gamegear: { title: "Game Gear", console: "Game Gear", year: 1990, core: "genesis_plus_gx", buttons: SEGA_TWO, menu: ["l1", "r1", "l2", "r2"], keys: TWO_BUTTONS, hint: SEGA_HINT, touch: TOUCH_TWO("2", "1"), fps: 59.9227, read: plain(/\.(gg|bin|sms)$/i, "game.gg") },
  genesis: { title: "Sega Genesis", console: "Genesis", year: 1988, core: "genesis_plus_gx", buttons: PLACES, menu: L2R2, keys: SIX_BUTTONS, hint: GENESIS, touch: TOUCH_FOUR("B", "C", "A", "Y"), fps: 59.9227, read: plain(/\.(md|gen|bin|smd)$/i) },
  sega32x: { title: "Sega 32X", console: "32X", year: 1994, core: "picodrive", buttons: PLACES, menu: L2R2, keys: SIX_BUTTONS, hint: GENESIS, touch: TOUCH_FOUR("B", "C", "A", "Y"), fps: 59.9227, read: plain(/\.(32x|bin)$/i, "game.32x") },
  psx: {
    title: "PlayStation", console: "PlayStation", year: 1994, core: "pcsx_rearmed", buttons: ALL, menu: ["select+l1"], keys: SIX_BUTTONS, fps: 59.94,
    hint: "⋯ + L1 or Esc  menu   ·   Ⓐ ✕   Ⓑ ◯   Ⓧ ▢   Ⓨ △   L1 R1 L2 R2   " + START + "   ·   Keys: arrows, Z ✕, X ◯, A ▢, S △, Q W E R, Enter, right Shift",
    touch: TOUCH_FOUR("✕", "◯", "▢", "△"), big: true,
    async read(bytes, game) { return { files: [{ name: "game" + game.file.slice(game.file.lastIndexOf(".")).toLowerCase(), data: bytes }] }; },
  },
  dreamcast: {
    title: "Dreamcast", console: "Dreamcast", year: 1999, core: "flycast", sticks: true, menu: ["l1", "r1"], keys: {}, fps: 59.94, big: true, memory: ".A1.bin",
    buttons: { up: ["padup"], down: ["paddown"], left: ["padleft"], right: ["padright"], start: ["start"], b: ["a"], a: ["b"], y: ["x"], x: ["y"], l2: ["l2"], r2: ["r2"] },
    keyboard: { ArrowUp: "up", ArrowDown: "down", ArrowLeft: "left", ArrowRight: "right", KeyZ: "b", KeyX: "a", KeyA: "y", KeyS: "x", KeyQ: "l2", KeyW: "r2", Enter: "start", KeyI: "ly-", KeyK: "ly+", KeyJ: "lx-", KeyL: "lx+" },
    hint: "L1 or Esc  menu   ·   Ⓐ A   Ⓑ B   Ⓧ X   Ⓨ Y   L2 R2  triggers   ☰ Start   ·   Keys: arrows, Z A, X B, A X, S Y, Q W triggers, I J K L stick, Enter",
    touch: TOUCH_FOUR("A", "B", "X", "Y"),
    // Its own start-up program isn't needed: the emulator has a stand-in. Each game gets a memory card of its own.
    // At the Dreamcast's real 200 MHz games run at two thirds of their speed on an ordinary PC; at half that they keep up.
    settings: { reicast_sh4clock: "100", reicast_auto_skip_frame: "some", reicast_hle_bios: "enabled", reicast_boot_to_bios: "disabled", reicast_threaded_rendering: "disabled", reicast_internal_resolution: "640x480", reicast_anisotropic_filtering: "1", reicast_alpha_sorting: "per-strip (fast, least accurate)", reicast_per_content_vmus: "VMU A1", reicast_region: "USA", reicast_language: "English" },
    async read(bytes, game) { return { files: [{ name: "game" + game.file.slice(game.file.lastIndexOf(".")).toLowerCase(), data: bytes }] }; },
  },
  psp: {
    title: "PSP", console: "PSP", year: 2004, core: "ppsspp", threads: true, sticks: true, menu: ["l2", "r2"], keys: {}, fps: 59.94, big: true,
    buttons: { ...PLACES, up: ["padup"], down: ["paddown"], left: ["padleft"], right: ["padright"] },
    keyboard: { ArrowUp: "up", ArrowDown: "down", ArrowLeft: "left", ArrowRight: "right", KeyZ: "b", KeyX: "a", KeyA: "y", KeyS: "x", KeyQ: "l", KeyW: "r", Enter: "start", ShiftRight: "select", KeyI: "ly-", KeyK: "ly+", KeyJ: "lx-", KeyL: "lx+" },
    hint: "L2 or Esc  menu   ·   Ⓐ ✕   Ⓑ ◯   Ⓧ ▢   Ⓨ △   L1 R1  L R   " + START + "   ·   Keys: arrows, Z ✕, X ◯, A ▢, S △, Q W, I J K L stick, Enter, right Shift",
    touch: TOUCH_FOUR("✕", "◯", "▢", "△"),
    async read(bytes, game) {
      const assets = await unzipAll(new Uint8Array(await (await fetch(new URL("vendor/cores/ppsspp-assets.bin", import.meta.url))).arrayBuffer()));
      return { files: [{ name: "game" + game.file.slice(game.file.lastIndexOf(".")).toLowerCase(), data: bytes }], system: assets.map((a) => ({ name: "PPSSPP/" + a.name, data: a.data })) };
    },
  },
  mame: { title: "Arcade", console: "Arcade", year: 1978, core: "mame2003_plus", other: "fbneo", arcade: true, buttons: PLACES, menu: L2R2, keys: SIX_BUTTONS, hint: ARCADE_HINT, touch: TOUCH_FOUR("1", "2", "3", "4"), fps: 60, read: arcade,
    settings: { "mame2003-plus_skip_disclaimer": "enabled", "mame2003-plus_skip_warnings": "enabled" } },
  cps: { title: "Capcom Arcade", console: "Capcom arcade", year: 1988, core: "fbneo", other: "mame2003_plus", arcade: true, buttons: PLACES, menu: L2R2, keys: SIX_BUTTONS, hint: ARCADE_HINT, touch: TOUCH_FOUR("1", "2", "3", "4"), fps: 59.6373, read: arcade },
  neogeo: { title: "Neo Geo", console: "Neo Geo", year: 1990, core: "fbneo", other: "mame2003_plus", arcade: true, buttons: PLACES, menu: L2R2, keys: SIX_BUTTONS, hint: ARCADE_HINT, touch: TOUCH_FOUR("A", "B", "C", "D"), fps: 59.1856, read: arcade },
  ngp: { title: "Neo Geo Pocket", console: "Neo Geo Pocket", year: 1998, core: "mednafen_ngp", buttons: SEGA_TWO, menu: ["l1", "r1", "l2", "r2"], keys: TWO_BUTTONS, hint: SEGA_HINT.replace("Ⓧ 1", "Ⓧ A").replace("Ⓑ 2", "Ⓑ B").replace("Z is 1, X is 2", "Z is A, X is B").replace("☰ Start", "☰ Option"), touch: TOUCH_TWO("B", "A"), fps: 60.25, read: plain(/\.(ngp|ngc)$/i) },
  pce: { title: "PC Engine", console: "PC Engine", year: 1987, core: "mednafen_pce_fast", buttons: LETTERS, menu: ["l1", "r1", "l2", "r2"], keys: TWO_BUTTONS, hint: `L1 or Esc  menu   ·   Ⓐ I   Ⓑ Ⓧ II   ☰ Run   ⋯ Select   ·   Keys: arrows, X is I, Z is II, Enter, right Shift`, touch: TOUCH_TWO("I", "II"), fps: 59.8261, read: plain(/\.(pce|sgx)$/i, "game.pce") },
  atari2600: {
    title: "Atari 2600", console: "Atari 2600", year: 1977, core: "stella2014", buttons: { ...MOVES, b: ["a", "b", "x", "y"] }, menu: ["l1", "r1", "l2", "r2"], keys: {}, fps: 59.92,
    keyboard: { ArrowUp: "up", ArrowDown: "down", ArrowLeft: "left", ArrowRight: "right", KeyZ: "b", KeyX: "b", Space: "b", Enter: "start", ShiftRight: "select" },
    hint: "L1 or Esc  menu   ·   Ⓐ fire   ☰ Reset (starts most games)   ⋯ Select the game's version   ·   Keys: arrows, Z or Space, Enter, right Shift",
    touch: { b: ["Fire", "right:24px;bottom:60px"], ...SIDE }, read: plain(/\.(a26|bin)$/i, "game.a26"),
  },
  cpc: {
    title: "Amstrad CPC", console: "Amstrad CPC", year: 1984, core: "crocods", typing: true, choose: "a", buttons: { ...MOVES, b: ["a", "x"], a: ["b", "y"] }, menu: ["l1", "r1", "l2", "r2"], keys: {}, fps: 50.08,
    hint: "Pick the program to start with ▲ ▼ and Ⓐ or Enter   ·   L1 or Esc  menu   ·   Many of these games ask for keys: type on the keyboard", touch: { b: ["Fire", "right:24px;bottom:60px"], ...SIDE },
    read: plain(/\.dsk$/i, "game.dsk"),
  },
};

// ---- Files ---------------------------------------------------------------------------------------------------
/** An arcade game is a zip the emulator opens itself, and may need its machine's and its original version's beside it. */
async function arcade(bytes, game, { titles, urlOf }) {
  const code = game.file.slice(game.file.lastIndexOf("/") + 1, -4).toLowerCase(), files = [{ name: code + ".zip", data: bytes }], seen = new Set([code]);
  for (let at = titles[code]?.[1]; at && !seen.has(at); at = titles[at]?.[1]) { seen.add(at); const data = await beside(at + ".zip", game.file, urlOf); if (data) files.push({ name: at + ".zip", data }); }
  // Neo Geo games start from the machine's own file. Some collections' neogeo.zip lacks it, but have it in most games:
  // lend it from one of the small ones.
  const starts = ({ data }) => entries(data).some((e) => e.name.toLowerCase() === "sp-s3.sp1"), machine = files.find((f) => f.name === "neogeo.zip");
  if (seen.has("neogeo") && !files.some(starts)) for (const other of ["neonopon", "ltorb1", "puzzledp", "2020bb"]) {
    const data = await beside(other + ".zip", game.file, urlOf); if (!data || !starts({ data })) continue;
    if (machine) machine.data = data; else files.push({ name: "neogeo.zip", data });
    break;
  }
  return { files };
}

/** A file an arcade game needs: in its folder or one around it, or with the other arcade games. */
async function beside(name, file, urlOf) {
  const folders = file.split("/").slice(0, -1), places = [];
  for (let n = folders.length; n > 0 && n > folders.length - 3; n--) places.push([...folders.slice(0, n), name], ...["neogeo", "mame", "cps1", "cps2"].map((other) => [...folders.slice(0, n - 1), other, name]));
  for (const place of places) { const r = await fetch(urlOf(place.join("/"))).catch(() => null); if (r?.ok) return new Uint8Array(await r.arrayBuffer()); }
  return null;
}

/** The game inside a zip or 7z: its largest file of the right kind. A file that isn't packed is itself the game. */
async function unpack(bytes, wanted) {
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) return unzip(bytes, wanted); // "PK"
  if (bytes[0] === 0x37 && bytes[1] === 0x7a && bytes[2] === 0xbc) return un7z(bytes, wanted);
  return { data: bytes, kind: wanted.source.match(/\w+/)[0] && "." + wanted.source.match(/[a-z0-9]+/)[0] };
}
const kindOf = (name) => name.slice(name.lastIndexOf(".")).toLowerCase();

function un7z(bytes, wanted) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL("vendor/extract7z.js", import.meta.url)); let best = null;
    const done = (action) => { worker.terminate(); action(); };
    worker.onerror = () => done(() => reject(new Error("This 7z file is damaged.")));
    worker.onmessage = ({ data }) => {
      if (data?.t === 2 && wanted.test(data.file) && data.data.length > (best?.data.length ?? 0)) best = { data: new Uint8Array(data.data), kind: kindOf(data.file) };
      if (data?.t === 1) done(() => (best ? resolve(best) : reject(new Error("There is no game in this 7z file."))));
    };
    worker.postMessage(bytes);
  });
}

async function unzip(bytes, wanted) {
  let best = null;
  for (const entry of entries(bytes)) if (wanted.test(entry.name) && entry.size > (best?.size ?? 0)) best = entry;
  if (!best) throw new Error("There is no game in this zip file.");
  return { data: await content(bytes, best), kind: kindOf(best.name) };
}
const unzipAll = (bytes) => Promise.all(entries(bytes).filter((e) => !e.name.endsWith("/")).map(async (e) => ({ name: e.name, data: await content(bytes, e) })));
function entries(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), all = [];
  let end = bytes.length - 22;
  while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw new Error("This zip file is damaged.");
  let at = view.getUint32(end + 16, true);
  for (let n = view.getUint16(end + 10, true); n > 0; n--) {
    const length = view.getUint16(at + 28, true), name = new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + length));
    const entry = { method: view.getUint16(at + 10, true), packed: view.getUint32(at + 20, true), size: view.getUint32(at + 24, true), at: view.getUint32(at + 42, true), name };
    all.push(entry);
    at += 46 + length + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
  }
  return all;
}
async function content(bytes, entry) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const start = entry.at + 30 + view.getUint16(entry.at + 26, true) + view.getUint16(entry.at + 28, true), data = bytes.subarray(start, start + entry.packed);
  if (entry.method === 0) return data;
  if (entry.method !== 8) throw new Error("This zip file is packed in a way that can't be read.");
  return new Uint8Array(await new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream("deflate-raw"))).arrayBuffer());
}

/** Whether an SNES cartridge says it is a European game, which runs 50 times a second. */
function european(rom) {
  const skip = rom.length % 1024 === 512 ? 512 : 0; // some old copies start with 512 bytes of a copier's own
  let best = -1, pal = false;
  for (const [base, map] of [[0x7fc0, 0], [0xffc0, 1], [0x40ffc0, 5]]) {
    const h = rom.subarray(skip + base, skip + base + 64); if (h.length < 64) continue;
    const word = (i) => h[i] | (h[i + 1] << 8);
    let score = word(0x1c) + word(0x1e) === 0xffff ? 4 : 0; // the checksum and its complement
    if ((h[0x15] & 0x0f) === map) score += 2;
    if (word(0x3c) >= 0x8000) score += 1; // where the program starts
    for (let i = 0; i < 21; i++) if (h[i] < 0x20) { score -= 1; break; } // its title is plain text
    if (score <= best) continue;
    best = score; pal = (h[0x19] >= 2 && h[0x19] <= 12) || h[0x19] === 17;
  }
  return pal;
}
