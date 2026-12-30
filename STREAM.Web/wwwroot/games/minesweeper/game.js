// MINESWEEPER — the classic, in three sizes. The first dig is always safe and opens some ground, and every board can be
// worked out without guessing (solver.js). Mouse, touch, keyboard and controller. The board is drawn on a canvas; the
// long side of the big board follows the long side of the screen, also when a phone is turned mid-game.
import { createPads } from "../shared/pads.js";
import { makeBoard, deduce, neighbours } from "./solver.js";

const LEVELS = [
  { id: "small", name: "Small", w: 9, h: 9, mines: 10, base: 1000, par: 120, per: 5 },
  { id: "medium", name: "Medium", w: 16, h: 16, mines: 40, base: 4000, par: 400, per: 10 },
  { id: "large", name: "Large", w: 30, h: 16, mines: 99, base: 10000, par: 1000, per: 15 },
];
const COLORS = ["", "#5cb3ff", "#5fe39a", "#ff7d76", "#c79bff", "#ffb44d", "#4fe0dc", "#ffffff", "#b4bacd"];
const $ = (id) => document.getElementById(id), root = document.documentElement;
const params = new URLSearchParams(location.search), hex = (params.get("accent") || "").replace("#", ""), ACCENT = /^[0-9a-f]{6}$/i.test(hex) ? "#" + hex : "#00f2fe";
root.style.setProperty("--accent", ACCENT);
const TOUCH = matchMedia("(pointer: coarse)").matches; root.classList.toggle("touch", TOUCH); root.classList.toggle("framed", window.parent !== window);
const store = {
  get(k, d) { try { const v = localStorage.getItem("minesweeper." + k); return v === null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem("minesweeper." + k, JSON.stringify(v)); } catch { /* storage unavailable */ } },
};
function tell(msg) {
  try {
    if (window.chrome?.webview) window.chrome.webview.postMessage(msg);
    else if (window.parent !== window) window.parent.postMessage({ source: "minesweeper", ...msg }, location.origin);
  } catch { /* standalone */ }
}

// ---- Sound ----
const sound = {
  ctx: null, on: store.get("sound", true),
  ensure() { if (!this.on) return; try { this.ctx ??= new AudioContext(); if (this.ctx.state === "suspended") this.ctx.resume(); } catch { this.on = false; } },
  tone(f, to, t, vol, type = "sine", at = 0) {
    if (!this.on || !this.ctx) return; const c = this.ctx, o = c.createOscillator(), g = c.createGain(), s = c.currentTime + at;
    o.type = type; o.frequency.setValueAtTime(f, s); o.frequency.exponentialRampToValueAtTime(to, s + t); g.gain.setValueAtTime(vol, s); g.gain.exponentialRampToValueAtTime(0.0001, s + t); o.connect(g).connect(c.destination); o.start(s); o.stop(s + t);
  },
  dig(n) { this.tone(420 + Math.min(n, 40) * 9, 260, 0.08, 0.12, "triangle"); }, flag() { this.tone(620, 900, 0.07, 0.1, "square"); }, unflag() { this.tone(700, 440, 0.07, 0.08, "square"); },
  win() { [523, 659, 784, 1047].forEach((f, i) => this.tone(f, f, 0.28, 0.13, "triangle", i * 0.11)); },
  boom() {
    if (!this.on || !this.ctx) return; const c = this.ctx, b = c.createBuffer(1, c.sampleRate * 0.7, c.sampleRate), d = b.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / d.length) ** 3;
    const s = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain(); s.buffer = b; f.type = "lowpass"; f.frequency.value = 700; g.gain.value = 0.6; s.connect(f).connect(g).connect(c.destination); s.start(); this.tone(140, 38, 0.5, 0.4);
  },
};

// ---- The board ----
// phase: "ready" (choosing a size), "fresh" (nothing dug yet), "playing", "paused", "won", "lost"
const S = { phase: "ready", level: LEVELS[Math.min(2, Math.max(0, store.get("level", 0)))], ms: 0, hints: 0, open: [], flag: [], mines: null, num: null, around: [], cur: 0, showCur: false, hot: -1, hint: null, flagMode: false, was: "fresh", hit: -1, at: [], sparks: [] };
const canvas = $("board"), g = canvas.getContext("2d");
let dirty = true, animUntil = 0, press = null;
const now = () => performance.now(), live = () => S.phase === "playing" || S.phase === "fresh";
const clock = (ms) => { const s = Math.floor(ms / 1000); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; };
const exact = (ms) => `${clock(ms)}.${Math.floor(ms / 100) % 10}`;
const say = (text, cls = "") => { $("foot").className = cls; $("foot").replaceChildren(...(Array.isArray(text) ? text : [text])); };
const animate = (ms) => { animUntil = Math.max(animUntil, now() + ms); dirty = true; };

function newBoard(level = S.level) {
  const { w, h } = level, n = w * h; store.set("level", LEVELS.indexOf(level));
  Object.assign(S, { phase: "fresh", level, ms: 0, hints: 0, open: new Uint8Array(n), flag: new Uint8Array(n), mines: null, num: null, around: neighbours(w, h), cur: Math.floor(h / 2) * w + Math.floor(w / 2), hot: -1, hint: null, hit: -1, at: new Float64Array(n), sparks: [], fair: true });
  $("card").hidden = true; $("face").textContent = "🙂"; say(TOUCH ? "Tap anywhere to start" : "Dig anywhere to start"); canvas.focus(); layout(); status();
}
function reveal(from, list) {
  const w = S.level.w, t = now(), stack = [...list]; let count = 0;
  while (stack.length) {
    const i = stack.pop(); if (S.open[i] || S.flag[i]) continue;
    S.open[i] = 1; count++; S.at[i] = t + Math.hypot(i % w - from % w, ((i / w) | 0) - ((from / w) | 0)) * 22;
    if (S.mines[i]) { S.hit = i; return lose(); }
    if (!S.num[i]) for (const j of S.around[i]) if (!S.open[j]) stack.push(j);
  }
  if (count) { sound.dig(count); animate(1100); }
  let left = 0; for (let i = 0; i < S.open.length; i++) if (!S.open[i] && !S.mines[i]) left++;
  if (!left) win();
}
function dig(i) {
  if (!live()) return; S.hint = null; dirty = true;
  if (S.open[i]) return chord(i);
  if (S.flag[i]) return;
  if (S.phase === "fresh") { Object.assign(S, makeBoard(S.level.w, S.level.h, S.level.mines, i)); S.phase = "playing"; last = now(); say(S.fair ? "No guessing needed: this board can be worked out" : "This board may need a guess"); }
  reveal(i, [i]); status();
}
/** On a number with as many flags around it: digs the rest of the squares around it. */
function chord(i) {
  if (!S.num?.[i]) return; const flags = S.around[i].filter((j) => S.flag[j]).length, rest = S.around[i].filter((j) => !S.open[j] && !S.flag[j]);
  if (flags === S.num[i] && rest.length) { reveal(i, rest); status(); }
}
function flag(i) {
  if (!live() || S.open[i]) return; S.hint = null; S.flag[i] ^= 1; S.at[i] = now(); if (S.flag[i]) sound.flag(); else sound.unflag(); if (TOUCH) navigator.vibrate?.(18); animate(200); status();
}
function hint() {
  if (S.phase !== "playing") return;
  // Worked out from the numbers alone: flags may be wrong. Proved mines lead to more proofs, so go on until a square is safe.
  const known = new Uint8Array(S.open.length); let target;
  for (;;) {
    const f = deduce(S.open, S.num, known, S.around, S.level.mines), wrong = f.safe.find((i) => S.flag[i]);
    if (wrong !== undefined) { target = { i: wrong, text: "This flag is wrong: that square is safe" }; break; }
    if (f.safe.length) { const near = (i) => Math.hypot(i % S.level.w - S.cur % S.level.w, ((i / S.level.w) | 0) - ((S.cur / S.level.w) | 0)); target = { i: f.safe.sort((a, b) => near(a) - near(b))[0], text: "The numbers show this square is safe" }; break; }
    if (!f.mines.length) break;
    f.mines.forEach((i) => { known[i] = 1; });
  }
  if (!target) { const i = [...S.open.keys()].find((k) => !S.open[k] && !S.mines[k] && S.around[k].some((j) => S.open[j])) ?? [...S.open.keys()].find((k) => !S.open[k] && !S.mines[k]); target = { i, text: "The numbers don't settle it here, but this square is safe" }; }
  S.hints++; S.hint = target.i; S.cur = target.i; say(target.text + (S.hints === 1 ? ". With a hint, the time isn't kept" : "")); animate(4000);
}
function win() {
  S.phase = "won"; $("face").textContent = "😎"; for (let i = 0; i < S.open.length; i++) if (S.mines[i]) S.flag[i] = 1;
  const L = S.level, old = store.get("time." + L.id, 0), clean = !S.hints, best = clean && (!old || S.ms < old); if (best) store.set("time." + L.id, Math.round(S.ms));
  const score = L.base + (clean ? Math.max(0, Math.round((L.par - S.ms / 1000) * L.per)) : 0); tell({ type: "score", score });
  over("won", "Cleared!", `${exact(S.ms)}${best ? " · new best time" : old ? ` · best ${exact(old)}` : ""}${S.hints ? ` · ${S.hints} hint${S.hints > 1 ? "s" : ""}` : ""} · ${score.toLocaleString()} points`);
  sound.win(); if (!matchMedia("(prefers-reduced-motion: reduce)").matches) for (let i = 0; i < 90; i++) S.sparks.push({ x: Math.random(), y: -Math.random() * 0.4, vx: (Math.random() - 0.5) * 0.12, vy: 0.35 + Math.random() * 0.4, r: Math.random() * 6, c: [ACCENT, "#ffc53d", "#5fe39a", "#ff7d76", "#c79bff"][i % 5] });
  animate(3600);
}
function lose() {
  S.phase = "lost"; $("face").textContent = "😵"; const w = S.level.w, t = now();
  for (let i = 0; i < S.open.length; i++) if (S.mines[i] && i !== S.hit) S.at[i] = t + 150 + Math.hypot(i % w - S.hit % w, ((i / w) | 0) - ((S.hit / w) | 0)) * 45;
  let safe = 0; for (let i = 0; i < S.open.length; i++) if (S.open[i] && !S.mines[i]) safe++;
  over("lost", "Boom!", `${Math.floor(safe / (S.open.length - S.level.mines) * 100)}% cleared in ${clock(S.ms)}`); sound.boom(); if (TOUCH) navigator.vibrate?.(120); animate(2600);
}
function over(cls, title, text) {
  const b = document.createElement("b"), s = document.createElement("span"), again = document.createElement("button"), sizes = document.createElement("button"); b.textContent = title; s.textContent = text;
  again.textContent = "Play again"; again.className = "main"; again.onclick = () => newBoard(); sizes.textContent = "Sizes"; sizes.onclick = choose; say([b, s, again, sizes], cls); layout(); status();
}
function status() { let f = 0; for (const x of S.flag) f += x; $("left").textContent = S.level.mines - f; $("time").textContent = clock(S.ms); $("hint").disabled = S.phase !== "playing"; $("hint").style.opacity = S.phase === "playing" ? 1 : 0.45; dirty = true; }

// ---- Start and pause card ----
const tiles = LEVELS.map((L) => { const b = document.createElement("button"); b.type = "button"; b.onclick = () => { sound.ensure(); newBoard(L); }; $("levels").append(b); return b; });
function pickLevel(k) { S.level = LEVELS[(k + 3) % 3]; tiles.forEach((b, i) => b.classList.toggle("on", LEVELS[i] === S.level)); }
function choose() {
  S.phase = "ready"; $("card").hidden = false; $("card-title").textContent = "Minesweeper"; $("card-line").hidden = false; $("levels").hidden = false; $("go").textContent = "Play"; $("quit").hidden = true; $("go").focus();
  LEVELS.forEach((L, i) => { const t = store.get("time." + L.id, 0); tiles[i].innerHTML = `<b>${L.name}</b><span>${L.w} × ${L.h}, ${L.mines} mines</span><i>${t ? "Best " + exact(t) : "No time yet"}</i>`; }); pickLevel(LEVELS.indexOf(S.level));
}
// The board is covered while paused, so stopping the clock doesn't buy thinking time.
function pause() { if (S.phase !== "playing") return; S.phase = "paused"; endPress(); $("card").hidden = false; $("card-title").textContent = "Paused"; $("card-line").hidden = true; $("levels").hidden = true; $("go").textContent = "Resume"; $("quit").hidden = false; $("go").focus(); dirty = true; }
function resume() { S.phase = "playing"; last = now(); $("card").hidden = true; canvas.focus(); dirty = true; }
function go() { sound.ensure(); if (S.phase === "paused") resume(); else newBoard(); }
$("go").onclick = go; $("quit").onclick = choose; $("leave").onclick = () => tell({ type: "back" }); $("hint").onclick = () => { hint(); canvas.focus(); };
$("face").onclick = () => { if (S.phase !== "ready" && S.phase !== "paused") newBoard(); };
$("flagmode").onclick = () => { S.flagMode = !S.flagMode; $("flagmode").setAttribute("aria-pressed", S.flagMode); };

// ---- Drawing ----
let cell = 30, ox = 0, oy = 0, flip = false, cw = 0, ch = 0;
function layout() {
  const r = $("field").getBoundingClientRect(), dpr = Math.min(3, devicePixelRatio || 1); cw = r.width; ch = r.height; canvas.width = Math.round(cw * dpr); canvas.height = Math.round(ch * dpr); g.setTransform(dpr, 0, 0, dpr, 0, 0);
  const { w, h } = S.level; flip = w !== h && ch > cw; const vw = flip ? h : w, vh = flip ? w : h; cell = Math.max(8, Math.min(56, Math.floor(Math.min(cw / vw, ch / vh) * 2) / 2)); ox = (cw - cell * vw) / 2; oy = (ch - cell * vh) / 2; dirty = true;
}
const place = (i) => { const x = i % S.level.w, y = (i / S.level.w) | 0; return flip ? [ox + y * cell, oy + x * cell] : [ox + x * cell, oy + y * cell]; };
function cellAt(e) {
  const r = canvas.getBoundingClientRect(); let x = Math.floor((e.clientX - r.left - ox) / cell), y = Math.floor((e.clientY - r.top - oy) / cell); if (flip) [x, y] = [y, x];
  return x >= 0 && y >= 0 && x < S.level.w && y < S.level.h ? y * S.level.w + x : -1;
}
const box = (x, y, w, r, c) => { g.fillStyle = c; g.beginPath(); g.roundRect(x, y, w, w, r); g.fill(); };
function drawMine(cx, cy, r) {
  g.strokeStyle = g.fillStyle = "#0b0d16"; g.lineWidth = r * 0.28; g.lineCap = "round"; g.beginPath(); for (let a = 0; a < 4; a++) { const c = Math.cos(a * Math.PI / 4) * r * 1.3, s = Math.sin(a * Math.PI / 4) * r * 1.3; g.moveTo(cx - c, cy - s); g.lineTo(cx + c, cy + s); } g.stroke();
  g.beginPath(); g.arc(cx, cy, r, 0, 7); g.fill(); g.fillStyle = "rgba(255,255,255,.75)"; g.beginPath(); g.arc(cx - r * 0.35, cy - r * 0.35, r * 0.24, 0, 7); g.fill();
}
function drawFlag(cx, cy, s) {
  g.strokeStyle = "#fff"; g.lineWidth = s * 0.09; g.lineCap = "round"; g.beginPath(); g.moveTo(cx - s * 0.16, cy - s * 0.3); g.lineTo(cx - s * 0.16, cy + s * 0.3); g.stroke();
  g.fillStyle = "#ff5a52"; g.beginPath(); g.moveTo(cx - s * 0.12, cy - s * 0.32); g.lineTo(cx + s * 0.3, cy - s * 0.12); g.lineTo(cx - s * 0.12, cy + s * 0.08); g.fill();
}
function draw(t) {
  g.clearRect(0, 0, cw, ch); if (S.phase === "ready" || S.phase === "paused") return;
  const gap = Math.max(1, cell * 0.05), r = cell * 0.17, s = cell - gap, lit = new Set();
  if (press && press.i >= 0 && live()) { if (S.open[press.i]) S.around[press.i].forEach((j) => lit.add(j)); else lit.add(press.i); }
  g.textAlign = "center"; g.textBaseline = "middle"; g.font = `800 ${Math.round(cell * 0.6)}px "Segoe UI", system-ui, sans-serif`;
  for (let i = 0; i < S.open.length; i++) {
    const [px, py] = place(i), x = px + gap / 2, y = py + gap / 2, cx = px + cell / 2, cy = py + cell / 2, since = t - S.at[i], mine = S.phase === "lost" && S.mines[i] && since > 0;
    if (mine && !S.flag[i] || i === S.hit) { box(x, y, s, r, i === S.hit ? "#ff4038" : "#7c3340"); drawMine(cx, cy, cell * 0.22 * Math.min(1, 0.4 + since / 160)); continue; }
    if (S.open[i] && since > 0) {
      box(x, y, s, r, "#171a27"); if (since < 160) { g.globalAlpha = 1 - since / 160; box(x, y, s, r, ACCENT); g.globalAlpha = 1; }
      if (S.num[i]) { g.fillStyle = COLORS[S.num[i]]; g.fillText(S.num[i], cx, cy + cell * 0.03); } continue;
    }
    const down = lit.has(i) && !S.flag[i]; box(x, y, s, r, down ? "#2c3148" : "#2f3550"); if (!down) box(x, y, s - Math.max(1, cell * 0.06), r, i === S.hot && live() ? "#59638f" : "#454d72");
    if (S.flag[i]) { const k = since < 140 && since >= 0 ? 1.5 - since / 280 : 1; drawFlag(cx, cy, cell * k); if (S.phase === "lost" && !S.mines[i]) { g.strokeStyle = "#fff"; g.lineWidth = cell * 0.09; g.beginPath(); g.moveTo(px + cell * 0.2, py + cell * 0.2); g.lineTo(px + cell * 0.8, py + cell * 0.8); g.moveTo(px + cell * 0.8, py + cell * 0.2); g.lineTo(px + cell * 0.2, py + cell * 0.8); g.stroke(); } }
  }
  const ring = (i, c, lw) => { const [x, y] = place(i); g.strokeStyle = c; g.lineWidth = lw; g.beginPath(); g.roundRect(x + lw / 2, y + lw / 2, cell - lw, cell - lw, r); g.stroke(); };
  if (S.hint !== null) ring(S.hint, "#5fe39a", cell * (0.11 + 0.04 * Math.sin(t / 130)));
  if (S.showCur && live()) ring(S.cur, "#fff", Math.max(2.5, cell * 0.09));
  for (const p of S.sparks) { g.save(); g.translate(p.x * cw, p.y * ch); g.rotate(p.r); g.fillStyle = p.c; g.fillRect(-4, -2.5, 8, 5); g.restore(); }
}

// ---- Mouse and touch ----
function endPress() { if (press) clearTimeout(press.timer); press = null; dirty = true; }
canvas.addEventListener("contextmenu", (e) => e.preventDefault());
canvas.addEventListener("pointerdown", (e) => {
  e.preventDefault(); sound.ensure(); canvas.focus(); const i = cellAt(e); if (!live()) return; S.showCur = false; if (press) { endPress(); return; } if (i < 0) return; S.cur = i;
  if (e.pointerType === "mouse") { if (e.button === 2) flag(i); else if (e.button === 1) chord(i); else press = { i, start: i, id: e.pointerId, mouse: true }; dirty = true; return; }
  // A finger: a tap digs (or flags, with the Flag button on), holding does the other; sliding off the square does nothing.
  press = { i, start: i, id: e.pointerId }; press.timer = setTimeout(() => { endPress(); if (S.flagMode) dig(i); else flag(i); }, 380); dirty = true;
});
canvas.addEventListener("pointermove", (e) => {
  const i = cellAt(e); if (e.pointerType === "mouse" && i !== S.hot) { S.hot = i; dirty = true; } if (!press || press.id !== e.pointerId || i === press.i) return;
  if (press.mouse) { press.i = i; dirty = true; } else endPress();
});
canvas.addEventListener("pointerup", (e) => { if (!press || press.id !== e.pointerId) return; const { i, mouse } = press; endPress(); if (i < 0) return; S.cur = i; if (!mouse && S.flagMode && !S.open[i]) flag(i); else dig(i); });
canvas.addEventListener("pointercancel", endPress); canvas.addEventListener("pointerleave", () => { S.hot = -1; dirty = true; });

// ---- Keyboard and controller ----
function move(dx, dy) { if (!live()) return; if (flip) [dx, dy] = [dy, dx]; const { w, h } = S.level; const x = (S.cur % w + dx + w) % w, y = (((S.cur / w) | 0) + dy + h) % h; S.cur = y * w + x; S.showCur = true; dirty = true; }
const ARROWS = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1], a: [-1, 0], d: [1, 0], w: [0, -1], s: [0, 1] };
addEventListener("keydown", (e) => {
  if (e.ctrlKey || e.altKey || e.metaKey) return; const key = e.key.length === 1 ? e.key.toLowerCase() : e.key, way = ARROWS[key], act = key === " " || key === "Enter"; sound.ensure();
  if (key === "Escape") { tell({ type: "back" }); return; }
  if (key === "m") { sound.on = !sound.on; store.set("sound", sound.on); sound.ensure(); say(sound.on ? "Sound on" : "Sound off"); return; }
  if (act && document.activeElement?.tagName === "BUTTON" && document.activeElement !== $("go")) return; // the button in focus takes it
  if (way || act) e.preventDefault(); if (e.repeat && !way) return;
  if (S.phase === "ready") { if (way) { pickLevel(LEVELS.indexOf(S.level) + (way[0] || way[1])); $("go").focus(); } else if (act) go(); else if ("123".includes(key)) newBoard(LEVELS[key - 1]); return; }
  if (S.phase === "paused") { if (act || key === "p") resume(); return; }
  if (key === "n") return newBoard();
  if (!live()) { if (act) newBoard(); return; }
  if (way) move(...way); else if (act) { S.showCur = true; dig(S.cur); } else if (key === "f") { S.showCur = true; flag(S.cur); } else if (key === "h") hint(); else if (key === "p") pause();
});
const pads = createPads(1); let held = "", nextStep = 0;
function pollPads(t) {
  const [p] = pads(); if (!p.connected) return; const on = (...n) => n.some((b) => p.pressed(b)), way = ["left", "right", "up", "down"].filter((d) => p.held[d]).join(), step = way && (way !== held || t >= nextStep);
  if (step) nextStep = t + (way !== held ? 260 : 75); held = way;
  const dx = (p.held.right ? 1 : 0) - (p.held.left ? 1 : 0), dy = (p.held.down ? 1 : 0) - (p.held.up ? 1 : 0);
  if (on("a", "b", "x", "y", "start")) sound.ensure();
  if (S.phase === "ready") { if (step) pickLevel(LEVELS.indexOf(S.level) + (dx || dy)); if (on("a", "start")) go(); else if (on("b")) tell({ type: "back" }); return; }
  if (S.phase === "paused") { if (on("a", "start")) resume(); else if (on("b")) choose(); return; }
  if (!live()) { if (on("a", "start")) newBoard(); else if (on("b")) choose(); return; }
  if (step) move(dx, dy); if (on("a")) { S.showCur = true; dig(S.cur); } else if (on("b", "x")) { S.showCur = true; flag(S.cur); } else if (on("y")) hint(); else if (on("start")) pause();
}
addEventListener("blur", pause); document.addEventListener("visibilitychange", () => { if (document.hidden) pause(); });
for (const name of ["gesturestart", "dblclick"]) document.addEventListener(name, (e) => e.preventDefault(), { passive: false });
new ResizeObserver(layout).observe($("field"));

let last = now(), shown = -1;
(function frame() {
  requestAnimationFrame(frame); const t = now(), dt = t - last; last = t; pollPads(t);
  if (S.phase === "playing") { S.ms += dt; const s = Math.floor(S.ms / 1000); if (s !== shown) { shown = s; $("time").textContent = clock(S.ms); } }
  for (const p of S.sparks) { p.x += p.vx * dt / 1000; p.y += p.vy * dt / 1000; p.r += dt / 200; } if (S.sparks.length) S.sparks = S.sparks.filter((p) => p.y < 1.1);
  if (dirty || t < animUntil || S.hint !== null) { dirty = t < animUntil; draw(t); }
})();
choose(); layout(); tell({ type: "ready" });
window.__mines = { S, LEVELS, dig, flag, hint, newBoard, choose, makeBoard, place, get cell() { return cell; } };
