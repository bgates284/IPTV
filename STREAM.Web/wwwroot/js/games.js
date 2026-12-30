// Built-in games, ported from Games.cs: a shared loop (fixed logical play area scaled to fit, Space to start,
// P to pause, automatic pause when hidden or unfocused) and eleven games. Best scores persist locally.
import { colors } from "./theme.js";
import { load, save } from "./store.js";
import { createPads } from "../games/shared/pads.js";

// ---- Scores ---------------------------------------------------------------------------------------------
const scores = load("games", {});
export const best = (game) => scores[game] ?? 0;
export function submit(game, score) { if (score <= best(game)) return false; scores[game] = score; save("games", scores); return true; }

// ---- Drawing helpers ------------------------------------------------------------------------------------
const PINK = [255, 77, 141], VIOLET = [155, 109, 255], AMBER = [255, 184, 77], MINT = [72, 230, 160], BLUE = [90, 140, 255], ORANGE = [255, 132, 90], WHITE = [255, 255, 255];
const accent = () => colors.accent ?? [0, 242, 254];
const muted = () => colors.muted ?? [140, 146, 172];
const rgba = (c, a = 255) => `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${Math.max(0, Math.min(255, a)) / 255})`;
const lighten = (c, t) => c.map((v) => v + (255 - v) * t);
const darken = (c, t) => c.map((v) => v * (1 - t));
const fmt = (n) => Math.round(n).toLocaleString("en-US");
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const rand = Math.random;

function roundRect(g, x, y, w, h, r) { g.beginPath(); g.roundRect(x, y, w, h, Math.max(0, Math.min(r, w / 2, h / 2))); }
function fillRound(g, x, y, w, h, r, style) { roundRect(g, x, y, w, h, r); g.fillStyle = style; g.fill(); }
function glow(g, x, y, radius, c, alpha = 255) {
  const grad = g.createRadialGradient(x, y, 0, x, y, radius * 2.2);
  grad.addColorStop(0, rgba(c, 90 * alpha / 255)); grad.addColorStop(1, rgba(c, 0));
  g.fillStyle = grad; g.beginPath(); g.arc(x, y, radius * 2.2, 0, Math.PI * 2); g.fill();
  g.fillStyle = rgba(c, alpha); g.beginPath(); g.arc(x, y, radius, 0, Math.PI * 2); g.fill();
}
function say(g, text, size, bold, color, y, width, x = 0, align = "center") {
  if (!text) return;
  g.font = `${bold ? "700 " : ""}${size}px "Segoe UI", system-ui, sans-serif`;
  g.fillStyle = typeof color === "string" ? color : rgba(color); g.textBaseline = "top";
  g.textAlign = align === "center" ? "center" : align === "far" ? "right" : "left";
  g.fillText(text, align === "center" ? x + width / 2 : align === "far" ? x + width : x, y + size * 0.12);
}
function poly(g, pts) { g.beginPath(); pts.forEach(([x, y], i) => i ? g.lineTo(x, y) : g.moveTo(x, y)); g.closePath(); }

// ---- Base -----------------------------------------------------------------------------------------------
// Player 1 plays with the keyboard, the mouse or touch and the first controller. A second player joins on the start
// screen (Ⓐ on a second controller, or 2 on the keyboard) and plays with that controller or W A S D with F, G and H.
const PAD_BUTTONS = ["up", "down", "left", "right", "a", "b", "x", "y", "l1", "r1", "select"];
const P2_KEYS = { w: "up", s: "down", a: "left", d: "right", f: "a", g: "b", h: "x" };
const P2 = [255, 77, 141];
class Game {
  phase = "ready"; score = 0; newBest = false; players = 1; pads = 0;
  get two() { return this.players === 2; }
  get overTitle() { return "Game over"; }
  get scoreLine() { return `Score ${fmt(this.score)}   ·   Best ${fmt(best(this.title))}`; }
  /** What two players do together, for the start screen. */
  get twoMode() { return "together"; }
  /** The key a controller button stands for in this game: directions are the arrow keys and Ⓐ is Space. */
  padKey(button) { return { up: "ArrowUp", down: "ArrowDown", left: "ArrowLeft", right: "ArrowRight", a: " " }[button]; }
  /** Whether held left and right repeat as a held key does (Stackfall moves a piece along). */
  get repeatSideways() { return false; }
  key() { }
  key2() { }
  pointer() { }
  /** A finger on the canvas, sliding: only touch, never the mouse. */
  drag() { }
  /** Ends the game. Best scores are kept for one player only. */
  endGame() { this.phase = "over"; this.newBest = !this.two && submit(this.title, this.score); this.releasePads(); }
  begin() { this.score = 0; this.newBest = false; this.restart(); this.phase = "playing"; this.padHeld = null; }
  keyDown(k) {
    if (this.phase === "ready" || this.phase === "over") {
      if (k === "1") this.players = 1;
      else if (k === "2") this.players = 2;
      else if (k === " " || k === "Enter") this.begin();
      return;
    }
    if (k === "p" || k === "P" || (this.phase === "paused" && (k === " " || k === "Enter"))) { if (this.phase === "paused") this.resume(); else this.pause(); return; }
    if (this.phase === "playing") this.keyboard(k, true);
  }
  keyUp(k) { if (this.phase === "playing") this.keyboard(k, false); }
  keyboard(k, down) {
    const p2 = this.two && k.length === 1 ? P2_KEYS[k.toLowerCase()] : null;
    if (!p2) { this.key(k, down); return; }
    const key = this.padKey(p2); if (key) this.key2(key, down);
  }
  pause() { if (this.phase !== "playing") return; this.releasePads(); this.phase = "paused"; }
  resume() { this.phase = "playing"; this.padHeld = null; }
  /** Lets go of every controller button the game still thinks is held, so nothing sticks across a pause. */
  releasePads() {
    (this.padHeld ?? []).forEach((held, p) => { for (const b of PAD_BUTTONS) { const key = held[b] && this.padKey(b); if (key) (p ? this.key2 : this.key).call(this, key, false); } });
    this.padHeld = null;
  }
  /** Called every frame with each player's controller (see games/shared/pads.js). Returns "back" if a player asked to leave. */
  pad(states, dt) {
    this.pads = states.filter((s) => s.connected).length;
    // Buttons held when play starts or resumes do nothing until pressed again.
    if (this.phase === "playing" && !this.padHeld) { this.padHeld = states.map((s) => ({ ...s.held })); this.repeatIn = [0.17, 0.17]; return; }
    for (let p = 0; p < states.length; p++) {
      const s = states[p], pressed = (n) => s.pressed(n);
      if (this.phase === "ready" || this.phase === "over") {
        // A second controller joins with Ⓐ or Start, and leaves again with Ⓑ.
        if (p === 1 && !this.two && (pressed("a") || pressed("start"))) { this.players = 2; continue; }
        if (p === 1 && this.two && pressed("b")) { this.players = 1; continue; }
        if (pressed("a") || pressed("start")) { this.begin(); return; }
        if (p === 0 && pressed("b")) return "back";
        continue;
      }
      if (this.phase === "paused") {
        if (pressed("a") || pressed("start")) { this.resume(); return; }
        if (pressed("b")) return "back";
        continue;
      }
      if (pressed("start")) { this.pause(); return; }
      const was = this.padHeld[p] ?? {};
      if (p === 1 && !this.two) { this.padHeld[p] = { ...s.held }; continue; }
      for (const b of PAD_BUTTONS) {
        if (!!s.held[b] === !!was[b]) continue;
        const key = this.padKey(b);
        if (key) (p ? this.key2 : this.key).call(this, key, !!s.held[b]);
        if (this.phase !== "playing") return;
      }
      this.padHeld[p] = { ...s.held };
      // Held left or right repeats like a held key, after a short wait.
      const side = s.held.left ? "left" : s.held.right ? "right" : null;
      if (!this.repeatSideways || !side || pressed(side)) { this.repeatIn[p] = 0.17; continue; }
      if ((this.repeatIn[p] -= dt) <= 0) { this.repeatIn[p] = 0.05; (p ? this.key2 : this.key).call(this, this.padKey(side), true); }
    }
  }
  draw(g) {
    const { w, h } = this.logical;
    fillRound(g, 0, 0, w, h, 18, "rgb(20,23,35)");
    g.save(); roundRect(g, 0, 0, w, h, 18); g.clip(); this.render(g); g.restore();
    if (this.phase === "playing") return;
    fillRound(g, 0, 0, w, h, 18, `rgba(10,12,20,${(this.phase === "paused" ? 150 : 185) / 255})`);
    const mid = h / 2, pads = this.pads > 0;
    const heading = this.phase === "ready" ? this.title : this.phase === "paused" ? "Paused" : this.overTitle;
    const line = TOUCH && this.phase !== "over" ? (this.phase === "ready" ? "Tap to start" : "Tap to carry on") : this.phase === "ready" ? (pads ? "Press Space or Ⓐ to start" : "Press Space to start")
      : this.phase === "paused" ? (pads ? "Press P or Ⓐ to resume   ·   Ⓑ  back to Games" : "Press P to resume")
      : (this.newBest ? "New best!   ·   " : "") + this.scoreLine;
    const hint = this.phase === "over" ? TOUCH ? "Tap to play again" : (pads ? "Press Space or Ⓐ to play again" : "Press Space to play again") : this.phase === "ready" && !this.two && best(this.title) > 0 ? `Best ${fmt(best(this.title))}` : "";
    // A phone held upright shows a wide game small: bigger words, and the way to a bigger picture.
    const small = TOUCH && w > 500 && innerHeight > innerWidth, k = small ? 1.7 : 1;
    say(g, heading, 40 * k, true, WHITE, mid - 60 * k, w);
    if (small && this.phase === "ready") say(g, "Turn your phone sideways for a bigger picture", 24, false, muted(), h - 56, w);
    say(g, line, 18 * k, false, this.newBest && this.phase === "over" ? accent() : [210, 214, 228], mid + 2, w);
    say(g, hint, 14 * k, false, muted(), mid + 40 * k, w);
    if ((this.phase === "ready" || this.phase === "over") && (!TOUCH || this.pads > 1 || this.two)) {
      const who = TOUCH && !this.pads ? "2 players: each slides a finger on their own side" : this.two ? `2 players, ${this.twoMode}  ·  P2: controller 2, or W A S D + F G  ·  1 for one player`
        : this.pads > 1 ? "Player 2: press Ⓐ on controller 2, or press 2" : "Press 2 for two players";
      say(g, who, 13 * k, false, this.two ? P2 : muted(), mid + 70 * k, w);
    }
  }
}
// RALLY — paddle-and-ball duel against the computer. First to 7; the ball speeds up through each rally.
class Rally extends Game {
  static W = 800; static H = 500;
  title = "Rally"; logical = { w: 800, h: 500 };
  constructor() { super(); this.restart(); }
  get twoMode() { return "versus"; }
  get overTitle() { return this.two ? (this.pp > this.cp ? "Player 1 wins!" : "Player 2 wins!") : this.pp > this.cp ? "You win!" : "Computer wins"; }
  get scoreLine() { return `${this.pp} – ${this.cp}   ·   Longest rally ${this.longest}` + (this.two ? "" : `   ·   Best ${best(this.title)}`); }
  restart() { const H = 500, PH = 92; this.py = this.cy = (H - PH) / 2; this.pp = this.cp = this.longest = 0; this.up = this.down = this.up2 = this.down2 = false; this.serve(rand() < 0.5 ? -1 : 1); }
  serve(dir) { this.bx = 400; this.by = 250; this.rally = 0; this.delay = 0.9; const a = rand() * 0.8 - 0.4; this.vx = dir * 380 * Math.cos(a); this.vy = 380 * Math.sin(a); }
  key(k, d) { if (k === "ArrowUp" || k === "w") this.up = d; if (k === "ArrowDown" || k === "s") this.down = d; }
  key2(k, d) { if (k === "ArrowUp") this.up2 = d; if (k === "ArrowDown") this.down2 = d; }
  // By touch the paddle goes where the finger is; two players each have a half of the screen.
  drag(x, y) { if (this.phase !== "playing") return; const at = clamp(y - 46, 10, 398); if (this.two && x > 400) this.cy = at; else this.py = at; }
  step(dt) {
    const W = 800, H = 500, PW = 12, PH = 92, B = 12;
    this.py = clamp(this.py + ((this.down ? 1 : 0) - (this.up ? 1 : 0)) * 560 * dt, 10, H - PH - 10);
    if (this.two) this.cy = clamp(this.cy + ((this.down2 ? 1 : 0) - (this.up2 ? 1 : 0)) * 560 * dt, 10, H - PH - 10);
    else {
      // The computer tracks the ball only while it approaches, a little slower than the ball can get.
      const aim = this.vx > 0 ? this.by - PH / 2 + Math.sin(this.rally * 1.7) * 22 : (H - PH) / 2;
      const cs = Math.min(330 + this.rally * 14, 520);
      this.cy = clamp(this.cy + clamp(aim - this.cy, -cs * dt, cs * dt), 10, H - PH - 10);
    }
    if (this.delay > 0) { this.delay -= dt; return; }
    this.bx += this.vx * dt; this.by += this.vy * dt;
    if (this.by < B / 2) { this.by = B / 2; this.vy = Math.abs(this.vy); }
    if (this.by > H - B / 2) { this.by = H - B / 2; this.vy = -Math.abs(this.vy); }
    if (this.vx < 0 && this.bx - B / 2 <= 34 + PW && this.bx > 20 && this.by > this.py - B / 2 && this.by < this.py + PH + B / 2) this.bounce(this.py, 1, 34 + PW + B / 2);
    if (this.vx > 0 && this.bx + B / 2 >= W - 34 - PW && this.bx < W - 20 && this.by > this.cy - B / 2 && this.by < this.cy + PH + B / 2) this.bounce(this.cy, -1, W - 34 - PW - B / 2);
    if (this.bx < -20) { this.cp++; this.point(-1); } else if (this.bx > W + 20) { this.pp++; this.point(1); }
  }
  bounce(paddleY, dir, x) {
    const off = clamp((this.by - (paddleY + 46)) / 46, -1, 1);
    const speed = Math.min(Math.hypot(this.vx, this.vy) * 1.06, 950);
    this.vx = dir * speed * Math.cos(off); this.vy = speed * Math.sin(off); this.bx = x;
    this.rally++; this.longest = Math.max(this.longest, this.rally);
  }
  point(scorer) { if (this.pp >= 7 || this.cp >= 7) { this.score = this.longest; this.endGame(); return; } this.serve(-scorer); }
  render(g) {
    const W = 800, H = 500, A = accent(), M = muted();
    g.fillStyle = rgba(A, 40); for (let y = 14; y < H; y += 28) { g.beginPath(); g.arc(W / 2, y + 3, 3, 0, 7); g.fill(); }
    say(g, String(this.pp), 64, true, rgba(A, 60), 26, W / 2 - 40, 0, "far");
    say(g, String(this.cp), 64, true, rgba(M, 60), 26, W / 2 - 40, W / 2 + 40, "near");
    say(g, this.rally > 1 ? `rally ${this.rally}` : "", 14, false, M, H - 34, W);
    fillRound(g, 34, this.py, 12, 92, 6, rgba(A));
    fillRound(g, W - 46, this.cy, 12, 92, 6, this.two ? rgba(P2) : "rgb(200,206,225)");
    if (this.two) { say(g, "P1", 13, true, A, H - 34, 100, 20, "near"); say(g, "P2", 13, true, P2, H - 34, 100, W - 120, "far"); }
    glow(g, this.bx, this.by, 6, WHITE);
  }
  static preview(g, r) {
    g.fillStyle = rgba(accent(), 50); for (let y = r.y + 8; y < r.y + r.h - 6; y += 16) { g.beginPath(); g.arc(r.x + r.w / 2, y + 2, 2, 0, 7); g.fill(); }
    g.fillStyle = rgba(accent()); g.fillRect(r.x + 18, r.y + r.h * 0.3, 7, r.h * 0.32);
    g.fillStyle = "rgb(200,206,225)"; g.fillRect(r.x + r.w - 25, r.y + r.h * 0.45, 7, r.h * 0.32);
    glow(g, r.x + r.w * 0.62, r.y + r.h * 0.4, 5, WHITE);
  }
}

// STACKFALL — falling-block puzzle: rotate and place pieces, fill rows to clear them; faster each level.
const SHAPES = [
  [[0, 0, 0, 0], [1, 1, 1, 1], [0, 0, 0, 0], [0, 0, 0, 0]], [[1, 1], [1, 1]], [[0, 1, 0], [1, 1, 1], [0, 0, 0]],
  [[0, 1, 1], [1, 1, 0], [0, 0, 0]], [[1, 1, 0], [0, 1, 1], [0, 0, 0]], [[1, 0, 0], [1, 1, 1], [0, 0, 0]], [[0, 0, 1], [1, 1, 1], [0, 0, 0]],
];
const stackColors = () => [accent(), AMBER, VIOLET, MINT, PINK, BLUE, ORANGE];
function block(g, x, y, size, c, alpha = 255) {
  const grad = g.createLinearGradient(0, y, 0, y + size);
  grad.addColorStop(0, rgba(lighten(c, 0.35), alpha)); grad.addColorStop(1, rgba(darken(c, 0.15), alpha));
  fillRound(g, x + 1.5, y + 1.5, size - 3, size - 3, 5, grad);
}
// One player's well: its stack, falling piece and score. With two players, clearing two or more rows at once
// pushes rubbish rows up the other well, and the first to top out loses.
const RUBBISH = 8;
class Well {
  constructor(game) {
    this.game = game; this.board = Array.from({ length: 20 }, () => Array(10).fill(0)); this.bag = [];
    this.score = 0; this.lines = 0; this.level = 1; this.flashes = []; this.soft = false; this.incoming = 0; this.out = false;
    this.nextKind = this.draw(); this.spawn();
  }
  draw() { if (!this.bag.length) this.bag = [0, 1, 2, 3, 4, 5, 6].sort(() => rand() - 0.5); return this.bag.shift(); }
  spawn() {
    this.kind = this.nextKind; this.nextKind = this.draw(); this.piece = SHAPES[this.kind].map((r) => r.slice());
    this.px = Math.floor((10 - this.piece[0].length) / 2); this.py = this.kind === 0 ? -1 : 0; this.fall = 0; this.lock = 0;
    if (!this.fits(this.piece, this.px, this.py)) this.out = true;
  }
  fits(s, x, y) {
    for (let r = 0; r < s.length; r++) for (let c = 0; c < s[r].length; c++) {
      if (!s[r][c]) continue;
      const bx = x + c, by = y + r;
      if (bx < 0 || bx >= 10 || by >= 20 || (by >= 0 && this.board[by][bx])) return false;
    }
    return true;
  }
  rotate(s) { const n = s.length, t = Array.from({ length: n }, () => Array(n).fill(0)); for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) t[c][n - 1 - r] = s[r][c]; return t; }
  key(k, d) {
    if (this.out) return;
    if (k === "ArrowDown") { this.soft = d; return; }
    if (!d) return;
    if (k === "ArrowLeft" && this.fits(this.piece, this.px - 1, this.py)) { this.px--; this.lock = 0; }
    else if (k === "ArrowRight" && this.fits(this.piece, this.px + 1, this.py)) { this.px++; this.lock = 0; }
    else if (k === "ArrowUp" || k === "x") {
      const t = this.rotate(this.piece);
      for (const [dx, dy] of [[0, 0], [-1, 0], [1, 0], [-2, 0], [2, 0], [0, -1]]) if (this.fits(t, this.px + dx, this.py + dy)) { this.piece = t; this.px += dx; this.py += dy; this.lock = 0; break; }
    } else if (k === " ") { let n = 0; while (this.fits(this.piece, this.px, this.py + 1)) { this.py++; n++; } this.score += n * 2; this.lockPiece(); }
  }
  step(dt) {
    if (this.out) return;
    const now = performance.now() / 1000; this.flashes = this.flashes.filter((f) => f.t >= now - 0.25);
    const interval = this.soft ? 0.035 : Math.max(0.06, 0.8 - (this.level - 1) * 0.07);
    if (!this.fits(this.piece, this.px, this.py + 1)) { this.lock += dt; if (this.lock > 0.45) this.lockPiece(); return; }
    this.fall += dt;
    while (this.fall >= interval && this.fits(this.piece, this.px, this.py + 1)) { this.fall -= interval; this.py++; if (this.soft) this.score++; }
  }
  lockPiece() {
    const s = this.piece;
    for (let r = 0; r < s.length; r++) for (let c = 0; c < s[r].length; c++) if (s[r][c] && this.py + r >= 0) this.board[this.py + r][this.px + c] = this.kind + 1;
    let cleared = 0;
    for (let r = 19; r >= 0; r--) {
      if (!this.board[r].every((v) => v)) continue;
      cleared++; this.flashes.push({ row: r, t: performance.now() / 1000 });
      this.board.splice(r, 1); this.board.unshift(Array(10).fill(0)); r++;
    }
    if (cleared) { this.score += [0, 100, 250, 450, 700][cleared] * this.level; this.lines += cleared; this.level = 1 + Math.floor(this.lines / 10); }
    // Two or more rows at once send rubbish to the other well; clearing rows first cancels rubbish on its way here.
    let send = cleared >= 2 ? (cleared === 4 ? 4 : cleared - 1) : 0;
    const cancel = Math.min(send, this.incoming); this.incoming -= cancel; send -= cancel;
    if (send > 0) this.game.sendRubbish(this, send);
    if (!cleared && this.incoming > 0) this.raiseRubbish();
    this.spawn();
  }
  /** Pushes the waiting rubbish rows up from the bottom, each with one gap. */
  raiseRubbish() {
    const n = Math.min(this.incoming, 19), gap = Math.floor(rand() * 10); this.incoming = 0;
    this.board.splice(0, n);
    for (let i = 0; i < n; i++) this.board.push(Array.from({ length: 10 }, (_, c) => (c === gap ? 0 : RUBBISH)));
  }
  render(g, BX, label, name, showBest, live) {
    const S = 28, BY = 24, cols = stackColors(), M = muted(), PANEL = 176;
    fillRound(g, BX - 4, BY - 4, 10 * S + 8, 20 * S + 8, 10, "rgb(14,16,26)");
    g.strokeStyle = "rgba(255,255,255,0.086)"; g.lineWidth = 1;
    for (let c = 1; c < 10; c++) { g.beginPath(); g.moveTo(BX + c * S, BY); g.lineTo(BX + c * S, BY + 20 * S); g.stroke(); }
    for (let r = 0; r < 20; r++) for (let c = 0; c < 10; c++) if (this.board[r][c]) block(g, BX + c * S, BY + r * S, S, this.board[r][c] === RUBBISH ? [96, 102, 128] : cols[this.board[r][c] - 1]);
    if (live && !this.out) {
      let gy = this.py; while (this.fits(this.piece, this.px, gy + 1)) gy++;
      const s = this.piece;
      for (let r = 0; r < s.length; r++) for (let c = 0; c < s[r].length; c++) {
        if (!s[r][c]) continue;
        if (gy + r >= 0) { g.strokeStyle = rgba(cols[this.kind], 90); g.lineWidth = 1.5; g.strokeRect(BX + (this.px + c) * S + 3, BY + (gy + r) * S + 3, S - 6, S - 6); }
        if (this.py + r >= 0) block(g, BX + (this.px + c) * S, BY + (this.py + r) * S, S, cols[this.kind]);
      }
    }
    g.fillStyle = "rgba(255,255,255,0.47)"; for (const f of this.flashes) g.fillRect(BX, BY + f.row * S, 10 * S, S);
    // Rubbish on its way: a red bar up the side of the well.
    if (this.incoming > 0) { const n = Math.min(this.incoming, 20); g.fillStyle = rgba(PINK, 220); g.fillRect(BX - 4, BY + (20 - n) * S, 4, n * S); }
    if (this.out) { g.fillStyle = "rgba(10,12,20,0.59)"; g.fillRect(BX, BY, 10 * S, 20 * S); say(g, "Topped out", 22, true, WHITE, BY + 10 * S - 16, 10 * S, BX); }
    const side = BX + 10 * S + 24;
    let y = BY;
    if (name) { say(g, name, 18, true, label, y - 2, PANEL - 10, side, "near"); y += 34; }
    say(g, "NEXT", 13, true, M, y, PANEL - 10, side, "near");
    const next = SHAPES[this.nextKind];
    for (let r = 0; r < next.length; r++) for (let c = 0; c < next[r].length; c++) if (next[r][c]) block(g, side + c * 24, y + 28 + r * 24, 24, cols[this.nextKind]);
    y += 150;
    const stats = [["SCORE", fmt(this.score)], ["LEVEL", String(this.level)], ["LINES", String(this.lines)]];
    if (showBest) stats.push(["BEST", fmt(best(this.game.title))]);
    for (const [text, value] of stats) { say(g, text, 13, true, M, y, PANEL - 10, side, "near"); say(g, value, 26, true, WHITE, y + 18, PANEL - 10, side, "near"); y += 70; }
  }
}
const WELL_W = 24 + 10 * 28 + 24 + 176;
class Stackfall extends Game {
  title = "Stackfall";
  constructor() { super(); this.restart(); }
  get logical() { return { w: 24 + WELL_W * Math.max(1, this.wells.length), h: 24 * 2 + 20 * 28 }; }
  get twoMode() { return "versus"; }
  get repeatSideways() { return true; }
  padKey(b) { return { up: "x", a: "x", b: "x", x: " ", y: " ", down: "ArrowDown", left: "ArrowLeft", right: "ArrowRight" }[b]; }
  get overTitle() { const [a, b] = this.wells; return !this.two ? "Game over" : a.out && b.out ? "Draw" : a.out ? "Player 2 wins!" : "Player 1 wins!"; }
  get scoreLine() {
    return this.two ? `Player 1  ${fmt(this.wells[0].score)}   ·   Player 2  ${fmt(this.wells[1].score)}`
      : `Score ${fmt(this.score)}   ·   Lines ${this.wells[0].lines}   ·   Best ${fmt(best(this.title))}`;
  }
  restart() { this.wells = Array.from({ length: this.players }, () => new Well(this)); }
  sendRubbish(from, rows) { for (const w of this.wells) if (w !== from) w.incoming += rows; }
  key(k, d) { this.wells[0]?.key(k, d); }
  key2(k, d) { this.wells[1]?.key(k, d); }
  step(dt) {
    for (const w of this.wells) w.step(dt);
    this.score = this.wells[0].score;
    if (this.wells.some((w) => w.out)) this.endGame();
  }
  render(g) {
    // Until a second player's well exists (they join on the start screen), show the one well.
    this.wells.forEach((w, i) => w.render(g, 24 + i * WELL_W, i ? P2 : accent(), this.wells.length > 1 ? `Player ${i + 1}` : "", this.wells.length === 1, this.phase !== "over"));
  }
  static preview(g, r) {
    const s = Math.min(r.w / 12, r.h / 7), x0 = r.x + (r.w - 10 * s) / 2, y0 = r.y + r.h - s - 6, cols = stackColors();
    for (const [c, rr, k] of [[0, 0, 0], [1, 0, 0], [2, 0, 0], [3, 0, 0], [4, 0, 3], [5, 0, 3], [5, 1, 3], [6, 1, 3], [7, 0, 1], [8, 0, 1], [7, 1, 1], [8, 1, 1], [9, 0, 4], [0, 1, 2], [1, 1, 2], [2, 1, 2], [1, 2, 2]]) block(g, x0 + c * s, y0 - rr * s, s, cols[k]);
    for (const [c, rr] of [[5, 4], [6, 4], [6, 5], [7, 5]]) block(g, x0 + c * s, y0 - rr * s, s, cols[5]);
  }
}

// SIGNAL ORBIT — circle the broadcast tower and hop between three rings: catch signals, dodge static.
const RINGS = [95, 165, 235];
class SignalOrbit extends Game {
  title = "Signal Orbit"; logical = { w: 760, h: 600 };
  constructor() { super(); this.pulse = 0; this.restart(); }
  get overTitle() { return "Signal lost"; }
  padKey(b) { return { up: "ArrowUp", right: "ArrowUp", a: "ArrowUp", down: "ArrowDown", left: "ArrowDown", b: "ArrowDown" }[b]; }
  // Two players orbit together from opposite sides and share the score; static knocks out whoever touches it.
  restart() {
    this.things = []; this.streak = 0; this.speed = 1.25; this.spawnT = 0.4; this.elapsed = 0; this.popup = ""; this.popupT = 0;
    this.orbiters = Array.from({ length: this.players }, (_, i) => ({ ring: 1, radius: RINGS[1], angle: -Math.PI / 2 + i * Math.PI, out: false, trail: [], color: i ? P2 : WHITE }));
  }
  hop(o, k, d) {
    if (!d || !o || o.out) return;
    if (k === "ArrowUp" || k === "ArrowRight" || k === "w") o.ring = Math.min(2, o.ring + 1);
    if (k === "ArrowDown" || k === "ArrowLeft" || k === "s") o.ring = Math.max(0, o.ring - 1);
  }
  key(k, d) { this.hop(this.orbiters[0], k, d); }
  key2(k, d) { this.hop(this.orbiters[1], k, d); }
  at(r, a) { return [380 + r * Math.cos(a), 310 + r * Math.sin(a)]; }
  step(dt) {
    this.elapsed += dt; this.pulse += dt; this.popupT -= dt;
    this.speed = 1.25 + this.elapsed * 0.018;
    for (const o of this.orbiters) {
      if (o.out) { o.trail.shift(); continue; }
      o.angle += this.speed * dt * (165 / o.radius) * 0.95; // similar ground speed on every ring
      o.radius += (RINGS[o.ring] - o.radius) * Math.min(1, dt * 14);
      o.trail.push(this.at(o.radius, o.angle)); while (o.trail.length > 16) o.trail.shift();
    }
    const live = this.orbiters.filter((o) => !o.out);
    this.spawnT -= dt;
    if (this.spawnT <= 0 && live.length) {
      // Spawn ahead of a player, never right on top of them; static becomes more common over time.
      const ahead = live[Math.floor(rand() * live.length)];
      const isStatic = rand() < Math.min(0.62, 0.35 + this.elapsed * 0.006);
      this.things.push({ ring: Math.floor(rand() * 3), angle: ahead.angle + 1.3 + rand() * (live.length > 1 ? 1.4 : 3.6), life: isStatic ? 7 : 5.5, isStatic, age: 0 });
      this.spawnT = Math.max(0.28, 0.95 - this.elapsed * 0.012) * (0.7 + rand() * 0.6) / (live.length > 1 ? 1.25 : 1);
    }
    for (let i = this.things.length - 1; i >= 0; i--) {
      const t = this.things[i]; t.age += dt;
      if (t.isStatic) t.angle -= 0.25 * this.speed * dt;
      const [px, py] = this.at(RINGS[t.ring], t.angle), reach = t.isStatic ? 15 : 19;
      const o = t.age > 0.3 && live.find((o) => { if (o.out) return false; const [mx, my] = this.at(o.radius, o.angle); return (px - mx) ** 2 + (py - my) ** 2 < reach * reach; });
      if (o) {
        if (t.isStatic) {
          o.out = true;
          if (this.orbiters.every((x) => x.out)) { this.score += Math.floor(this.elapsed); this.endGame(); return; }
          this.popup = `Player ${this.orbiters.indexOf(o) + 1} is out`; this.popupT = 1.2;
        } else {
          this.streak++; const gain = 10 * Math.min(this.streak, 5); this.score += gain;
          this.popup = this.streak > 1 ? `+${gain}  ×${Math.min(this.streak, 5)}` : `+${gain}`; this.popupT = 0.8;
        }
        this.things.splice(i, 1); continue;
      }
      if (t.age > t.life) { if (!t.isStatic) this.streak = 0; this.things.splice(i, 1); }
    }
  }
  render(g) {
    const A = accent(), Cx = 380, Cy = 310, W = 760;
    for (let i = 0; i < 3; i++) { const r = 24 + ((this.pulse * 40 + i * 30) % 90); g.strokeStyle = rgba(A, Math.max(0, 70 - r * 0.75)); g.lineWidth = 2; g.beginPath(); g.arc(Cx, Cy, r, 0, 7); g.stroke(); }
    glow(g, Cx, Cy, 10, A);
    for (const r of RINGS) { const on = this.orbiters.some((o) => !o.out && RINGS[o.ring] === r); g.strokeStyle = `rgba(140,146,172,${(on ? 80 : 34) / 255})`; g.lineWidth = on ? 2 : 1.2; g.beginPath(); g.arc(Cx, Cy, r, 0, 7); g.stroke(); }
    for (const t of this.things) {
      const [px, py] = this.at(RINGS[t.ring], t.angle), fade = clamp(Math.min(t.age / 0.3, (t.life - t.age) / 0.6), 0, 1);
      if (t.isStatic) {
        g.strokeStyle = rgba(PINK, 230 * fade); g.lineWidth = 2.4;
        for (let k = 0; k < 6; k++) { const a = t.age * 4 + k * Math.PI / 3; g.beginPath(); g.moveTo(px + 5 * Math.cos(a), py + 5 * Math.sin(a)); g.lineTo(px + 13 * Math.cos(a + 0.4), py + 13 * Math.sin(a + 0.4)); g.stroke(); }
      } else glow(g, px, py, 6 + Math.sin(t.age * 8) * 1.2, MINT, 255 * fade);
    }
    for (const o of this.orbiters) {
      const tint = o.color === WHITE ? A : o.color;
      o.trail.forEach(([x, y], i) => { const n = i + 1, s = 2 + n * 0.45; g.fillStyle = rgba(tint, n * 9); g.beginPath(); g.arc(x, y, s, 0, 7); g.fill(); });
      if (!o.out) { const [mx, my] = this.at(o.radius, o.angle); glow(g, mx, my, 8, o.color); }
    }
    say(g, fmt(this.score), 34, true, WHITE, 16, W - 32, 0, "far");
    say(g, this.streak > 1 ? `streak ×${Math.min(this.streak, 5)}` : "", 14, false, MINT, 60, W - 32, 0, "far");
    say(g, this.two ? "2 players" : `Best ${fmt(best(this.title))}`, 14, false, muted(), 22, 300, 28, "near");
    if (this.popupT > 0) say(g, this.popup, 18, true, rgba(this.popup.startsWith("Player") ? P2 : MINT, 255 * Math.min(1, this.popupT * 2)), Cy - 70 - (0.8 - this.popupT) * 30, W);
  }
  static preview(g, r) {
    const cx = r.x + r.w / 2, cy = r.y + r.h / 2;
    for (const f of [0.18, 0.3, 0.42]) { g.strokeStyle = "rgba(140,146,172,0.24)"; g.lineWidth = 1.2; g.beginPath(); g.arc(cx, cy, r.h * f, 0, 7); g.stroke(); }
    glow(g, cx, cy, 5, accent()); glow(g, cx + r.h * 0.24, cy - r.h * 0.18, 4, WHITE); glow(g, cx - r.h * 0.378, cy + r.h * 0.168, 4, MINT);
    const sx = cx - r.h * 0.036, sy = cy + r.h * 0.176; g.strokeStyle = rgba(PINK); g.lineWidth = 2;
    for (let k = 0; k < 6; k++) { const a = k * Math.PI / 3; g.beginPath(); g.moveTo(sx + 3 * Math.cos(a), sy + 3 * Math.sin(a)); g.lineTo(sx + 8 * Math.cos(a + 0.4), sy + 8 * Math.sin(a + 0.4)); g.stroke(); }
  }
}

// COIL — steer a growing line of light to eat signals; golden bonuses are worth more the sooner you reach them.
// Two players each steer a line on the same board: running into a wall, yourself or the other line ends it, and the
// last line still going wins.
const blendAV = (f) => { const a = accent(); return a.map((v, i) => v + (VIOLET[i] - v) * f); };
const blend = (a, b, f) => a.map((v, i) => v + (b[i] - v) * f);
const same = (a, b) => a[0] === b[0] && a[1] === b[1];
class Coil extends Game {
  title = "Coil"; logical = { w: 28 * 28, h: 52 + 18 * 28 };
  constructor() { super(); this.pulse = 0; this.restart(); }
  get twoMode() { return "versus"; }
  get overTitle() { const [a, b] = this.snakes; return !this.two ? "Game over" : a.out && b.out ? "Draw" : a.out ? "Player 2 wins!" : "Player 1 wins!"; }
  get scoreLine() {
    return this.two ? `Player 1  ${fmt(this.snakes[0].score)}   ·   Player 2  ${fmt(this.snakes[1].score)}`
      : `Score ${fmt(this.score)}   ·   Length ${this.snakes[0].body.length}   ·   Best ${fmt(best(this.title))}`;
  }
  restart() {
    this.eaten = 0; this.bonusOn = false; this.stepT = 0; this.bonus = [-1, -1]; this.food = [-1, -1];
    const row1 = this.two ? 6 : 9;
    this.snakes = [{ body: [0, 1, 2, 3].map((i) => [8 - i, row1]), turns: [], dir: [1, 0], score: 0, out: false, p2: false }];
    if (this.two) this.snakes.push({ body: [0, 1, 2, 3].map((i) => [19 + i, 12]), turns: [], dir: [-1, 0], score: 0, out: false, p2: true });
    this.food = this.freeCell();
  }
  freeCell() {
    const used = new Set([...this.snakes.flatMap((s) => s.body), this.food, this.bonus].map(([x, y]) => x + "," + y));
    for (let t = 0; t < 5000; t++) { const p = [Math.floor(rand() * 28), Math.floor(rand() * 18)]; if (!used.has(p.join(","))) return p; }
    return [-1, -1];
  }
  turn(s, k, d) {
    if (!d || !s || s.out) return;
    const next = { ArrowUp: [0, -1], w: [0, -1], ArrowDown: [0, 1], s: [0, 1], ArrowLeft: [-1, 0], a: [-1, 0], ArrowRight: [1, 0], d: [1, 0] }[k];
    if (!next || s.turns.length >= 3) return;
    const last = s.turns.length ? s.turns[s.turns.length - 1] : s.dir;
    if (!same(next, last) && (next[0] !== -last[0] || next[1] !== -last[1])) s.turns.push(next);
  }
  key(k, d) { this.turn(this.snakes[0], k, d); }
  key2(k, d) { this.turn(this.snakes[1], k, d); }
  step(dt) {
    this.pulse += dt;
    if (this.bonusOn && (this.bonusLeft -= dt) <= 0) { this.bonusOn = false; this.bonus = [-1, -1]; }
    this.stepT += dt;
    const interval = Math.max(0.055, 0.125 - this.eaten * 0.0018);
    while (this.stepT >= interval && this.phase === "playing") { this.stepT -= interval; this.advance(); }
  }
  advance() {
    // Every line moves at once: work out where each head goes, then who runs into what.
    const moves = this.snakes.filter((s) => !s.out).map((s) => {
      if (s.turns.length) s.dir = s.turns.shift();
      const next = [s.body[0][0] + s.dir[0], s.body[0][1] + s.dir[1]];
      return { s, next, grow: same(next, this.food) || (this.bonusOn && same(next, this.bonus)) };
    });
    const solid = this.snakes.flatMap((s) => { const m = moves.find((x) => x.s === s); return s.body.slice(0, s.body.length - (m && !m.grow ? 1 : 0)); });
    for (const { s, next } of moves)
      if (next[0] < 0 || next[1] < 0 || next[0] >= 28 || next[1] >= 18 || solid.some((p) => same(p, next)) || moves.some((m) => m.s !== s && same(m.next, next))) s.out = true;
    if (moves.some((m) => m.s.out)) { this.endGame(); return; }
    for (const { s, next } of moves) {
      s.body.unshift(next);
      if (same(next, this.food)) {
        s.score += 10; this.eaten++; this.food = this.freeCell();
        if (this.eaten % 5 === 0) { this.bonusOn = true; this.bonusLeft = 6; this.bonus = this.freeCell(); }
      } else if (this.bonusOn && same(next, this.bonus)) { s.score += 50 + Math.floor(this.bonusLeft * 10); this.bonusOn = false; this.bonus = [-1, -1]; }
      else s.body.pop();
    }
    this.score = this.snakes[0].score;
  }
  render(g) {
    const C = 28, T = 52, A = accent();
    g.fillStyle = "rgba(255,255,255,0.07)";
    for (let x = 0; x < 28; x++) for (let y = 0; y < 18; y++) { g.beginPath(); g.arc(x * C + C / 2, T + y * C + C / 2, 1.5, 0, 7); g.fill(); }
    g.strokeStyle = rgba(A, 50); g.lineWidth = 1.5; g.strokeRect(1, T, 28 * C - 2, 18 * C - 1);
    if (this.snakes.length > 1) {
      say(g, `P1  ${fmt(this.snakes[0].score)}`, 24, true, A, 10, 300, 16, "near");
      say(g, `P2  ${fmt(this.snakes[1].score)}`, 24, true, P2, 10, 28 * C - 16, 0, "far");
    } else {
      say(g, fmt(this.score), 28, true, WHITE, 8, 300, 16, "near");
      say(g, `Best ${fmt(best(this.title))}`, 14, false, muted(), 18, 28 * C - 16, 0, "far");
    }
    if (this.food[0] >= 0) glow(g, this.food[0] * C + C / 2, T + this.food[1] * C + C / 2, 6 + Math.sin(this.pulse * 6) * 1.2, MINT);
    if (this.bonusOn && this.bonus[0] >= 0) {
      const cx = this.bonus[0] * C + C / 2, cy = T + this.bonus[1] * C + C / 2;
      glow(g, cx, cy, 8, AMBER);
      g.strokeStyle = rgba(AMBER, 200); g.lineWidth = 2; g.beginPath(); g.arc(cx, cy, 13, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * this.bonusLeft / 6); g.stroke();
    }
    for (const s of this.snakes) {
      const n = s.body.length;
      s.body.forEach(([x, y], i) => {
        const inset = i === 0 ? 1.5 : 3, f = n <= 1 ? 0 : i / (n - 1);
        fillRound(g, x * C + inset, T + y * C + inset, C - inset * 2, C - inset * 2, 7, rgba(s.p2 ? blend(P2, AMBER, f) : blendAV(f), s.out ? 110 : 255));
        if (i === 0) {
          const [dx, dy] = s.dir, cx = x * C + C / 2 + dx * 5, cy = T + y * C + C / 2 + dy * 5;
          g.fillStyle = "rgb(20,23,35)";
          g.beginPath(); g.arc(cx + dy * 5, cy + dx * 5, 2.5, 0, 7); g.fill();
          g.beginPath(); g.arc(cx - dy * 5, cy - dx * 5, 2.5, 0, 7); g.fill();
        }
      });
    }
  }
  static preview(g, r) {
    const s = Math.min(r.w / 14, r.h / 8), x0 = r.x + (r.w - 12 * s) / 2, y0 = r.y + (r.h - 6 * s) / 2;
    const cells = [[7, 2], [6, 2], [5, 2], [4, 2], [4, 3], [4, 4], [5, 4], [6, 4], [7, 4], [8, 4]];
    cells.forEach(([cx, cy], i) => fillRound(g, x0 + cx * s + 2, y0 + cy * s + 2, s - 4, s - 4, s / 4, rgba(blendAV(i / (cells.length - 1)))));
    glow(g, x0 + 10 * s + s / 2, y0 + 2 * s + s / 2, s / 4, MINT);
  }
}

// SHATTER — brick breaker: keep the ball in play, clear every brick, and catch falling power-ups.
const rowColors = () => [PINK, AMBER, MINT, accent(), VIOLET, BLUE];
// Two players each have a paddle on the same line and keep the ball up together; whoever let it fall serves next.
class Shatter extends Game {
  title = "Shatter"; logical = { w: 800, h: 600 };
  constructor() { super(); this.restart(); }
  get overTitle() { return "Out of balls"; }
  get scoreLine() { return `Score ${fmt(this.score)}   ·   Level ${this.level}` + (this.two ? "" : `   ·   Best ${fmt(best(this.title))}`); }
  padKey(b) { return { left: "ArrowLeft", right: "ArrowRight", a: " ", b: " ", up: " " }[b]; }
  get brickW() { return (800 - 40) / 10; }
  get speed() { return 400 + (this.level - 1) * 35; }
  restart() {
    this.lives = 3; this.level = 1; this.server = 0; this.drops = []; this.sparks = [];
    const paddle = (x, color) => ({ x, w: 110, wideLeft: 0, left: false, right: false, color });
    this.paddles = this.two ? [paddle(800 * 0.33, null), paddle(800 * 0.67, P2)] : [paddle(400, null)];
    this.buildLevel(); this.resetBall();
  }
  buildLevel() {
    const tough = Math.min(6, this.level - 1); let count = 0;
    this.bricks = Array.from({ length: 6 }, (_, r) => Array.from({ length: 10 }, () => { const v = this.level >= 3 && rand() < 0.12 ? 0 : r < tough ? 2 : 1; if (v) count++; return v; }));
    if (!count) this.bricks[5][5] = 1;
  }
  resetBall() { this.stuck = true; this.server = Math.min(this.server, this.paddles.length - 1); this.bx = this.paddles[this.server].x; this.by = 556 - 8 - 1; }
  launch(player) { if (!this.stuck || player !== this.server) return; this.stuck = false; const a = rand() * 0.6 - 0.3; this.vx = this.speed * Math.sin(a); this.vy = -this.speed * Math.cos(a); }
  control(player, k, d) {
    const p = this.paddles[player]; if (!p) return;
    if (k === "ArrowLeft" || k === "a") p.left = d;
    else if (k === "ArrowRight" || k === "d") p.right = d;
    else if (d && (k === " " || k === "ArrowUp" || k === "w")) this.launch(player);
  }
  key(k, d) { this.control(0, k, d); }
  key2(k, d) { this.control(1, k, d); }
  pointer(x, _y, down) { if (this.phase !== "playing") return; const p = this.paddles[0]; p.x = clamp(x, p.w / 2, 800 - p.w / 2); if (down) this.launch(0); }
  step(dt) {
    const W = 800, H = 600, PY = 556, PH = 14;
    for (const p of this.paddles) {
      p.x = clamp(p.x + ((p.right ? 1 : 0) - (p.left ? 1 : 0)) * 640 * dt, p.w / 2, W - p.w / 2);
      if (p.wideLeft > 0) { p.wideLeft -= dt; p.w = p.wideLeft > 0 ? 170 : 110; p.x = clamp(p.x, p.w / 2, W - p.w / 2); }
    }
    for (let i = this.sparks.length - 1; i >= 0; i--) { const s = this.sparks[i]; s.x += s.vx * dt; s.y += s.vy * dt; s.vy += 500 * dt; if ((s.life -= dt) <= 0) this.sparks.splice(i, 1); }
    for (let i = this.drops.length - 1; i >= 0; i--) {
      const d = this.drops[i]; d.y += 170 * dt;
      const catcher = this.paddles.find((p) => d.y + 10 >= PY && d.y - 10 <= PY + PH && Math.abs(d.x - p.x) <= p.w / 2 + 14);
      if (catcher) { if (d.wide) { catcher.wideLeft = 12; catcher.w = 170; } else this.lives = Math.min(5, this.lives + 1); this.drops.splice(i, 1); }
      else if (d.y > H + 20) this.drops.splice(i, 1);
    }
    if (this.stuck) { this.bx = this.paddles[this.server].x; this.by = PY - 9; return; }
    for (let i = 0; i < 3 && this.phase === "playing" && !this.stuck; i++) this.advance(dt / 3);
  }
  advance(t) {
    const W = 800, H = 600, PY = 556, PH = 14, R = 8;
    this.bx += this.vx * t;
    if (this.bx < R) { this.bx = R; this.vx = Math.abs(this.vx); }
    if (this.bx > W - R) { this.bx = W - R; this.vx = -Math.abs(this.vx); }
    if (this.hitBrick()) { this.vx = -this.vx; this.bx += this.vx * t; }
    if (this.stuck) return;
    this.by += this.vy * t;
    if (this.by < R) { this.by = R; this.vy = Math.abs(this.vy); }
    if (this.hitBrick()) { this.vy = -this.vy; this.by += this.vy * t; }
    if (this.stuck) return;
    const p = this.paddles.find((p) => this.vy > 0 && this.by + R >= PY && this.by + R <= PY + PH + 10 && this.bx >= p.x - p.w / 2 - R && this.bx <= p.x + p.w / 2 + R);
    if (p) {
      const off = clamp((this.bx - p.x) / (p.w / 2), -1, 1), sp = Math.hypot(this.vx, this.vy), a = off * 1.05;
      this.vx = sp * Math.sin(a); this.vy = -sp * Math.cos(a); this.by = PY - R;
    }
    if (this.by > H + 20) {
      if (--this.lives <= 0) { this.endGame(); return; }
      // The player whose side the ball fell on serves next.
      if (this.paddles.length > 1) this.server = Math.abs(this.bx - this.paddles[0].x) <= Math.abs(this.bx - this.paddles[1].x) ? 0 : 1;
      this.resetBall();
    }
  }
  hitBrick() {
    const R = 8, BW = this.brickW, BH = 24, TOP = 82, SIDE = 20;
    const c0 = Math.max(0, Math.floor((this.bx - R - SIDE) / BW)), c1 = Math.min(9, Math.floor((this.bx + R - SIDE) / BW));
    const r0 = Math.max(0, Math.floor((this.by - R - TOP) / BH)), r1 = Math.min(5, Math.floor((this.by + R - TOP) / BH));
    for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) {
      if (!this.bricks[r][c]) continue;
      const x = SIDE + c * BW, y = TOP + r * BH, nx = clamp(this.bx, x, x + BW), ny = clamp(this.by, y, y + BH);
      if ((this.bx - nx) ** 2 + (this.by - ny) ** 2 > R * R) continue;
      this.score += 10;
      if (--this.bricks[r][c] === 0) {
        this.score += 15 * this.level;
        for (let k = 0; k < 8; k++) this.sparks.push({ x: x + BW / 2, y: y + BH / 2, vx: (rand() - 0.5) * 260, vy: (rand() - 0.8) * 220, life: 0.6, c: rowColors()[r] });
        if (rand() < 0.12) this.drops.push({ x: x + BW / 2, y: y + BH / 2, wide: rand() < 0.7 });
        if (this.bricks.every((row) => row.every((b) => !b))) { this.level++; this.score += 250; this.drops = []; this.buildLevel(); this.resetBall(); }
      }
      return true;
    }
    return false;
  }
  render(g) {
    const W = 800, BW = this.brickW, cols = rowColors();
    for (let r = 0; r < 6; r++) for (let c = 0; c < 10; c++) {
      if (!this.bricks[r][c]) continue;
      const x = 20 + c * BW + 2, y = 82 + r * 24 + 2, w = BW - 4, h = 20;
      const grad = g.createLinearGradient(0, y, 0, y + h); grad.addColorStop(0, rgba(lighten(cols[r], 0.3))); grad.addColorStop(1, rgba(darken(cols[r], 0.1)));
      fillRound(g, x, y, w, h, 6, grad);
      if (this.bricks[r][c] > 1) { roundRect(g, x + 3, y + 3, w - 6, h - 6, 4); g.strokeStyle = "rgba(255,255,255,0.86)"; g.lineWidth = 2; g.stroke(); }
    }
    for (const s of this.sparks) { g.fillStyle = rgba(s.c, 255 * clamp(s.life / 0.6, 0, 1)); g.beginPath(); g.arc(s.x, s.y, 2.5, 0, 7); g.fill(); }
    for (const d of this.drops) { fillRound(g, d.x - 18, d.y - 9, 36, 18, 9, rgba(d.wide ? MINT : AMBER)); say(g, d.wide ? "↔" : "+1", 12, true, "rgb(20,23,35)", d.y - 8, 36, d.x - 18); }
    for (const p of this.paddles) fillRound(g, p.x - p.w / 2, 556, p.w, 14, 7, rgba(p.wideLeft > 0 ? MINT : p.color ?? accent()));
    glow(g, this.bx, this.by, 8, WHITE);
    say(g, fmt(this.score), 26, true, WHITE, 18, 300, 22, "near");
    say(g, `Level ${this.level}`, 14, false, muted(), 28, W);
    for (let i = 0; i < this.lives; i++) glow(g, W - 30 - i * 22, 36, 6, accent());
    if (this.stuck && this.phase === "playing")
      say(g, this.paddles.length < 2 ? "Space, Ⓐ or click to launch" : this.server === 0 ? "Player 1: Space or Ⓐ to launch" : "Player 2: F or Ⓐ to launch", 15, false, muted(), 486, W);
  }
  static preview(g, r) {
    const bw = r.w / 8, bh = r.h / 10, cols = rowColors();
    for (let row = 0; row < 4; row++) for (let c = 0; c < 6; c++) {
      if ((row === 3 && (c === 1 || c === 4)) || (row === 2 && c === 2)) continue;
      fillRound(g, r.x + bw + c * bw + 1.5, r.y + bh + row * bh + 1.5, bw - 3, bh - 3, 3, rgba(cols[row]));
    }
    fillRound(g, r.x + r.w / 2 - bw, r.y + r.h - bh * 1.4, bw * 2, bh * 0.5, 4, rgba(accent()));
    glow(g, r.x + r.w * 0.58, r.y + r.h * 0.66, 4, WHITE);
  }
}

// DRIFT — pilot a ship through a field of rocks: turn, thrust and fire; big rocks split into smaller, faster ones.
const rockRadius = (size) => size === 3 ? 46 : size === 2 ? 27 : 15;
const shipPoints = (x, y, a, s) => [[x + Math.cos(a) * 16 * s, y + Math.sin(a) * 16 * s], [x + Math.cos(a + 2.5) * 12 * s, y + Math.sin(a + 2.5) * 12 * s], [x + Math.cos(a + Math.PI) * 5 * s, y + Math.sin(a + Math.PI) * 5 * s], [x + Math.cos(a - 2.5) * 12 * s, y + Math.sin(a - 2.5) * 12 * s]];
function seeded(seed) { let s = seed >>> 0 || 1; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }
// Two players fly a ship each and share the score; each ship has its own lives, and the game ends when both are lost.
class Drift extends Game {
  title = "Drift"; logical = { w: 800, h: 600 };
  constructor() { super(); const r = seeded(7); this.stars = Array.from({ length: 90 }, () => [r() * 800, r() * 600]); this.flicker = 0; this.restart(); }
  get overTitle() { return this.two ? "Both ships lost" : "Ship lost"; }
  get scoreLine() { return `Score ${fmt(this.score)}   ·   Wave ${this.wave}` + (this.two ? "" : `   ·   Best ${fmt(best(this.title))}`); }
  padKey(b) { return { left: "ArrowLeft", right: "ArrowRight", up: "ArrowUp", b: "ArrowUp", r1: "ArrowUp", a: " ", x: " " }[b]; }
  restart() {
    this.wave = 0; this.rocks = []; this.shots = []; this.bits = [];
    const ship = (home, color) => ({ home, color, lives: 3, tl: false, tr: false, thrust: false, fire: false, cooldown: 0 });
    this.ships = this.two ? [ship(320, null), ship(480, P2)] : [ship(400, null)];
    for (const s of this.ships) this.respawn(s);
    this.nextWave();
  }
  respawn(s) { s.x = s.home; s.y = 300; s.vx = s.vy = 0; s.a = -Math.PI / 2; s.inv = 2.5; }
  nextWave() {
    this.wave++;
    const near = (x, y) => this.ships.some((s) => s.lives > 0 && (x - s.x) ** 2 + (y - s.y) ** 2 < 220 * 220);
    for (let i = 0; i < 2 + this.wave; i++) { let x, y; do { x = rand() * 800; y = rand() * 600; } while (near(x, y)); this.rocks.push(this.makeRock(3, x, y)); }
  }
  makeRock(size, x, y) {
    const speed = (30 + rand() * 50) * (1 + this.wave * 0.07) * (size === 1 ? 1.6 : size === 2 ? 1.25 : 1), a = rand() * Math.PI * 2;
    return { x, y, size, vx: speed * Math.cos(a), vy: speed * Math.sin(a), angle: 0, spin: (rand() - 0.5) * 1.6, shape: Array.from({ length: 11 }, () => 0.72 + rand() * 0.4) };
  }
  control(s, k, d) {
    if (!s) return;
    if (k === "ArrowLeft" || k === "a") s.tl = d; else if (k === "ArrowRight" || k === "d") s.tr = d;
    else if (k === "ArrowUp" || k === "w") s.thrust = d; else if (k === " ") s.fire = d;
  }
  key(k, d) { this.control(this.ships[0], k, d); }
  key2(k, d) { this.control(this.ships[1], k, d); }
  wrap(o, m) { const W = 800, H = 600; if (o.x < -m) o.x += W + m * 2; else if (o.x > W + m) o.x -= W + m * 2; if (o.y < -m) o.y += H + m * 2; else if (o.y > H + m) o.y -= H + m * 2; }
  burst(x, y, c, n) { for (let i = 0; i < n; i++) { const a = rand() * Math.PI * 2, v = 40 + rand() * 160; this.bits.push({ x, y, vx: v * Math.cos(a), vy: v * Math.sin(a), life: 0.5 + rand() * 0.5, c }); } }
  step(dt) {
    this.flicker += dt;
    for (const s of this.ships) {
      if (s.lives <= 0) continue;
      s.a += ((s.tr ? 1 : 0) - (s.tl ? 1 : 0)) * 4.2 * dt;
      if (s.thrust) { s.vx += Math.cos(s.a) * 300 * dt; s.vy += Math.sin(s.a) * 300 * dt; }
      const damp = Math.pow(0.55, dt); s.vx *= damp; s.vy *= damp;
      const sp = Math.hypot(s.vx, s.vy); if (sp > 420) { s.vx *= 420 / sp; s.vy *= 420 / sp; }
      s.x += s.vx * dt; s.y += s.vy * dt; this.wrap(s, 12);
      s.inv -= dt; s.cooldown -= dt;
      if (s.fire && s.cooldown <= 0 && this.shots.length < 8 * this.ships.length) {
        this.shots.push({ x: s.x + Math.cos(s.a) * 16, y: s.y + Math.sin(s.a) * 16, vx: Math.cos(s.a) * 560 + s.vx, vy: Math.sin(s.a) * 560 + s.vy, life: 0.95 });
        s.cooldown = 0.17;
      }
    }
    for (let i = this.shots.length - 1; i >= 0; i--) { const s = this.shots[i]; s.x += s.vx * dt; s.y += s.vy * dt; this.wrap(s, 2); if ((s.life -= dt) <= 0) this.shots.splice(i, 1); }
    for (let i = this.bits.length - 1; i >= 0; i--) { const b = this.bits[i]; b.x += b.vx * dt; b.y += b.vy * dt; if ((b.life -= dt) <= 0) this.bits.splice(i, 1); }
    for (const r of this.rocks) { r.x += r.vx * dt; r.y += r.vy * dt; r.angle += r.spin * dt; this.wrap(r, rockRadius(r.size)); }
    for (let i = this.rocks.length - 1; i >= 0; i--) {
      const r = this.rocks[i], rad = rockRadius(r.size);
      const hit = this.shots.findIndex((s) => (s.x - r.x) ** 2 + (s.y - r.y) ** 2 < rad * rad);
      if (hit < 0) continue;
      this.shots.splice(hit, 1); this.rocks.splice(i, 1);
      this.score += r.size === 3 ? 20 : r.size === 2 ? 50 : 100;
      this.burst(r.x, r.y, [190, 196, 220], 6 + r.size * 3);
      if (r.size > 1) this.rocks.push(this.makeRock(r.size - 1, r.x, r.y), this.makeRock(r.size - 1, r.x, r.y));
    }
    for (const s of this.ships) {
      if (s.lives <= 0 || s.inv > 0 || !this.rocks.some((r) => { const reach = rockRadius(r.size) * 0.85 + 11; return (r.x - s.x) ** 2 + (r.y - s.y) ** 2 < reach * reach; })) continue;
      this.burst(s.x, s.y, s.color ?? accent(), 26); this.burst(s.x, s.y, AMBER, 12);
      s.lives--; s.fire = s.thrust = false;
      if (this.ships.every((x) => x.lives <= 0)) { this.endGame(); return; }
      if (s.lives > 0) this.respawn(s);
    }
    if (!this.rocks.length) this.nextWave();
  }
  render(g) {
    const A = accent();
    g.fillStyle = "rgba(255,255,255,0.27)"; for (const [x, y] of this.stars) g.fillRect(x, y, 1.6, 1.6);
    for (const r of this.rocks) {
      const rad = rockRadius(r.size);
      poly(g, r.shape.map((k, i) => { const a = r.angle + i * Math.PI * 2 / r.shape.length; return [r.x + Math.cos(a) * rad * k, r.y + Math.sin(a) * rad * k]; }));
      g.fillStyle = "rgba(160,166,196,0.12)"; g.fill(); g.strokeStyle = "rgba(170,176,204,0.78)"; g.lineWidth = 2; g.stroke();
    }
    for (const b of this.bits) { g.fillStyle = rgba(b.c, 255 * clamp(b.life, 0, 1)); g.beginPath(); g.arc(b.x, b.y, 2, 0, 7); g.fill(); }
    for (const s of this.shots) glow(g, s.x, s.y, 2.6, WHITE);
    for (const s of this.ships) {
      if (this.phase === "over" || s.lives <= 0 || (s.inv > 0 && Math.floor(this.flicker * 10) % 2 !== 0)) continue;
      const { x: sx, y: sy, a: sa } = s;
      if (s.thrust && this.phase === "playing") {
        const len = 14 + Math.sin(this.flicker * 40) * 4;
        poly(g, [[sx + Math.cos(sa + 2.7) * 8, sy + Math.sin(sa + 2.7) * 8], [sx - Math.cos(sa) * len, sy - Math.sin(sa) * len], [sx + Math.cos(sa - 2.7) * 8, sy + Math.sin(sa - 2.7) * 8]]);
        g.fillStyle = rgba(AMBER); g.fill();
      }
      poly(g, shipPoints(sx, sy, sa, 1)); g.fillStyle = "rgb(20,23,35)"; g.fill(); g.strokeStyle = rgba(s.color ?? A); g.lineWidth = 2.2; g.lineJoin = "round"; g.stroke();
    }
    say(g, fmt(this.score), 26, true, WHITE, 14, 300, 20, "near");
    say(g, `Wave ${this.wave}`, 14, false, muted(), 24, 800);
    // Lives: player 1's along the top right, player 2's under them.
    this.ships.forEach((s, k) => { g.strokeStyle = rgba(s.color ?? A); g.lineWidth = 1.6; for (let i = 0; i < s.lives; i++) { poly(g, shipPoints(800 - 30 - i * 26, 34 + k * 30, -Math.PI / 2, 0.7)); g.stroke(); } });
  }
  static preview(g, r) {
    const rnd = seeded(3);
    g.fillStyle = "rgba(255,255,255,0.27)"; for (let i = 0; i < 30; i++) g.fillRect(r.x + rnd() * r.w, r.y + rnd() * r.h, 1.4, 1.4);
    const k = r.h / 140;
    g.strokeStyle = "rgba(170,176,204,0.78)"; g.lineWidth = 1.6;
    for (const [fx, fy, size] of [[0.25, 0.35, 30], [0.72, 0.3, 18], [0.78, 0.72, 10], [0.35, 0.75, 12]]) {
      poly(g, Array.from({ length: 9 }, (_, i) => { const a = i * Math.PI * 2 / 9, rad = size * k * (0.78 + 0.3 * rnd()); return [r.x + r.w * fx + Math.cos(a) * rad, r.y + r.h * fy + Math.sin(a) * rad]; })); g.stroke();
    }
    g.strokeStyle = rgba(accent()); g.lineWidth = 1.8; poly(g, shipPoints(r.x + r.w * 0.52, r.y + r.h * 0.55, -0.9, k * 0.9)); g.stroke();
    glow(g, r.x + r.w * 0.6, r.y + r.h * 0.4, 2, WHITE);
  }
}

// NIGHTLINE — run the rooftops of a city at night: jump the gaps (double jump in the air), clear vents, grab signals.
// Two players run side by side over the same roofs; whoever stays on the skyline longer wins.
class Nightline extends Game {
  title = "Nightline"; logical = { w: 900, h: 500 };
  constructor() {
    super();
    const r = seeded(11); let x = 0; this.skyline = [];
    while (x < 1800) { const w = 30 + r() * 70; this.skyline.push([x, w, 60 + r() * 140]); x += w + 4; }
    this.restart();
  }
  get overTitle() {
    if (!this.two) return "Off the skyline";
    const [a, b] = this.runners; return a.outAt === b.outAt ? "Dead heat" : a.outAt > b.outAt ? "Player 1 wins!" : "Player 2 wins!";
  }
  get scoreLine() {
    return this.two ? `Player 1  ${fmt(this.ran(this.runners[0]) / 50)} m   ·   Player 2  ${fmt(this.ran(this.runners[1]) / 50)} m   ·   Score ${fmt(this.score)}`
      : `Score ${fmt(this.score)}   ·   ${fmt(this.distance / 50)} m   ·   Best ${fmt(best(this.title))}`;
  }
  ran(p) { return p.outAt >= 0 ? p.outAt : this.distance; }
  padKey(b) { return b === "a" || b === "b" || b === "up" ? " " : undefined; }
  restart() {
    this.roofs = [{ x: -60, width: 720, top: 360, vent: -1, coin: -1, seed: 1, taken: false }];
    this.speed = 330; this.distance = this.time = 0;
    while (this.lastRoof.x + this.lastRoof.width < 1800) this.addRoof();
    const runner = (x, color) => ({ x, color, y: 360 - 26, vy: 0, grounded: true, jumps: 0, bonus: 0, outAt: -1, trail: [] });
    this.runners = this.two ? [runner(170, null), runner(100, P2)] : [runner(170, null)];
  }
  get lastRoof() { return this.roofs[this.roofs.length - 1]; }
  addRoof() {
    const last = this.lastRoof, gap = 70 + rand() * (50 + this.speed * 0.12), width = 160 + rand() * 280;
    const top = clamp(last.top + (rand() * 180 - 90), 230, 420);
    const roof = { x: last.x + last.width + gap, width, top, seed: Math.floor(rand() * 2 ** 31), vent: -1, coin: -1, taken: false };
    if (width > 260 && rand() < 0.4) roof.vent = width * (0.45 + rand() * 0.25);
    if (rand() < 0.55) roof.coin = width * (0.2 + rand() * 0.6);
    this.roofs.push(roof);
  }
  jump(p) {
    if (!p || p.outAt >= 0) return;
    if (p.grounded) { p.vy = -780; p.grounded = false; p.jumps = 1; } else if (p.jumps < 2) { p.vy = -680; p.jumps = 2; }
  }
  key(k, d) { if (d && (k === " " || k === "ArrowUp" || k === "w")) this.jump(this.runners[0]); }
  key2(k, d) { if (d && (k === " " || k === "ArrowUp")) this.jump(this.runners[1]); }
  step(dt) {
    this.time += dt; this.speed = Math.min(760, this.speed + 9 * dt);
    const dx = this.speed * dt; this.distance += dx;
    for (const r of this.roofs) r.x -= dx;
    this.roofs = this.roofs.filter((r) => r.x + r.width >= -120);
    while (this.lastRoof.x + this.lastRoof.width < 900 + 400) this.addRoof();
    for (const p of this.runners) {
      if (p.outAt >= 0) { p.trail.shift(); continue; }
      if (this.fell(p, dt)) { p.outAt = this.distance; continue; }
      p.trail.push([p.x + 13, p.y + 13]); while (p.trail.length > 10) p.trail.shift();
    }
    this.score = Math.floor(this.distance / 50) + this.runners.reduce((n, p) => n + p.bonus, 0);
    if (this.runners.every((p) => p.outAt >= 0)) this.endGame();
  }
  /** Moves a runner one step; true if that step ends their run. */
  fell(p, dt) {
    const BOX = 26, before = p.y + BOX; p.vy += 2300 * dt; p.y += p.vy * dt; let bottom = p.y + BOX;
    p.grounded = false;
    for (const r of this.roofs) {
      if (p.x + BOX <= r.x || p.x >= r.x + r.width) continue;
      if (p.vy >= 0 && before <= r.top + 1 && bottom >= r.top) { p.y = r.top - BOX; p.vy = 0; p.grounded = true; p.jumps = 0; bottom = r.top; }
      else if (bottom > r.top + 6) return true; // ran into the side of a building
      if (r.vent >= 0 && p.x + BOX > r.x + r.vent + 3 && p.x < r.x + r.vent + 19 && bottom > r.top - 30) return true;
    }
    for (const r of this.roofs) if (r.coin >= 0 && !r.taken && Math.abs(r.x + r.coin - (p.x + BOX / 2)) < 22 && Math.abs(r.top - 80 - (p.y + BOX / 2)) < 26) { r.taken = true; p.bonus += 25; }
    return p.y > 540;
  }
  render(g) {
    const W = 900, H = 500, BOX = 26, A = accent();
    const sky = g.createLinearGradient(0, 0, 0, H); sky.addColorStop(0, "rgb(12,14,30)"); sky.addColorStop(1, "rgb(46,26,72)"); g.fillStyle = sky; g.fillRect(0, 0, W, H);
    glow(g, W - 120, 80, 22, [235, 232, 210]);
    const last = this.skyline[this.skyline.length - 1], span = last[0] + last[1], offset = this.distance * 0.2 % span;
    g.fillStyle = "rgb(30,24,52)";
    for (const [x, w, h] of this.skyline) for (let k = 0; k < 2; k++) { const bx = x - offset + k * span; if (bx < W && bx + w > 0) g.fillRect(bx, H - h, w, h); }
    for (const r of this.roofs) {
      if (r.x > W || r.x + r.width < 0) continue;
      const body = g.createLinearGradient(0, r.top, 0, H); body.addColorStop(0, "rgb(28,32,52)"); body.addColorStop(1, "rgb(16,18,30)");
      g.fillStyle = body; g.fillRect(r.x, r.top, r.width, H - r.top + 2);
      const lit = seeded(r.seed);
      for (let wy = r.top + 22; wy < H; wy += 30) for (let wx = r.x + 16; wx < r.x + r.width - 20; wx += 28) { const roll = lit(); if (roll < 0.28) { g.fillStyle = roll < 0.06 ? rgba(A, 120) : rgba(AMBER, 150); g.fillRect(wx, wy, 12, 14); } }
      g.strokeStyle = rgba(A, 180); g.lineWidth = 2.5; g.beginPath(); g.moveTo(r.x, r.top); g.lineTo(r.x + r.width, r.top); g.stroke();
      if (r.vent >= 0) fillRound(g, r.x + r.vent, r.top - 30, 22, 30, 4, rgba(PINK));
      if (r.coin >= 0 && !r.taken) glow(g, r.x + r.coin, r.top - 80 + Math.sin(this.time * 5 + r.seed % 7) * 4, 7, MINT);
    }
    for (const p of this.runners) {
      const c = p.color ?? A;
      p.trail.forEach(([x, y], i) => { const n = i + 1; g.fillStyle = rgba(c, n * 12); g.beginPath(); g.arc(x - n * 1.2 - 1, y, 3, 0, 7); g.fill(); });
      if (p.outAt >= 0) continue;
      fillRound(g, p.x, p.y, BOX, BOX, 7, rgba(c));
      g.fillStyle = "rgb(20,23,35)"; g.fillRect(p.x + 14, p.y + 7, 8, 5);
    }
    say(g, fmt(this.score), 26, true, WHITE, 14, 300, 20, "near");
    if (this.runners.length > 1) {
      const status = (i) => { const p = this.runners[i]; return p.outAt >= 0 ? `P${i + 1} out at ${fmt(p.outAt / 50)} m` : `P${i + 1} running`; };
      say(g, status(0), 14, true, A, 18, W - 24, 0, "far");
      say(g, status(1), 14, true, P2, 40, W - 24, 0, "far");
    } else say(g, `Best ${fmt(best(this.title))}`, 14, false, [170, 176, 200], 24, W - 24, 0, "far");
  }
  static preview(g, r) {
    const sky = g.createLinearGradient(0, r.y, 0, r.y + r.h); sky.addColorStop(0, "rgb(12,14,30)"); sky.addColorStop(1, "rgb(46,26,72)"); g.fillStyle = sky; g.fillRect(r.x, r.y, r.w, r.h);
    glow(g, r.x + r.w - r.w * 0.15, r.y + r.h * 0.2, 7, [235, 232, 210]);
    for (const [fx, top, fw] of [[0, 0.6, 0.32], [0.42, 0.52, 0.25], [0.78, 0.66, 0.3]]) {
      const bx = r.x + r.w * fx, by = r.y + r.h * top, bw = r.w * fw;
      g.fillStyle = "rgb(28,32,52)"; g.fillRect(bx, by, bw, r.h * (1 - top));
      g.strokeStyle = rgba(accent()); g.lineWidth = 2; g.beginPath(); g.moveTo(bx, by); g.lineTo(bx + bw, by); g.stroke();
      g.fillStyle = rgba(AMBER, 150); for (let i = 0; i < 3; i++) g.fillRect(bx + 8 + i * 14, by + 12, 6, 7);
    }
    fillRound(g, r.x + r.w * 0.34, r.y + r.h * 0.32, 14, 14, 4, rgba(accent()));
    glow(g, r.x + r.w * 0.55, r.y + r.h * 0.3, 4, MINT);
  }
}

// STILL LIFE — time only moves when you move. Drawing helpers for its menu tile.
const SL_GUN_LEN = { pistol: 15, shotgun: 22, smg: 19 };
const HOT = [255, 132, 90], CRATE = [44, 50, 76], CRATE_EDGE = [66, 74, 110], STEEL = [225, 229, 240];
const dot = (g, x, y, r) => { g.beginPath(); g.arc(x, y, r, 0, 7); g.fill(); };
function slBody(g, x, y, a, col, head, gun, alpha, fist, trim) {
  g.save(); g.translate(x, y); g.globalAlpha = clamp(alpha, 0, 1);
  g.fillStyle = "rgba(0,0,0,0.35)"; g.beginPath(); g.ellipse(5, 6, 17, 14, 0, 0, 7); g.fill();
  g.rotate(a);
  if (gun) { g.fillStyle = rgba(STEEL); g.fillRect(6, 1, SL_GUN_LEN[gun] + 6, 5); g.fillStyle = rgba(head); dot(g, 10, 4, 4); dot(g, 13, -3, 4); }
  else { g.fillStyle = rgba(head); dot(g, fist ? 19 : 9, 9, 4.5); dot(g, 9, -9, 4.5); }
  g.fillStyle = rgba(col); g.beginPath(); g.ellipse(0, 0, 10, 17, 0, 0, 7); g.fill();
  g.strokeStyle = "rgba(255,255,255,0.28)"; g.lineWidth = 2; g.beginPath(); g.ellipse(0, 0, 8, 15, 0, Math.PI * 1.05, Math.PI * 1.6); g.stroke();
  g.fillStyle = rgba(head); dot(g, 1, 0, 8);
  if (trim) { g.strokeStyle = rgba(trim); g.lineWidth = 3; g.beginPath(); g.arc(1, 0, 9.5, Math.PI * 0.6, Math.PI * 1.4); g.stroke(); }
  g.restore();
}
function slStreak(g, x, y, vx, vy, c, w) {
  const v = Math.hypot(vx, vy) || 1, L = Math.min(48, v * 0.07), ux = vx / v, uy = vy / v;
  g.save();
  const grad = g.createLinearGradient(x - ux * L, y - uy * L, x, y); grad.addColorStop(0, rgba(c, 0)); grad.addColorStop(1, rgba(c));
  g.strokeStyle = grad; g.lineWidth = w; g.lineCap = "round"; g.beginPath(); g.moveTo(x - ux * L, y - uy * L); g.lineTo(x, y); g.stroke();
  g.fillStyle = rgba(c); dot(g, x, y, w); if (c === HOT) { g.fillStyle = "rgb(255,243,220)"; dot(g, x, y, 1.6); }
  g.restore();
}
// The game itself is a 3D page of its own (games/still-life/index.html, three.js and Mixamo characters); only its tile is drawn here.
const StillLife = {
  preview(g, r) {
    const s = r.h / 140, vw = r.w / s, A = accent();
    g.save(); g.translate(r.x, r.y); g.scale(s, s);
    g.fillStyle = "rgba(255,255,255,0.05)"; for (let x = 8; x < vw; x += 18) for (let y = 8; y < 140; y += 18) g.fillRect(x, y, 1.6, 1.6);
    g.fillStyle = "rgba(0,0,0,0.35)"; g.fillRect(vw * 0.56 + 5, 22, 30, 44);
    g.fillStyle = rgba(CRATE); g.fillRect(vw * 0.56, 16, 30, 44); g.fillStyle = rgba(CRATE_EDGE); g.fillRect(vw * 0.56, 16, 30, 3);
    const px = vw * 0.36, py = 92, fx = vw * 0.84, fy = 104, a = Math.atan2(py - fy, px - fx);
    slBody(g, fx, fy, a, PINK, darken(PINK, 0.4), "pistol", 1, false, null);
    slBody(g, vw * 0.14, 32, Math.atan2(py - 32, px - vw * 0.14), PINK, darken(PINK, 0.4), "shotgun", 1, false, null);
    slStreak(g, px + (fx - px) * 0.45, py + (fy - py) * 0.45, Math.cos(a) * 290, Math.sin(a) * 290, HOT, 4);
    slBody(g, px, py, -0.3, A, darken(A, 0.4), "pistol", 1, false, WHITE);
    slStreak(g, px + Math.cos(-0.3) * 70, py + Math.sin(-0.3) * 70, Math.cos(-0.3) * 780, Math.sin(-0.3) * 780, WHITE, 3);
    g.restore();
  }
};
// HEADCOUNT — lead a squad down a neon city road, through gates that grow or shrink it, to the Warden. The game is a
// page of its own in 3D (games/headcount, also used by the desktop app); this draws its menu tile.
const Headcount = {
  preview(g, r) {
    g.save(); g.beginPath(); g.rect(r.x, r.y, r.w, r.h); g.clip();
    const cx = r.x + r.w / 2, hy = r.y + r.h * 0.3, A = accent();
    const sky = g.createLinearGradient(0, r.y, 0, hy); sky.addColorStop(0, "rgb(10,6,24)"); sky.addColorStop(1, "rgb(58,16,72)");
    g.fillStyle = sky; g.fillRect(r.x, r.y, r.w, r.h);
    const sr = r.h * 0.2, sun = g.createLinearGradient(0, hy - sr * 1.1, 0, hy + sr * 0.9); sun.addColorStop(0, "rgb(255,214,90)"); sun.addColorStop(1, "rgb(255,60,140)");
    g.fillStyle = sun; dot(g, cx, hy - sr * 0.1, sr);
    g.fillStyle = "rgb(40,12,50)"; for (let i = 0; i < 4; i++) g.fillRect(cx - sr, hy - r.h * 0.08 + i * r.h * 0.045, sr * 2, 1.5 + i);
    g.fillStyle = "rgb(14,12,24)"; g.fillRect(r.x, hy, r.w, r.y + r.h - hy);
    const rnd = seeded(7);
    for (const side of [-1, 1]) for (let i = 0; i < 4; i++) {
      const w = r.w * 0.09, h = r.h * (0.35 + rnd() * 0.4), x = side < 0 ? r.x + i * w : r.x + r.w - (i + 1) * w, warm = rnd() < 0.5;
      g.fillStyle = "rgb(26,26,44)"; g.fillRect(x, r.y + r.h - h, w - 2, h);
      g.fillStyle = warm ? "rgba(255,210,140,0.8)" : "rgba(140,230,255,0.8)";
      for (let wy = r.y + r.h - h + 4; wy < r.y + r.h - 4; wy += 6) for (let wx = x + 3; wx < x + w - 5; wx += 5) if (rnd() < 0.3) g.fillRect(wx, wy, 2, 3);
    }
    const topW = r.w * 0.04, botW = r.w * 0.36, bottom = r.y + r.h;
    g.fillStyle = "rgb(22,22,34)"; g.beginPath(); g.moveTo(cx - topW, hy); g.lineTo(cx + topW, hy); g.lineTo(cx + botW, bottom); g.lineTo(cx - botW, bottom); g.fill();
    g.strokeStyle = rgba(A); g.lineWidth = 2.5; g.beginPath(); g.moveTo(cx - topW, hy); g.lineTo(cx - botW, bottom); g.moveTo(cx + topW, hy); g.lineTo(cx + botW, bottom); g.stroke();
    const gy = hy + (bottom - hy) * 0.28, gw = topW + (botW - topW) * 0.28, gh = r.h * 0.16, size = Math.max(9, gh * 0.55);
    g.fillStyle = "rgba(70,170,255,0.47)"; g.fillRect(cx - gw, gy - gh, gw - 1, gh);
    g.fillStyle = "rgba(255,60,110,0.47)"; g.fillRect(cx + 1, gy - gh, gw - 1, gh);
    say(g, "×2", size, true, WHITE, gy - gh / 2 - size * 0.62, gw, cx - gw); say(g, "−8", size, true, WHITE, gy - gh / 2 - size * 0.62, gw, cx);
    g.fillStyle = rgba(A);
    for (let i = 0; i < 18; i++) { const rr = 2.6 * Math.sqrt(i), a = i * 2.39996; dot(g, cx - r.w * 0.08 + Math.cos(a) * rr * 1.4, bottom - r.h * 0.16 + Math.sin(a) * rr * 0.7, 2.2); }
    g.restore();
  },
};


// REBOUND — neon dodgeball against the Vanguard with Mixamo characters. The game is a page of its own in 3D
// (games/rebound, also used by the desktop app); this draws its menu tile: the court from behind your baseline.
const Rebound = {
  preview(g, r) {
    g.save(); g.beginPath(); g.rect(r.x, r.y, r.w, r.h); g.clip();
    const A = accent(), P = [255, 77, 141], cx = r.x + r.w / 2, bottom = r.y + r.h;
    const bg = g.createLinearGradient(0, r.y, 0, bottom); bg.addColorStop(0, "rgb(12,8,26)"); bg.addColorStop(1, "rgb(6,5,14)");
    g.fillStyle = bg; g.fillRect(r.x, r.y, r.w, r.h);
    // Crowd dots in the stands behind the far end.
    const rnd = seeded(11);
    for (let row = 0; row < 4; row++) for (let x = r.x + 4; x < r.x + r.w - 4; x += 7) {
      if (rnd() < 0.2) continue;
      g.fillStyle = rnd() < 0.35 ? rgba(rnd() < 0.5 ? A : P, 150) : "rgba(90,90,120,0.55)";
      dot(g, x + rnd() * 3, r.y + r.h * 0.06 + row * r.h * 0.05, 2);
    }
    // The court in perspective: far half pink, near half your colour, a glowing centre line.
    const farY = r.y + r.h * 0.3, midY = r.y + r.h * 0.5, nearY = bottom - r.h * 0.04;
    const farW = r.w * 0.26, midW = r.w * 0.34, nearW = r.w * 0.48;
    const quad = (y0, w0, y1, w1, fill) => { g.fillStyle = fill; g.beginPath(); g.moveTo(cx - w0, y0); g.lineTo(cx + w0, y0); g.lineTo(cx + w1, y1); g.lineTo(cx - w1, y1); g.fill(); };
    quad(farY, farW, midY, midW, rgba(P, 46)); quad(midY, midW, nearY, nearW, rgba(A, 46));
    g.lineWidth = 2; g.strokeStyle = rgba(P, 220); g.beginPath(); g.moveTo(cx - midW, midY); g.lineTo(cx - farW, farY); g.lineTo(cx + farW, farY); g.lineTo(cx + midW, midY); g.stroke();
    g.strokeStyle = rgba(A, 230); g.beginPath(); g.moveTo(cx - midW, midY); g.lineTo(cx - nearW, nearY); g.lineTo(cx + nearW, nearY); g.lineTo(cx + midW, midY); g.stroke();
    g.strokeStyle = "rgba(230,225,255,0.95)"; g.lineWidth = 2.5; g.beginPath(); g.moveTo(cx - midW, midY); g.lineTo(cx + midW, midY); g.stroke();
    // Players: three of theirs far away, three of yours near, with rings.
    const player = (x, y, s, c) => { g.strokeStyle = rgba(c, 220); g.lineWidth = 1.5; g.beginPath(); g.ellipse(x, y, s * 1.3, s * 0.45, 0, 0, 7); g.stroke(); g.fillStyle = rgba(c, 235); g.fillRect(x - s * 0.35, y - s * 2.1, s * 0.7, s * 1.9); dot(g, x, y - s * 2.5, s * 0.45); };
    for (const k of [-1, 0, 1]) player(cx + k * farW * 0.6, farY + r.h * 0.07, r.h * 0.035, P);
    for (const k of [-1, 0, 1]) player(cx + k * nearW * 0.55, nearY - r.h * 0.12, r.h * 0.06, A);
    // A ball in flight with its arc, from your side toward theirs.
    const x0 = cx + nearW * 0.55, y0 = nearY - r.h * 0.26, x1 = cx - farW * 0.15, y1 = farY + r.h * 0.02;
    g.setLineDash([4, 4]); g.strokeStyle = "rgba(255,193,77,0.8)"; g.lineWidth = 2; g.beginPath(); g.moveTo(x0, y0); g.quadraticCurveTo((x0 + x1) / 2, r.y + r.h * 0.12, x1, y1); g.stroke(); g.setLineDash([]);
    const bx = (x0 + x1) / 2 + r.w * 0.04, by = r.y + r.h * 0.2, br = r.h * 0.05;
    const ball = g.createRadialGradient(bx - br * 0.3, by - br * 0.3, 1, bx, by, br); ball.addColorStop(0, "#fff"); ball.addColorStop(0.6, "#ffd27a"); ball.addColorStop(1, "#ff7a3d");
    g.fillStyle = ball; dot(g, bx, by, br);
    g.restore();
  },
};

const Showdown = {
  preview(g, r) {
    g.save(); g.beginPath(); g.rect(r.x, r.y, r.w, r.h); g.clip();
    const A = accent(), P = [255, 77, 141], cx = r.x + r.w / 2, bottom = r.y + r.h, floorY = r.y + r.h * 0.62;
    const sky = g.createLinearGradient(0, r.y, 0, floorY); sky.addColorStop(0, "rgb(8,6,22)"); sky.addColorStop(1, "rgb(52,20,58)");
    g.fillStyle = sky; g.fillRect(r.x, r.y, r.w, r.h);
    // Stars and a soft moon.
    const rnd = seeded(5);
    g.fillStyle = "rgba(200,200,255,0.55)"; for (let i = 0; i < 26; i++) dot(g, r.x + rnd() * r.w, r.y + rnd() * r.h * 0.4, 0.8);
    const mx = r.x + r.w * 0.22, my = r.y + r.h * 0.2, mr = r.h * 0.09;
    const halo = g.createRadialGradient(mx, my, 0, mx, my, mr * 3); halo.addColorStop(0, "rgba(181,154,255,0.25)"); halo.addColorStop(1, "rgba(181,154,255,0)");
    g.fillStyle = halo; dot(g, mx, my, mr * 3); g.fillStyle = "rgb(214,200,182)"; dot(g, mx, my, mr);
    // The temple: pillars, a beam and a two-tier roof with a neon eave.
    const tw = r.w * 0.62, tl = cx - tw / 2, roofY = r.y + r.h * 0.3;
    g.fillStyle = "rgb(20,15,32)";
    g.beginPath(); g.moveTo(cx - tw * 0.28, r.y + r.h * 0.16); g.lineTo(cx + tw * 0.28, r.y + r.h * 0.16); g.lineTo(cx + tw * 0.38, roofY - r.h * 0.07); g.lineTo(cx - tw * 0.38, roofY - r.h * 0.07); g.fill();
    g.beginPath(); g.moveTo(cx - tw * 0.4, roofY - r.h * 0.07); g.lineTo(cx + tw * 0.4, roofY - r.h * 0.07); g.lineTo(cx + tw * 0.56, roofY); g.lineTo(cx - tw * 0.56, roofY); g.fill();
    g.strokeStyle = rgba(A, 220); g.lineWidth = 1.5; g.beginPath(); g.moveTo(cx - tw * 0.56, roofY); g.lineTo(cx + tw * 0.56, roofY); g.stroke();
    g.fillStyle = "rgb(92,26,34)";
    for (let i = 0; i < 6; i++) g.fillRect(tl + (i + 0.5) * tw / 6 - 2, roofY + 2, 4, floorY - roofY - 2);
    g.fillStyle = "rgb(255,120,40)"; for (let i = 0; i < 5; i++) dot(g, tl + (i + 1) * tw / 6, roofY + r.h * 0.07, r.h * 0.018);
    // The floor and its rune circle.
    g.fillStyle = "rgb(34,30,46)"; g.fillRect(r.x, floorY, r.w, bottom - floorY);
    g.strokeStyle = rgba(A, 110); g.lineWidth = 1.5; g.beginPath(); g.ellipse(cx, floorY + (bottom - floorY) * 0.55, r.w * 0.4, (bottom - floorY) * 0.38, 0, 0, 7); g.stroke();
    // Two fighters: yours throwing a punch, theirs in guard; an impact star between them.
    const s = r.h * 0.17, base = bottom - r.h * 0.08;
    const fighter = (x, dir, c, punch) => {
      g.strokeStyle = rgba(c, 240); g.fillStyle = rgba(c, 240); g.lineCap = "round";
      const hipX = x, hipY = base - s * 1.0, shX = x + dir * s * 0.14, shY = base - s * 1.75;
      g.lineWidth = s * 0.24; g.beginPath(); g.moveTo(x - dir * s * 0.5, base); g.lineTo(hipX, hipY); g.lineTo(x + dir * s * 0.55, base); g.stroke();
      g.lineWidth = s * 0.36; g.beginPath(); g.moveTo(hipX, hipY); g.lineTo(shX, shY); g.stroke();
      dot(g, shX + dir * s * 0.08, shY - s * 0.36, s * 0.2);
      g.lineWidth = s * 0.16; g.beginPath(); g.moveTo(shX, shY); g.lineTo(shX + dir * s * (punch ? 0.85 : 0.35), shY + (punch ? 0 : s * 0.15)); if (!punch) g.lineTo(shX + dir * s * 0.4, shY - s * 0.2); g.stroke();
      g.beginPath(); g.moveTo(shX, shY); g.lineTo(shX + dir * s * 0.25, shY + s * 0.25); g.lineTo(shX + dir * s * 0.32, shY - s * 0.12); g.stroke();
      const glow = g.createRadialGradient(x, base, 0, x, base, s * 0.8); glow.addColorStop(0, rgba(c, 90)); glow.addColorStop(1, rgba(c, 0));
      g.fillStyle = glow; g.fillRect(x - s, base - s * 0.3, s * 2, s * 0.6);
    };
    fighter(cx - s * 0.75, 1, A, true); fighter(cx + s * 0.9, -1, P, false);
    const ix = cx + s * 0.28, iy = base - s * 1.75;
    g.fillStyle = "rgba(255,236,190,0.95)"; g.beginPath();
    for (let i = 0; i < 16; i++) { const a = (i / 16) * Math.PI * 2, rr = i % 2 ? s * 0.12 : s * 0.38; g.lineTo(ix + Math.cos(a) * rr, iy + Math.sin(a) * rr); }
    g.fill();
    // Health bars.
    const bw = r.w * 0.36, by = r.y + r.h * 0.05, bh = Math.max(4, r.h * 0.04);
    g.fillStyle = "rgba(10,8,22,0.8)"; g.fillRect(r.x + r.w * 0.06, by, bw, bh); g.fillRect(r.x + r.w * 0.94 - bw, by, bw, bh);
    g.fillStyle = "rgb(70,210,110)"; g.fillRect(r.x + r.w * 0.06, by, bw * 0.75, bh);
    g.fillStyle = "rgb(226,61,94)"; g.fillRect(r.x + r.w * 0.94 - bw * 0.3, by, bw * 0.3, bh);
    g.restore();
  },
};

// DEAD MILE — a squad against the horde on a two-lane highway. The game is a page of its own in 3D (games/dead-mile,
// also used by the desktop app); this draws its menu tile.
const DeadMile = {
  preview(g, r) {
    g.save(); g.beginPath(); g.rect(r.x, r.y, r.w, r.h); g.clip();
    const cx = r.x + r.w / 2, hy = r.y + r.h * 0.24, bottom = r.y + r.h, A = accent(), rnd = seeded(5), side = (t) => r.w * (0.05 + 0.4 * t), at = (t) => hy + (bottom - hy) * t;
    const sky = g.createLinearGradient(0, r.y, 0, hy); sky.addColorStop(0, "rgb(96,124,140)"); sky.addColorStop(1, "rgb(206,206,180)"); g.fillStyle = sky; g.fillRect(r.x, r.y, r.w, r.h);
    for (let i = 0; i < 12; i++) { const w = r.w * (0.05 + rnd() * 0.06), h = r.h * (0.06 + rnd() * 0.16); g.fillStyle = "rgb(140,146,136)"; g.fillRect(r.x + rnd() * r.w, hy - h, w, h + 2); }
    g.fillStyle = "rgb(94,98,80)"; g.fillRect(r.x, hy, r.w, bottom - hy);
    for (const s of [-1, 1]) for (let i = 0; i < 2; i++) { const w = r.w * 0.11, x = cx + s * r.w * (0.33 + i * 0.11) - w / 2, y = r.y + r.h * (0.2 - i * 0.07); g.fillStyle = i ? "rgb(122,81,54)" : "rgb(108,116,112)"; g.fillRect(x, y, w, r.h); g.fillStyle = "rgb(201,154,30)"; g.fillRect(x, y + r.h * 0.12, w, 3); }
    const quad = (c, a, b, t0, t1) => { g.fillStyle = c; g.beginPath(); g.moveTo(cx + a * side(t0), at(t0)); g.lineTo(cx + b * side(t0), at(t0)); g.lineTo(cx + b * side(t1), at(t1)); g.lineTo(cx + a * side(t1), at(t1)); g.fill(); };
    quad("rgb(196,150,32)", -1.08, 1.08, 0, 1); quad("rgb(74,75,80)", -1, 1, 0, 1); quad("rgb(170,168,160)", -0.04, 0.04, 0, 0.6);
    for (const s of [-0.5, 0.5]) for (let i = 0; i < 5; i++) quad("rgb(225,222,208)", s - 0.012, s + 0.012, i * 0.2, i * 0.2 + 0.09);
    [[0.12, "+1", "47,157,255"], [0.24, "+3", "180,92,255"], [0.42, "+2", "47,157,255"]].forEach(([t, text, c]) => { const w = side(t) * 0.84, h = r.h * (0.07 + t * 0.32), x = cx + side(t) * 0.08; g.fillStyle = `rgba(${c},0.72)`; g.fillRect(x, at(t) - h, w, h); const z = Math.max(7, h * 0.7); say(g, text, z, true, WHITE, at(t) - h / 2 - z * 0.62, w, x); });
    for (let i = 0; i < 26; i++) { const t = 0.05 + (i / 26) * 0.5, x = cx - side(t) * (0.12 + rnd() * 0.8), k = r.h * (0.012 + t * 0.045); g.fillStyle = i % 3 ? "rgb(92,112,62)" : "rgb(122,96,74)"; g.fillRect(x - k * 0.8, at(t) - k * 3.4, k * 1.6, k * 3.4); dot(g, x, at(t) - k * 4, k * 0.85); }
    const bt = 0.4, bw = side(bt) * 0.62, bx = cx - side(bt) * 0.86, bh = bw * 0.62; g.fillStyle = "rgb(150,100,52)"; g.fillRect(bx, at(bt) - bh, bw, bh); g.strokeStyle = "rgb(84,50,22)"; g.lineWidth = 2; g.strokeRect(bx, at(bt) - bh, bw, bh); say(g, "54", bh * 0.7, true, WHITE, at(bt) - bh / 2 - bh * 0.43, bw, bx);
    const sx = cx - side(0.86) * 0.42, sy = at(0.88), u = r.h * 0.026;
    g.strokeStyle = "rgb(255,214,122)"; g.lineWidth = 2; for (let i = 0; i < 7; i++) { const x = sx + (i - 3) * u * 1.5, y = sy - r.h * (0.16 + rnd() * 0.2); g.beginPath(); g.moveTo(x, y); g.lineTo(x + (cx - x) * 0.03, y - u * 2); g.stroke(); }
    for (let i = 0; i < 9; i++) { const x = sx + ((i % 5) - 2 + (i > 4 ? 0.5 : 0)) * u * 2, y = sy + (i > 4 ? u * 2.2 : 0); g.fillStyle = "rgb(44,58,70)"; g.fillRect(x - u * 0.75, y - u * 3, u * 1.5, u * 3); g.fillStyle = rgba(A); dot(g, x, y - u * 3.6, u * 0.8); }
    g.restore();
  },
};

// MINESWEEPER — a page of its own (games/minesweeper, also used by the desktop app); this draws its menu tile.
const Minesweeper = {
  // "." covered, "F" flag, "*" mine, "0" to "8" open
  rows: ["..1111F.", "..1F1111", "F.211000", ".*100011", "..10001F"],
  preview(g, r) {
    const colors = ["", "#5cb3ff", "#5fe39a", "#ff7d76"], n = this.rows[0].length, c = Math.max(r.w / n, r.h / this.rows.length), x0 = r.x + (r.w - c * n) / 2, y0 = r.y + (r.h - c * this.rows.length) / 2;
    g.save(); g.beginPath(); g.rect(r.x, r.y, r.w, r.h); g.clip(); g.fillStyle = "#0f111a"; g.fillRect(r.x, r.y, r.w, r.h);
    this.rows.forEach((row, j) => [...row].forEach((k, i) => {
      const x = x0 + i * c, y = y0 + j * c, cx = x + c / 2, cy = y + c / 2, num = +k;
      fillRound(g, x + 1, y + 1, c - 2, c - 2, c * 0.17, k === "*" ? "#ff4038" : k === "." || k === "F" ? "#454d72" : "#171a27");
      if (num) say(g, k, c * 0.62, true, colors[num], y + c * 0.06, c, x);
      if (k === "F") { g.fillStyle = "#fff"; g.fillRect(cx - c * 0.2, cy - c * 0.3, c * 0.08, c * 0.6); g.fillStyle = "#ff5a52"; poly(g, [[cx - c * 0.12, cy - c * 0.32], [cx + c * 0.3, cy - c * 0.12], [cx - c * 0.12, cy + c * 0.08]]); g.fill(); }
      if (k === "*") { g.fillStyle = g.strokeStyle = "#0b0d16"; g.lineWidth = c * 0.07; for (let a = 0; a < 4; a++) { const dx = Math.cos(a * Math.PI / 4) * c * 0.31, dy = Math.sin(a * Math.PI / 4) * c * 0.31; g.beginPath(); g.moveTo(cx - dx, cy - dy); g.lineTo(cx + dx, cy + dy); g.stroke(); } g.beginPath(); g.arc(cx, cy, c * 0.22, 0, 7); g.fill(); }
    }));
    g.restore();
  },
};

export const BUILT_SECTION = "Made for STREAM", CONSOLES_SECTION = "Consoles";
export const GAMES = [
  { title: "Rally", tagline: "A fast paddle duel against the computer. The ball speeds up with every hit. First to 7 wins.", help: "↑ ↓  move   ·   P  pause   ·   Esc  back   ·   Start pause, Ⓑ back\nController (Start + ⋯ together leave the game): stick or D-pad   ·   2 players (versus): Player 2 presses Ⓐ or 2 on the start screen; on the keyboard W S", touch: [["▲", "ArrowUp"], ["▼", "ArrowDown"]], touchTwo: true, create: () => new Rally(), preview: Rally.preview },
  { title: "Stackfall", tagline: "Rotate and drop falling blocks to clear full rows. It gets faster every level.", help: "← →  move   ·   ↑  rotate   ·   ↓  faster   ·   Space  drop   ·   P  pause   ·   Esc  back   ·   Start pause, Ⓑ back\nController (Start + ⋯ together leave the game): D-pad move, Ⓐ rotate, Ⓧ drop   ·   2 players (versus): Player 2 presses Ⓐ or 2 on the start screen; on the keyboard W A S D, F rotate, H drop", touch: [["◀", "ArrowLeft"], ["⟳", "ArrowUp", "r"], ["▼", "ArrowDown"], ["▶", "ArrowRight"], ["Drop", " "]], create: () => new Stackfall(), preview: Stackfall.preview },
  { title: "Signal Orbit", tagline: "Orbit the broadcast tower, hop between rings, catch signals and dodge the static.", help: "↑ ↓  change ring   ·   P  pause   ·   Esc  back   ·   Start pause, Ⓑ back\nController (Start + ⋯ together leave the game): ↑ or Ⓐ out, ↓ or Ⓑ in   ·   2 players: Player 2 presses Ⓐ or 2 on the start screen; on the keyboard W out, S in", touch: [["▼ In", "ArrowDown"], ["▲ Out", "ArrowUp"]], create: () => new SignalOrbit(), preview: SignalOrbit.preview },
  { title: "Coil", tagline: "Steer a growing line of light to eat signals. Golden bonuses are worth more the faster you reach them.", help: "Arrows  steer   ·   P  pause   ·   Esc  back   ·   Start pause, Ⓑ back\nController (Start + ⋯ together leave the game): stick or D-pad   ·   2 players (versus): Player 2 presses Ⓐ or 2 on the start screen; on the keyboard W A S D", touch: [["◀", "ArrowLeft"], ["▲", "ArrowUp"], ["▼", "ArrowDown"], ["▶", "ArrowRight"]], swipe: true, create: () => new Coil(), preview: Coil.preview },
  { title: "Shatter", tagline: "Break every brick with the ball. Tough bricks take two hits; catch falling power-ups.", help: "← →  or mouse  move   ·   Space  launch   ·   P  pause   ·   Esc  back   ·   Start pause, Ⓑ back\nController (Start + ⋯ together leave the game): ← → move, Ⓐ launch   ·   2 players: Player 2 presses Ⓐ or 2 on the start screen; on the keyboard A D, F launch", touch: [["◀", "ArrowLeft"], ["Launch", " "], ["▶", "ArrowRight", "r"]], create: () => new Shatter(), preview: Shatter.preview },
  { title: "Drift", tagline: "Fly through a field of rocks and blast them apart. Big rocks split into faster small ones.", help: "← →  turn   ·   ↑  thrust   ·   Space  fire   ·   P  pause   ·   Esc  back   ·   Start pause, Ⓑ back\nController (Start + ⋯ together leave the game): ← → turn, ↑ or Ⓑ thrust, Ⓐ fire   ·   2 players: Player 2 presses Ⓐ or 2 on the start screen; on the keyboard A D turn, W thrust, F fire", touch: [["⟲", "ArrowLeft"], ["⟳", "ArrowRight"], ["Thrust", "ArrowUp", "r"], ["Fire", " "]], create: () => new Drift(), preview: Drift.preview },
  { title: "Nightline", tagline: "Run the rooftops of a city at night. Jump the gaps, double-jump in the air, dodge vents, grab signals.", help: "Space or ↑  jump (twice to double-jump)   ·   P  pause   ·   Esc  back   ·   Start pause, Ⓑ back\nController (Start + ⋯ together leave the game): Ⓐ jump   ·   2 players: Player 2 presses Ⓐ or 2 on the start screen; on the keyboard W or F jump", touch: [["Jump", " "]], tap: " ", create: () => new Nightline(), preview: Nightline.preview },
  // Still Life, Headcount, Rebound, Showdown and Dead Mile (3D) and Minesweeper are pages of their own, shown in a frame instead of on the shared canvas.
  { title: "Still Life", tagline: "Time moves only when you move. Freeze, read the bullets in the air, then clear each room. Throw an empty gun to stun.", help: "WASD or arrows  move   ·   Mouse  aim   ·   Click  shoot   ·   Right-click or Q  throw   ·   E  swap gun   ·   V  view: overhead, first or third person (the mouse looks around)   ·   P  pause   ·   Esc  back\nController (Start + ⋯ together leave the game): left stick move, right stick aim, Ⓐ shoot, Ⓑ throw, Ⓧ swap, ⋯ view   ·   2 players take turns: Player 2 presses Ⓐ or 2 on the start screen", page: "games/still-life/index.html", preview: StillLife.preview },
  { title: "Headcount", tagline: "Lead a squad down a neon city road at night. Run through the better gates, shoot crates for bigger guns, grab power-ups, dodge saws and turrets, then take down the Warden.", help: "← →  or mouse  steer (drag on a touch screen)   ·   P  pause   ·   Esc  back\nController (Start + ⋯ together leave the game): stick steer, Start pause, Ⓑ back   ·   2 players take turns: Player 2 presses Ⓐ or 2 on the start screen", page: "games/headcount/index.html", preview: Headcount.preview },
  { title: "Rebound", tagline: "Neon dodgeball against the Vanguard. Hit them to knock them out, catch their throws to bring a teammate back, block with a ball and charge up a power shot. Win two rounds to take each match.", help: "WASD or arrows  move   ·   Mouse  aim   ·   Click  throw (hold to power up)   ·   Space or right-click  catch or block   ·   Shift  dodge   ·   P  pause   ·   Esc  back\nController (Start + ⋯ together leave the game): stick move, Ⓐ throw (hold), Ⓑ catch, Ⓧ dodge   ·   2 players together: Player 2 presses Ⓐ or 2 on the start screen; on the keyboard arrows, , catch, . throw, / dodge", page: "games/rebound/index.html", preview: Rebound.preview },
  { title: "Showdown", tagline: "A one-on-one fighting game in a temple courtyard at night. Pick from six fighters, chain punches and kicks, throw specials, then climb the ladder to Goliath. Win the fight and finish it in style.", help: "A D or ← →  walk   ·   W or ↑  jump   ·   S or ↓  crouch   ·   J  punch   ·   K  kick   ·   L  special (→ L dash attack)   ·   Space  block (time it to parry)   ·   U  Overdrive   ·   P  pause   ·   Esc  back\nController (Start + ⋯ together leave the game): stick move, Ⓧ punch, Ⓐ kick, Ⓨ special, R2 Overdrive   ·   2 players (versus): Player 2 presses Ⓐ or 2 on the title screen", page: "games/showdown/index.html", preview: Showdown.preview },
  { title: "Dead Mile", tagline: "The highway out of a dead city is two lanes wide: the horde fills one, reinforcements line the other. Grow the squad, break crates for bigger guns, hire specialists and beat the boss waiting at the end of every mile.", help: "← →  or mouse  steer (drag on a touch screen)   ·   ↑  push forward   ·   Space or right-click  airstrike   ·   U  upgrades (start screen)   ·   P  pause   ·   Esc  back\nController (Start + ⋯ together leave the game): stick or D-pad steer, up or Ⓐ push, Ⓧ airstrike, Start pause, Ⓑ back   ·   2 players take turns: Player 2 presses Ⓐ or 2 on the start screen", page: "games/dead-mile/index.html", preview: DeadMile.preview },
  { title: "Minesweeper", tagline: "Clear the field without setting off a mine. Three sizes, a safe first dig, and boards you can work out without guessing.", help: "Click  dig   ·   Right-click  flag   ·   Click a number with enough flags to dig around it   ·   H  hint   ·   N  new board   ·   P  pause   ·   Esc  back\nKeys: arrows move, Space digs, F flags   ·   Controller (Start + ⋯ together leave the game): stick or D-pad move, Ⓐ dig, Ⓑ or Ⓧ flag, Ⓨ hint, Start pause", page: "games/minesweeper/index.html", preview: (g, r) => Minesweeper.preview(g, r) },
];

for (const game of GAMES) game.section = BUILT_SECTION;

/**
 * The consoles' tiles, then the games made for STREAM. The consoles, their help and their pictures are in
 * games/nintendo/consoles.json (the desktop app draws from it too); with a server, those with no games are left out.
 */
export async function loadGames() {
  let consoles = [];
  try { consoles = (await (await fetch("games/nintendo/consoles.json")).json()).consoles; } catch { return GAMES; }
  let counts = null;
  try { const r = await fetch("api/roms/list?system=all"); if (r.ok) counts = Object.fromEntries((await r.json()).consoles.map((c) => [c.id ?? c.Id, c.count ?? c.Count])); } catch { /* no server: show them all */ }
  const tiles = [];
  for (const c of consoles) {
    const count = counts ? counts[c.id] ?? 0 : -1;
    if (count === 0) continue;
    tiles.push({
      title: c.title, tagline: c.tagline, help: c.help, section: CONSOLES_SECTION,
      note: count < 0 ? "Your games" : count === 1 ? "1 game" : `${count.toLocaleString()} games`,
      page: `games/nintendo/index.html?system=${c.id}`,
      preview: consolePicture(c),
    });
  }
  return [...tiles, ...GAMES];
}

// The tile's colours, a soft light behind the middle (so dark controllers stand out), and the console's photo
// (consoles.json), fitted and centred. The photo loads in the background; the tile is drawn again once it has.
function consolePicture(c) {
  const photo = new Image(), waiting = new Set();
  photo.src = `games/nintendo/${c.image}`;
  photo.addEventListener("load", () => { for (const redraw of waiting) redraw(); waiting.clear(); }, { once: true });
  const draw = (g, r) => {
    const back = g.createLinearGradient(r.x, r.y, r.x + r.w * 0.5, r.y + r.h);
    back.addColorStop(0, c.bg[0]); back.addColorStop(1, c.bg[1]); g.fillStyle = back; g.fillRect(r.x, r.y, r.w, r.h);
    g.save(); g.translate(r.x + r.w / 2, r.y + r.h / 2); g.scale(r.w * 0.38, r.h * 0.55);
    const light = g.createRadialGradient(0, 0, 0, 0, 0, 1);
    light.addColorStop(0, "rgba(255,255,255,0.31)"); light.addColorStop(1, "rgba(255,255,255,0)");
    g.fillStyle = light; g.beginPath(); g.arc(0, 0, 1, 0, Math.PI * 2); g.fill(); g.restore();
    if (photo.complete && photo.naturalWidth) {
      const k = Math.min(r.w * 0.84 / photo.naturalWidth, r.h * 0.84 / photo.naturalHeight), w = photo.naturalWidth * k, h = photo.naturalHeight * k;
      g.imageSmoothingQuality = "high"; g.drawImage(photo, r.x + (r.w - w) / 2, r.y + (r.h - h) / 2, w, h);
    } else if (!photo.complete) waiting.add(() => draw(g, r));
  };
  return draw;
}


/** True where a finger is the main pointer: the games say "tap", and show on-screen buttons. */
const TOUCH = matchMedia("(pointer: coarse)").matches;
/** Runs one game on a canvas: ~60 fps, scaled to fit, paused when hidden or unfocused. */
export class GameRunner {
  constructor(canvas) {
    this.canvas = canvas; this.game = null; this.last = 0;
    this.pads = createPads(2); // controllers: the first is player 1, the second player 2
    /** Set by the app: a player pressed Ⓑ to leave (on the start, pause or game-over screen). */
    this.onBack = null;
    const keys = new Set([" ", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"]);
    canvas.addEventListener("keydown", (e) => { if (!this.game || e.key === "Escape") return; if (keys.has(e.key)) e.preventDefault(); if (!e.repeat) this.game.keyDown(e.key); });
    canvas.addEventListener("keyup", (e) => this.game?.keyUp(e.key));
    canvas.addEventListener("blur", (e) => { if (!e.relatedTarget?.closest?.(".touch-controls")) this.game?.pause(); });
    const point = (e, down) => { if (!this.game) return; const p = this.toLogical(e); this.game.pointer(p.x, p.y, down, e.button); if (e.pointerType !== "mouse") this.game.drag(p.x, p.y); };
    canvas.addEventListener("pointermove", (e) => { point(e, false); this.game?.pointerDelta?.(e.movementX || 0); });
    // Games that look around with the mouse (Still Life in first or third person) lock the pointer while they play;
    // losing the lock (Esc) pauses them, and the lock is released whenever the game stops wanting it.
    canvas.addEventListener("pointerdown", (e) => { if (e.pointerType === "mouse" && this.game?.wantsPointerLock?.() && document.pointerLockElement !== canvas) canvas.requestPointerLock?.()?.catch?.(() => {}); });
    document.addEventListener("pointerlockchange", () => { if (document.pointerLockElement !== canvas && this.game?.wantsPointerLock?.()) this.game.pause(); });
    canvas.addEventListener("contextmenu", (e) => { if (this.game) e.preventDefault(); }); // right-click is a game control (Still Life throws)
    const released = () => this.game?.pointerUp?.();
    canvas.addEventListener("pointerup", released); canvas.addEventListener("pointercancel", released);
    canvas.addEventListener("pointerdown", (e) => {
      canvas.focus(); point(e, true);
      if (e.pointerType === "mouse" || !this.game) return;
      // Touch: a tap starts or resumes; in play it can stand for a key (Nightline jumps), and Coil steers by swiping.
      if (this.game.phase !== "playing") { this.game.keyDown("Enter"); return; }
      if (this.info?.tap) { this.game.keyDown(this.info.tap); canvas.addEventListener("pointerup", () => this.game?.keyUp(this.info.tap), { once: true }); }
      if (this.info?.swipe) this.swipeFrom = [e.clientX, e.clientY];
    });
    canvas.addEventListener("pointerup", (e) => {
      if (!this.swipeFrom || !this.game) return;
      const dx = e.clientX - this.swipeFrom[0], dy = e.clientY - this.swipeFrom[1]; this.swipeFrom = null;
      if (Math.max(Math.abs(dx), Math.abs(dy)) < 24) return;
      const key = Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? "ArrowRight" : "ArrowLeft") : (dy > 0 ? "ArrowDown" : "ArrowUp");
      this.game.keyDown(key); this.game.keyUp(key);
    });
    document.addEventListener("visibilitychange", () => { if (document.hidden) this.game?.pause(); });
  }
  start(info, touchBar) {
    this.stop(); this.info = info; this.game = info.create(); this.last = performance.now();
    this.pads = createPads(2); // a button already held (the one that opened the game) is not a press
    if (touchBar) this.buildTouch(touchBar, info);
    this.canvas.focus(); this.loop();
  }
  // On-screen buttons for touch screens (shown by CSS only where the pointer is coarse). Holding a button
  // holds its key. Buttons never take focus, so the game doesn't pause when one is pressed.
  buildTouch(bar, info) {
    const make = (label, onDown, onUp, wide) => {
      const b = document.createElement("button"); b.type = "button"; b.tabIndex = -1; b.textContent = label; if (wide) b.className = "wide";
      const up = () => { if (!b.classList.contains("down")) return; b.classList.remove("down"); onUp?.(); };
      b.addEventListener("pointerdown", (e) => { e.preventDefault(); b.setPointerCapture?.(e.pointerId); b.classList.add("down"); onDown(); });
      b.addEventListener("pointerup", up); b.addEventListener("pointercancel", up); b.addEventListener("lostpointercapture", up);
      b.addEventListener("contextmenu", (e) => e.preventDefault());
      return b;
    };
    const group = (cls, ...list) => { const d = document.createElement("div"); d.className = cls; d.append(...list); return d; };
    const start = make("▶ ❚❚", () => { const g = this.game; if (!g) return; g.keyDown(g.phase === "ready" || g.phase === "over" ? "Enter" : "p"); }), leave = make("‹ Games", () => { this.game?.pause(); this.onBack?.(); });
    start.setAttribute("aria-label", "Start or pause"); leave.className = "leave";
    const two = info.touchTwo && make("2 players", () => { const g = this.game; if (g && g.phase !== "playing" && g.phase !== "paused") g.keyDown(g.two ? "1" : "2"); });
    // Directions under the left thumb, actions under the right ("r" moves a direction there).
    const sides = [[], []];
    for (const [label, key, side] of info.touch ?? []) { const b = make(label, () => this.game?.keyDown(key), () => this.game?.keyUp(key), label.length > 2); b.dataset.key = key; sides[side === "r" || !key.startsWith("Arrow") ? 1 : 0].push(b); }
    bar.replaceChildren(group("left", ...sides[0]), group("middle", leave, start, ...(two ? [two] : [])), group("right", ...sides[1]));
  }
  stop() { cancelAnimationFrame(this.frame); this.game = null; if (document.pointerLockElement === this.canvas) document.exitPointerLock(); }
  layout() {
    const { w, h } = this.game.logical, dpr = window.devicePixelRatio || 1;
    const cw = this.canvas.clientWidth, ch = this.canvas.clientHeight;
    if (this.canvas.width !== Math.round(cw * dpr) || this.canvas.height !== Math.round(ch * dpr)) { this.canvas.width = Math.round(cw * dpr); this.canvas.height = Math.round(ch * dpr); }
    const scale = Math.min(cw / w, ch / h);
    return { dpr, scale, ox: (cw - w * scale) / 2, oy: (ch - h * scale) / 2 };
  }
  toLogical(e) {
    const r = this.canvas.getBoundingClientRect(), { scale, ox, oy } = this.layout();
    return { x: (e.clientX - r.left - ox) / scale, y: (e.clientY - r.top - oy) / scale };
  }
  loop() {
    this.frame = requestAnimationFrame(() => this.loop());
    if (!this.game || !this.canvas.isConnected || this.canvas.offsetParent === null) { this.game?.pause(); return; }
    const now = performance.now(), dt = Math.min(0.05, (now - this.last) / 1000); this.last = now;
    if (document.hasFocus()) {
      const was = this.game.phase;
      if (this.game.pad(this.pads(), dt) === "back") { this.onBack?.(); return; }
      if (was !== "playing" && this.game.phase === "playing") this.canvas.focus(); // so blur pauses it again
    }
    if (this.game.phase === "playing") this.game.step(dt);
    if (document.pointerLockElement === this.canvas && !this.game.wantsPointerLock?.()) document.exitPointerLock();
    const g = this.canvas.getContext("2d"), { dpr, scale, ox, oy } = this.layout();
    if (scale <= 0) return;
    g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, this.canvas.width, this.canvas.height);
    g.setTransform(dpr * scale, 0, 0, dpr * scale, dpr * ox, dpr * oy);
    this.game.draw(g);
  }
}

/** Draws a game's preview art into a tile canvas. */
export function drawPreview(canvas, info) {
  const dpr = window.devicePixelRatio || 1, w = canvas.clientWidth || 300, h = canvas.clientHeight || 156;
  canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
  const g = canvas.getContext("2d"); g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.fillStyle = "rgb(14,16,26)"; g.fillRect(0, 0, w, h);
  info.preview(g, { x: 0, y: 0, w, h });
}
