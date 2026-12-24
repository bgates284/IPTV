// Starts an emulator core on a canvas and gives the page one way to work with it, whichever build it is: most are
// Libretro's own web builds, started by Nostalgist; the consoles Libretro has no web build for use EmulatorJS's, which
// are the same RetroArch with a different way in. The cores are kept compressed in vendor/cores.
import { calmGraphics, wholeCard, withZip } from "./flycast.js";
import { Nostalgist } from "./vendor/nostalgist.js";

const file = (name) => new URL("vendor/" + name, import.meta.url).href;
const EMULATORJS = new Set(["stella2014", "crocods", "parallel_n64", "desmume2015", "ppsspp", "flycast"]);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function unpacked(name) {
  const response = await fetch(file(`cores/${name}.wasm.gz`));
  if (!response.ok) throw new Error("The emulator is missing from this copy of STREAM.");
  return new Response(response.body.pipeThrough(new DecompressionStream("gzip"))).arrayBuffer();
}

/**
 * @param options.core     the core's name in vendor/cores
 * @param options.files    [{ name, data }]: the game first, then any files it needs beside it
 * @param options.system   [{ name, data }]: files for the machine itself
 * @param options.settings the core's own settings
 * @param options.memory   the end of its save file's name, when the emulator names it after the game's own number
 * @param options.keys     RetroArch's keyboard settings
 * @returns { pause, resume, restart, resize, saveState, loadState, saveBattery, press, fps?, stick?, exit }; it fails when the game's files don't suit the emulator
 */
export async function start(options) {
  const emulator = await (EMULATORJS.has(options.core) ? startEmulatorJs : startLibretro)(options);
  if (options.state && emulator.loadLate) { await wait(1200); await emulator.loadState(options.state); }
  return emulator;
}

/** A small picture of what the canvas shows, taken right after it is drawn. */
const picture = (canvas) => new Promise((resolve) => requestAnimationFrame(() => {
  const small = document.createElement("canvas"); small.width = 320; small.height = Math.round(320 * canvas.height / canvas.width) || 240;
  small.getContext("2d").drawImage(canvas, 0, 0, small.width, small.height); small.toBlob((b) => resolve(b ?? undefined), "image/png");
}));

// ---- Libretro's builds --------------------------------------------------------------------------------------
async function startLibretro({ canvas, core, files, system = [], state, battery, settings = {}, keys, onLog }) {
  // RetroArch's log tells what nothing else does: that a game's files don't suit the emulator (it then shows a page of
  // its own), how many frames a second the game has, and that it can't be saved.
  const said = { missing: false, unsaveable: false, fps: 0, known: core !== "fbneo" };
  const listen = (entry) => {
    const line = entry?.message ?? String(entry); onLog?.(line);
    if (/Failed to load content|\[FBNeo\].* is required/.test(line)) said.missing = true;
    else if (/\[FBNeo\] Driver .* was successfully started/.test(line)) said.known = true; // else it only shows that it doesn't know the game
    else if (/does not support save states/.test(line)) said.unsaveable = true;
    else if (/\[Core\] Geometry:.*FPS: ([\d.]+)/.test(line)) said.fps = +RegExp.$1;
  };
  const it = await Nostalgist.launch({
    element: canvas,
    core: { name: core, js: file(`cores/${core}.js`), wasm: new Blob([await unpacked(core)], { type: "application/wasm" }) },
    rom: files.map((f) => ({ fileName: f.name, fileContent: new Blob([f.data]) })),
    bios: system.map((f) => ({ fileName: f.name, fileContent: new Blob([f.data]) })),
    ...(state && { state }), ...(battery && { sram: battery }), onLog: listen,
    retroarchConfig: { ...keys, input_joypad_driver: "null", video_font_enable: false, video_smooth: false, pause_nonactive: false, savestate_auto_load: !!state, log_verbosity: true },
    retroarchCoreConfig: settings,
  });
  if (said.missing || !said.known) { it.exit({ removeCanvas: false }); throw new Error("The game's files are for another version of the emulator."); }
  const fs = it.getEmscriptenFS(), module = it.getEmscriptenModule(), saves = "/home/web_user/retroarch/userdata/saves";
  const find = (folder) => { for (const n of fs.readdir(folder)) if (n !== "." && n !== "..") { const p = folder + "/" + n; if (fs.isDir(fs.stat(p).mode)) { const x = find(p); if (x) return x; } else if (n.endsWith(".srm")) return p; } return null; };
  return {
    pause: () => it.pause(), resume: () => it.resume(), restart: () => it.restart(), resize: (size) => it.resize(size),
    fps: said.fps > 20 && said.fps < 100 ? said.fps : 0,
    async saveState() {
      const saving = it.saveState(); saving.catch(() => {}); await Promise.race([saving, wait(250)]);
      if (said.unsaveable) throw new Error("This game can't be saved.");
      const { state, thumbnail } = await saving;
      return { state, thumbnail: thumbnail?.size > 600 ? thumbnail : await picture(canvas) }; // the arcade emulators' own pictures are black
    },
    loadState: (s) => it.loadState(s),
    async saveBattery() { // null when the game has none
      module._cmd_savefiles(); await wait(60);
      try { const path = find(saves); return path ? new Blob([fs.readFile(path)]) : null; } catch { return null; }
    },
    press: (player, button, on) => { if (on) it.pressDown({ button, player: player + 1 }); else it.pressUp({ button, player: player + 1 }); },
    exit: () => it.exit({ removeCanvas: false }),
  };
}

// ---- EmulatorJS's builds -------------------------------------------------------------------------------------
const BUTTONS = ["b", "y", "select", "start", "up", "down", "left", "right", "a", "x", "l", "r", "l2", "r2", "l3", "r3"];

async function startEmulatorJs({ canvas, core, files, system = [], battery, settings = {}, memory }) {
  delete window.EJS_Runtime;
  await new Promise((resolve, reject) => {
    const script = document.createElement("script"); script.src = file(`cores/${core}.js`);
    script.onload = resolve; script.onerror = () => reject(new Error("The emulator is missing from this copy of STREAM."));
    document.head.append(script); script.remove();
  });
  const wasm = URL.createObjectURL(new Blob([await unpacked(core)], { type: "application/wasm" }));
  canvas.id ||= "canvas";
  let module, heap;
  const more = core === "flycast" && withZip(() => module?.HEAPU8 ?? new Uint8Array(heap.buffer));
  if (core === "flycast") calmGraphics(canvas);
  module = await window.EJS_Runtime({
    ...(more && { instantiateWasm(imports, done) {
      more(imports);
      fetch(wasm).then((r) => WebAssembly.instantiateStreaming(r, imports)).then((made) => { heap = Object.values(made.instance.exports).find((e) => e instanceof WebAssembly.Memory); done(made.instance, made.module); });
      return {};
    } }),
    noInitialRun: true, onRuntimeInitialized: null, arguments: [], preRun: [], postRun: [], canvas, parent: canvas.parentElement, totalDependencies: 0,
    callbacks: { setupCoreSettingFile: (path) => write(path, ini(settings)) },
    print: () => {}, printErr: (m) => { if (window.emulatorLog) window.emulatorLog(m); }, locateFile: () => wasm, getSavExt: () => ".srm",
  });
  if (!more) URL.revokeObjectURL(wasm);
  const { FS } = module;
  const ini = (o) => Object.entries(o).map(([k, v]) => `${k} = "${v}"\n`).join("");
  function write(path, data) {
    path.split("/").slice(1, -1).reduce((at, part) => { const p = at + "/" + part; try { FS.mkdir(p); } catch { /* it is there */ } return p; }, "");
    FS.writeFile(path, data, { canOwn: true }); // not copied: a disc can be most of a gigabyte
  }
  write("/home/web_user/.config/retroarch/retroarch.cfg", ini({ savefile_directory: "/data/saves", screenshot_directory: "/", video_vsync: true, video_smooth: false, audio_latency: 64, block_sram_overwrite: false, video_gpu_screenshot: false, video_font_enable: false }));
  write("/data/saves/.keep", "");
  for (const f of files) write("/" + f.name, f.data);
  for (const f of system) write("/" + f.name, f.data);
  const call = (name, result, args, values) => module.cwrap(name, result, args)(...values);
  if (battery?.name && memory) write(battery.name, new Uint8Array(await battery.arrayBuffer()));
  module.callMain(["/" + files[0].name]); module.resumeMainLoop();
  const savePath = () => {
    const path = call("save_file_path", "string", [], []); if (!memory) return path;
    const folder = path.slice(0, path.lastIndexOf("/") + 1); return folder + (FS.readdir(folder).find((name) => name.endsWith(memory)) ?? "none");
  };
  if (battery && !memory) { await wait(50); write(savePath(), new Uint8Array(await battery.arrayBuffer())); call("refresh_save_files", null, [], []); call("system_restart", null, [], []); }
  const snapshot = () => { const [size, at, ok] = call("save_state_info", "string", [], []).split("|"); return ok === "1" ? module.HEAPU8.subarray(+at, +at + +size) : null; };
  const running = (on) => call("toggleMainLoop", null, ["number"], [on ? 1 : 0]);
  return {
    loadLate: true,
    pause: () => running(false), resume: () => running(true), restart: () => call("system_restart", null, [], []),
    resize: ({ width, height }) => module.setCanvasSize?.(width, height),
    async saveState() {
      const data = snapshot(); if (!data) throw new Error("This game can't be saved right now.");
      // The big consoles' take tens of megabytes, mostly empty.
      const state = await new Response(new Blob([data]).stream().pipeThrough(new CompressionStream("gzip"))).blob();
      return { state, thumbnail: await picture(canvas) };
    },
    async loadState(s) {
      FS.writeFile("/game.state", new Uint8Array(await new Response(s.stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer())); call("load_state", "number", ["string", "number"], ["game.state", 0]);
      setTimeout(() => { try { FS.unlink("/game.state"); } catch { /* it is gone */ } }, 5000);
    },
    async saveBattery() {
      call("cmd_savefiles", null, [], []); await wait(60);
      try {
        const path = savePath(); if (!FS.analyzePath(path).exists) return null;
        const data = FS.readFile(path), all = memory && snapshot(); return new File([all ? wholeCard(data, all) : data], path);
      } catch { return null; }
    },
    press: (player, button, on) => call("simulate_input", null, ["number", "number", "number"], [player, BUTTONS.indexOf(button), on ? 1 : 0]),
    /** A stick, 0 left or 1 right, from -1 to 1 each way. */
    stick(player, which, x, y) {
      [[16, x], [17, -x], [18, y], [19, -y]].forEach(([id, v]) => call("simulate_input", null, ["number", "number", "number"], [player, id + which * 4, Math.round(Math.max(0, v) * 0x7fff)]));
    },
    exit: () => { running(false); try { module.abort(); } catch { /* it always complains */ } },
    /** Types on the machine's own keyboard, for computers. */
    typing: (on) => call("ejs_set_keyboard_enabled", null, ["number"], [on ? 1 : 0]),
    /** This build leaves listeners and memory behind: load the page afresh after it. */
    untidy: true,
  };
}
