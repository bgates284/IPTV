// Built-in games, ported from Games.cs: a shared loop (fixed logical play area scaled to fit, Space to start,
// P to pause, automatic pause when hidden or unfocused) and eleven games. Best scores persist locally.
import { colors } from "./theme.js";
import { load, save } from "./store.js";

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
class Game {
  phase = "ready"; score = 0; newBest = false;
  get overTitle() { return "Game over"; }
  get scoreLine() { return `Score ${fmt(this.score)}   ·   Best ${fmt(best(this.title))}`; }
  key() { }
  pointer() { }
  endGame() { this.phase = "over"; this.newBest = submit(this.title, this.score); }
  keyDown(k) {
    if (this.phase === "ready" || this.phase === "over") { if (k === " " || k === "Enter") { this.score = 0; this.newBest = false; this.restart(); this.phase = "playing"; } return; }
    if (k === "p" || k === "P" || (this.phase === "paused" && (k === " " || k === "Enter"))) { this.phase = this.phase === "paused" ? "playing" : "paused"; return; }
    if (this.phase === "playing") this.key(k, true);
  }
  keyUp(k) { if (this.phase === "playing") this.key(k, false); }
  pause() { if (this.phase === "playing") this.phase = "paused"; }
  draw(g) {
    const { w, h } = this.logical;
    fillRound(g, 0, 0, w, h, 18, "rgb(20,23,35)");
    g.save(); roundRect(g, 0, 0, w, h, 18); g.clip(); this.render(g); g.restore();
    if (this.phase === "playing") return;
    fillRound(g, 0, 0, w, h, 18, `rgba(10,12,20,${(this.phase === "paused" ? 150 : 185) / 255})`);
    const mid = h / 2;
    const heading = this.phase === "ready" ? this.title : this.phase === "paused" ? "Paused" : this.overTitle;
    const line = this.phase === "ready" ? "Press Space to start" : this.phase === "paused" ? "Press P to resume" : (this.newBest ? "New best!   ·   " : "") + this.scoreLine;
    const hint = this.phase === "over" ? "Press Space to play again" : this.phase === "ready" && best(this.title) > 0 ? `Best ${fmt(best(this.title))}` : "";
    say(g, heading, 40, true, WHITE, mid - 60, w);
    say(g, line, 18, false, this.newBest && this.phase === "over" ? accent() : [210, 214, 228], mid + 2, w);
    say(g, hint, 14, false, muted(), mid + 40, w);
  }
}

// RALLY — paddle-and-ball duel against the computer. First to 7; the ball speeds up through each rally.
class Rally extends Game {
  static W = 800; static H = 500;
  title = "Rally"; logical = { w: 800, h: 500 };
  constructor() { super(); this.restart(); }
  get overTitle() { return this.pp > this.cp ? "You win!" : "Computer wins"; }
  get scoreLine() { return `${this.pp} – ${this.cp}   ·   Longest rally ${this.longest}   ·   Best ${best(this.title)}`; }
  restart() { const H = 500, PH = 92; this.py = this.cy = (H - PH) / 2; this.pp = this.cp = this.longest = 0; this.up = this.down = false; this.serve(rand() < 0.5 ? -1 : 1); }
  serve(dir) { this.bx = 400; this.by = 250; this.rally = 0; this.delay = 0.9; const a = rand() * 0.8 - 0.4; this.vx = dir * 380 * Math.cos(a); this.vy = 380 * Math.sin(a); }
  key(k, d) { if (k === "ArrowUp" || k === "w") this.up = d; if (k === "ArrowDown" || k === "s") this.down = d; }
  step(dt) {
    const W = 800, H = 500, PW = 12, PH = 92, B = 12;
    this.py = clamp(this.py + ((this.down ? 1 : 0) - (this.up ? 1 : 0)) * 560 * dt, 10, H - PH - 10);
    const aim = this.vx > 0 ? this.by - PH / 2 + Math.sin(this.rally * 1.7) * 22 : (H - PH) / 2;
    const cs = Math.min(330 + this.rally * 14, 520);
    this.cy = clamp(this.cy + clamp(aim - this.cy, -cs * dt, cs * dt), 10, H - PH - 10);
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
    fillRound(g, W - 46, this.cy, 12, 92, 6, "rgb(200,206,225)");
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
class Stackfall extends Game {
  title = "Stackfall"; static C = 10; static R = 20; static S = 28; static BX = 24; static BY = 24;
  logical = { w: 24 * 2 + 10 * 28 + 200, h: 24 * 2 + 20 * 28 };
  constructor() { super(); this.restart(); }
  get scoreLine() { return `Score ${fmt(this.score)}   ·   Lines ${this.lines}   ·   Best ${fmt(best(this.title))}`; }
  draw_() { if (!this.bag.length) this.bag = [0, 1, 2, 3, 4, 5, 6].sort(() => rand() - 0.5); return this.bag.shift(); }
  restart() { this.board = Array.from({ length: 20 }, () => Array(10).fill(0)); this.bag = []; this.lines = 0; this.level = 1; this.flashes = []; this.soft = false; this.nextKind = this.draw_(); this.spawn(); }
  spawn() {
    this.kind = this.nextKind; this.nextKind = this.draw_(); this.piece = SHAPES[this.kind].map((r) => r.slice());
    this.px = Math.floor((10 - this.piece[0].length) / 2); this.py = this.kind === 0 ? -1 : 0; this.fall = 0; this.lock = 0;
    if (!this.fits(this.piece, this.px, this.py)) this.endGame();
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
    this.spawn();
  }
  render(g) {
    const S = 28, BX = 24, BY = 24, cols = stackColors(), M = muted();
    fillRound(g, BX - 4, BY - 4, 10 * S + 8, 20 * S + 8, 10, "rgb(14,16,26)");
    g.strokeStyle = "rgba(255,255,255,0.086)"; g.lineWidth = 1;
    for (let c = 1; c < 10; c++) { g.beginPath(); g.moveTo(BX + c * S, BY); g.lineTo(BX + c * S, BY + 20 * S); g.stroke(); }
    for (let r = 0; r < 20; r++) for (let c = 0; c < 10; c++) if (this.board[r][c]) block(g, BX + c * S, BY + r * S, S, cols[this.board[r][c] - 1]);
    if (this.phase !== "over") {
      let gy = this.py; while (this.fits(this.piece, this.px, gy + 1)) gy++;
      const s = this.piece;
      for (let r = 0; r < s.length; r++) for (let c = 0; c < s[r].length; c++) {
        if (!s[r][c]) continue;
        if (gy + r >= 0) { g.strokeStyle = rgba(cols[this.kind], 90); g.lineWidth = 1.5; g.strokeRect(BX + (this.px + c) * S + 3, BY + (gy + r) * S + 3, S - 6, S - 6); }
        if (this.py + r >= 0) block(g, BX + (this.px + c) * S, BY + (this.py + r) * S, S, cols[this.kind]);
      }
    }
    g.fillStyle = "rgba(255,255,255,0.47)"; for (const f of this.flashes) g.fillRect(BX, BY + f.row * S, 10 * S, S);
    const side = BX * 2 + 10 * S;
    say(g, "NEXT", 13, true, M, BY, 180, side, "near");
    const next = SHAPES[this.nextKind];
    for (let r = 0; r < next.length; r++) for (let c = 0; c < next[r].length; c++) if (next[r][c]) block(g, side + c * 24, BY + 28 + r * 24, 24, cols[this.nextKind]);
    let y = BY + 150;
    for (const [label, value] of [["SCORE", fmt(this.score)], ["LEVEL", String(this.level)], ["LINES", String(this.lines)], ["BEST", fmt(best(this.title))]]) {
      say(g, label, 13, true, M, y, 180, side, "near"); say(g, value, 26, true, WHITE, y + 18, 180, side, "near"); y += 70;
    }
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
  restart() { this.things = []; this.trail = []; this.ring = 1; this.radius = RINGS[1]; this.angle = -Math.PI / 2; this.streak = 0; this.speed = 1.25; this.spawnT = 0.4; this.elapsed = 0; this.popup = ""; this.popupT = 0; }
  key(k, d) {
    if (!d) return;
    if (k === "ArrowUp" || k === "ArrowRight" || k === "w") this.ring = Math.min(2, this.ring + 1);
    if (k === "ArrowDown" || k === "ArrowLeft" || k === "s") this.ring = Math.max(0, this.ring - 1);
  }
  at(r, a) { return [380 + r * Math.cos(a), 310 + r * Math.sin(a)]; }
  step(dt) {
    this.elapsed += dt; this.pulse += dt; this.popupT -= dt;
    this.speed = 1.25 + this.elapsed * 0.018;
    this.angle += this.speed * dt * (165 / this.radius) * 0.95;
    this.radius += (RINGS[this.ring] - this.radius) * Math.min(1, dt * 14);
    this.trail.push(this.at(this.radius, this.angle)); while (this.trail.length > 16) this.trail.shift();
    this.spawnT -= dt;
    if (this.spawnT <= 0) {
      const isStatic = rand() < Math.min(0.62, 0.35 + this.elapsed * 0.006);
      this.things.push({ ring: Math.floor(rand() * 3), angle: this.angle + 1.3 + rand() * 3.6, life: isStatic ? 7 : 5.5, isStatic, age: 0 });
      this.spawnT = Math.max(0.28, 0.95 - this.elapsed * 0.012) * (0.7 + rand() * 0.6);
    }
    const [mx, my] = this.at(this.radius, this.angle);
    for (let i = this.things.length - 1; i >= 0; i--) {
      const t = this.things[i]; t.age += dt;
      if (t.isStatic) t.angle -= 0.25 * this.speed * dt;
      const [px, py] = this.at(RINGS[t.ring], t.angle), dx = px - mx, dy = py - my, reach = t.isStatic ? 15 : 19;
      if (dx * dx + dy * dy < reach * reach && t.age > 0.3) {
        if (t.isStatic) { this.score += Math.floor(this.elapsed); this.endGame(); return; }
        this.streak++; const gain = 10 * Math.min(this.streak, 5); this.score += gain;
        this.popup = this.streak > 1 ? `+${gain}  ×${Math.min(this.streak, 5)}` : `+${gain}`; this.popupT = 0.8;
        this.things.splice(i, 1); continue;
      }
      if (t.age > t.life) { if (!t.isStatic) this.streak = 0; this.things.splice(i, 1); }
    }
  }
  render(g) {
    const A = accent(), Cx = 380, Cy = 310, W = 760;
    for (let i = 0; i < 3; i++) { const r = 24 + ((this.pulse * 40 + i * 30) % 90); g.strokeStyle = rgba(A, Math.max(0, 70 - r * 0.75)); g.lineWidth = 2; g.beginPath(); g.arc(Cx, Cy, r, 0, 7); g.stroke(); }
    glow(g, Cx, Cy, 10, A);
    for (const r of RINGS) { const on = r === RINGS[this.ring]; g.strokeStyle = `rgba(140,146,172,${(on ? 80 : 34) / 255})`; g.lineWidth = on ? 2 : 1.2; g.beginPath(); g.arc(Cx, Cy, r, 0, 7); g.stroke(); }
    for (const t of this.things) {
      const [px, py] = this.at(RINGS[t.ring], t.angle), fade = clamp(Math.min(t.age / 0.3, (t.life - t.age) / 0.6), 0, 1);
      if (t.isStatic) {
        g.strokeStyle = rgba(PINK, 230 * fade); g.lineWidth = 2.4;
        for (let k = 0; k < 6; k++) { const a = t.age * 4 + k * Math.PI / 3; g.beginPath(); g.moveTo(px + 5 * Math.cos(a), py + 5 * Math.sin(a)); g.lineTo(px + 13 * Math.cos(a + 0.4), py + 13 * Math.sin(a + 0.4)); g.stroke(); }
      } else glow(g, px, py, 6 + Math.sin(t.age * 8) * 1.2, MINT, 255 * fade);
    }
    this.trail.forEach(([x, y], i) => { const n = i + 1, s = 2 + n * 0.45; g.fillStyle = rgba(A, n * 9); g.beginPath(); g.arc(x, y, s, 0, 7); g.fill(); });
    const [mx, my] = this.at(this.radius, this.angle); glow(g, mx, my, 8, WHITE);
    say(g, fmt(this.score), 34, true, WHITE, 16, W - 32, 0, "far");
    say(g, this.streak > 1 ? `streak ×${Math.min(this.streak, 5)}` : "", 14, false, MINT, 60, W - 32, 0, "far");
    say(g, `Best ${fmt(best(this.title))}`, 14, false, muted(), 22, 300, 28, "near");
    if (this.popupT > 0) say(g, this.popup, 18, true, rgba(MINT, 255 * Math.min(1, this.popupT * 2)), Cy - 70 - (0.8 - this.popupT) * 30, W);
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
const blendAV = (f) => { const a = accent(); return a.map((v, i) => v + (VIOLET[i] - v) * f); };
class Coil extends Game {
  title = "Coil"; logical = { w: 28 * 28, h: 52 + 18 * 28 };
  constructor() { super(); this.pulse = 0; this.restart(); }
  get scoreLine() { return `Score ${fmt(this.score)}   ·   Length ${this.body.length}   ·   Best ${fmt(best(this.title))}`; }
  restart() {
    this.body = []; this.turns = []; this.dir = [1, 0]; this.eaten = 0; this.bonusOn = false; this.stepT = 0; this.bonus = [-1, -1]; this.food = [-1, -1];
    for (let i = 0; i < 4; i++) this.body.push([8 - i, 9]);
    this.food = this.freeCell();
  }
  freeCell() {
    const used = new Set([...this.body, this.food, this.bonus].map(([x, y]) => x + "," + y));
    for (let t = 0; t < 5000; t++) { const p = [Math.floor(rand() * 28), Math.floor(rand() * 18)]; if (!used.has(p.join(","))) return p; }
    return [-1, -1];
  }
  key(k, d) {
    if (!d) return;
    const next = { ArrowUp: [0, -1], w: [0, -1], ArrowDown: [0, 1], s: [0, 1], ArrowLeft: [-1, 0], a: [-1, 0], ArrowRight: [1, 0], d: [1, 0] }[k];
    if (!next || this.turns.length >= 3) return;
    const last = this.turns.length ? this.turns[this.turns.length - 1] : this.dir;
    if ((next[0] !== last[0] || next[1] !== last[1]) && (next[0] !== -last[0] || next[1] !== -last[1])) this.turns.push(next);
  }
  step(dt) {
    this.pulse += dt;
    if (this.bonusOn && (this.bonusLeft -= dt) <= 0) { this.bonusOn = false; this.bonus = [-1, -1]; }
    this.stepT += dt;
    const interval = Math.max(0.055, 0.125 - this.eaten * 0.0018);
    while (this.stepT >= interval && this.phase === "playing") { this.stepT -= interval; this.advance(); }
  }
  advance() {
    if (this.turns.length) this.dir = this.turns.shift();
    const [hx, hy] = this.body[0], next = [hx + this.dir[0], hy + this.dir[1]];
    const same = (a, b) => a[0] === b[0] && a[1] === b[1];
    const grow = same(next, this.food) || (this.bonusOn && same(next, this.bonus));
    const solid = this.body.slice(0, this.body.length - (grow ? 0 : 1));
    if (next[0] < 0 || next[1] < 0 || next[0] >= 28 || next[1] >= 18 || solid.some((p) => same(p, next))) { this.endGame(); return; }
    this.body.unshift(next);
    if (same(next, this.food)) {
      this.score += 10; this.eaten++; this.food = this.freeCell();
      if (this.eaten % 5 === 0) { this.bonusOn = true; this.bonusLeft = 6; this.bonus = this.freeCell(); }
    } else if (this.bonusOn && same(next, this.bonus)) { this.score += 50 + Math.floor(this.bonusLeft * 10); this.bonusOn = false; this.bonus = [-1, -1]; }
    else this.body.pop();
  }
  render(g) {
    const C = 28, T = 52, A = accent();
    g.fillStyle = "rgba(255,255,255,0.07)";
    for (let x = 0; x < 28; x++) for (let y = 0; y < 18; y++) { g.beginPath(); g.arc(x * C + C / 2, T + y * C + C / 2, 1.5, 0, 7); g.fill(); }
    g.strokeStyle = rgba(A, 50); g.lineWidth = 1.5; g.strokeRect(1, T, 28 * C - 2, 18 * C - 1);
    say(g, fmt(this.score), 28, true, WHITE, 8, 300, 16, "near");
    say(g, `Best ${fmt(best(this.title))}`, 14, false, muted(), 18, 28 * C - 16, 0, "far");
    if (this.food[0] >= 0) glow(g, this.food[0] * C + C / 2, T + this.food[1] * C + C / 2, 6 + Math.sin(this.pulse * 6) * 1.2, MINT);
    if (this.bonusOn && this.bonus[0] >= 0) {
      const cx = this.bonus[0] * C + C / 2, cy = T + this.bonus[1] * C + C / 2;
      glow(g, cx, cy, 8, AMBER);
      g.strokeStyle = rgba(AMBER, 200); g.lineWidth = 2; g.beginPath(); g.arc(cx, cy, 13, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * this.bonusLeft / 6); g.stroke();
    }
    const n = this.body.length;
    this.body.forEach(([x, y], i) => {
      const inset = i === 0 ? 1.5 : 3;
      fillRound(g, x * C + inset, T + y * C + inset, C - inset * 2, C - inset * 2, 7, rgba(blendAV(n <= 1 ? 0 : i / (n - 1))));
      if (i === 0) {
        const [dx, dy] = this.dir, cx = x * C + C / 2 + dx * 5, cy = T + y * C + C / 2 + dy * 5;
        g.fillStyle = "rgb(20,23,35)";
        g.beginPath(); g.arc(cx + dy * 5, cy + dx * 5, 2.5, 0, 7); g.fill();
        g.beginPath(); g.arc(cx - dy * 5, cy - dx * 5, 2.5, 0, 7); g.fill();
      }
    });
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
class Shatter extends Game {
  title = "Shatter"; logical = { w: 800, h: 600 };
  constructor() { super(); this.restart(); }
  get overTitle() { return "Out of balls"; }
  get scoreLine() { return `Score ${fmt(this.score)}   ·   Level ${this.level}   ·   Best ${fmt(best(this.title))}`; }
  get brickW() { return (800 - 40) / 10; }
  get speed() { return 400 + (this.level - 1) * 35; }
  restart() { this.lives = 3; this.level = 1; this.paddleX = 400; this.paddleW = 110; this.wideLeft = 0; this.left = this.right = false; this.drops = []; this.sparks = []; this.buildLevel(); this.resetBall(); }
  buildLevel() {
    const tough = Math.min(6, this.level - 1); let count = 0;
    this.bricks = Array.from({ length: 6 }, (_, r) => Array.from({ length: 10 }, () => { const v = this.level >= 3 && rand() < 0.12 ? 0 : r < tough ? 2 : 1; if (v) count++; return v; }));
    if (!count) this.bricks[5][5] = 1;
  }
  resetBall() { this.stuck = true; this.bx = this.paddleX; this.by = 556 - 8 - 1; }
  launch() { if (!this.stuck) return; this.stuck = false; const a = rand() * 0.6 - 0.3; this.vx = this.speed * Math.sin(a); this.vy = -this.speed * Math.cos(a); }
  key(k, d) {
    if (k === "ArrowLeft" || k === "a") this.left = d;
    else if (k === "ArrowRight" || k === "d") this.right = d;
    else if (d && (k === " " || k === "ArrowUp" || k === "w")) this.launch();
  }
  pointer(x, _y, down) { if (this.phase !== "playing") return; this.paddleX = clamp(x, this.paddleW / 2, 800 - this.paddleW / 2); if (down) this.launch(); }
  step(dt) {
    const W = 800, H = 600, PY = 556, PH = 14;
    this.paddleX = clamp(this.paddleX + ((this.right ? 1 : 0) - (this.left ? 1 : 0)) * 640 * dt, this.paddleW / 2, W - this.paddleW / 2);
    if (this.wideLeft > 0) { this.wideLeft -= dt; this.paddleW = this.wideLeft > 0 ? 170 : 110; this.paddleX = clamp(this.paddleX, this.paddleW / 2, W - this.paddleW / 2); }
    for (let i = this.sparks.length - 1; i >= 0; i--) { const s = this.sparks[i]; s.x += s.vx * dt; s.y += s.vy * dt; s.vy += 500 * dt; if ((s.life -= dt) <= 0) this.sparks.splice(i, 1); }
    for (let i = this.drops.length - 1; i >= 0; i--) {
      const d = this.drops[i]; d.y += 170 * dt;
      if (d.y + 10 >= PY && d.y - 10 <= PY + PH && Math.abs(d.x - this.paddleX) <= this.paddleW / 2 + 14) { if (d.wide) { this.wideLeft = 12; this.paddleW = 170; } else this.lives = Math.min(5, this.lives + 1); this.drops.splice(i, 1); }
      else if (d.y > H + 20) this.drops.splice(i, 1);
    }
    if (this.stuck) { this.bx = this.paddleX; this.by = PY - 9; return; }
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
    if (this.vy > 0 && this.by + R >= PY && this.by + R <= PY + PH + 10 && this.bx >= this.paddleX - this.paddleW / 2 - R && this.bx <= this.paddleX + this.paddleW / 2 + R) {
      const off = clamp((this.bx - this.paddleX) / (this.paddleW / 2), -1, 1), sp = Math.hypot(this.vx, this.vy), a = off * 1.05;
      this.vx = sp * Math.sin(a); this.vy = -sp * Math.cos(a); this.by = PY - R;
    }
    if (this.by > H + 20) { if (--this.lives <= 0) { this.endGame(); return; } this.resetBall(); }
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
    fillRound(g, this.paddleX - this.paddleW / 2, 556, this.paddleW, 14, 7, rgba(this.wideLeft > 0 ? MINT : accent()));
    glow(g, this.bx, this.by, 8, WHITE);
    say(g, fmt(this.score), 26, true, WHITE, 18, 300, 22, "near");
    say(g, `Level ${this.level}`, 14, false, muted(), 28, W);
    for (let i = 0; i < this.lives; i++) glow(g, W - 30 - i * 22, 36, 6, accent());
    if (this.stuck && this.phase === "playing") say(g, "Space or click to launch", 15, false, muted(), 486, W);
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
class Drift extends Game {
  title = "Drift"; logical = { w: 800, h: 600 };
  constructor() { super(); const r = seeded(7); this.stars = Array.from({ length: 90 }, () => [r() * 800, r() * 600]); this.flicker = 0; this.restart(); }
  get overTitle() { return "Ship lost"; }
  get scoreLine() { return `Score ${fmt(this.score)}   ·   Wave ${this.wave}   ·   Best ${fmt(best(this.title))}`; }
  restart() { this.lives = 3; this.wave = 0; this.rocks = []; this.shots = []; this.bits = []; this.tl = this.tr = this.thrust = this.fire = false; this.cooldown = 0; this.respawn(); this.nextWave(); }
  respawn() { this.sx = 400; this.sy = 300; this.svx = this.svy = 0; this.sa = -Math.PI / 2; this.inv = 2.5; }
  nextWave() {
    this.wave++;
    for (let i = 0; i < 2 + this.wave; i++) { let x, y; do { x = rand() * 800; y = rand() * 600; } while ((x - this.sx) ** 2 + (y - this.sy) ** 2 < 220 * 220); this.rocks.push(this.makeRock(3, x, y)); }
  }
  makeRock(size, x, y) {
    const speed = (30 + rand() * 50) * (1 + this.wave * 0.07) * (size === 1 ? 1.6 : size === 2 ? 1.25 : 1), a = rand() * Math.PI * 2;
    return { x, y, size, vx: speed * Math.cos(a), vy: speed * Math.sin(a), angle: 0, spin: (rand() - 0.5) * 1.6, shape: Array.from({ length: 11 }, () => 0.72 + rand() * 0.4) };
  }
  key(k, d) {
    if (k === "ArrowLeft" || k === "a") this.tl = d; else if (k === "ArrowRight" || k === "d") this.tr = d;
    else if (k === "ArrowUp" || k === "w") this.thrust = d; else if (k === " ") this.fire = d;
  }
  wrap(o, m) { const W = 800, H = 600; if (o.x < -m) o.x += W + m * 2; else if (o.x > W + m) o.x -= W + m * 2; if (o.y < -m) o.y += H + m * 2; else if (o.y > H + m) o.y -= H + m * 2; }
  burst(x, y, c, n) { for (let i = 0; i < n; i++) { const a = rand() * Math.PI * 2, v = 40 + rand() * 160; this.bits.push({ x, y, vx: v * Math.cos(a), vy: v * Math.sin(a), life: 0.5 + rand() * 0.5, c }); } }
  step(dt) {
    this.flicker += dt;
    this.sa += ((this.tr ? 1 : 0) - (this.tl ? 1 : 0)) * 4.2 * dt;
    if (this.thrust) { this.svx += Math.cos(this.sa) * 300 * dt; this.svy += Math.sin(this.sa) * 300 * dt; }
    const damp = Math.pow(0.55, dt); this.svx *= damp; this.svy *= damp;
    const sp = Math.hypot(this.svx, this.svy); if (sp > 420) { this.svx *= 420 / sp; this.svy *= 420 / sp; }
    const ship = { x: this.sx + this.svx * dt, y: this.sy + this.svy * dt }; this.wrap(ship, 12); this.sx = ship.x; this.sy = ship.y;
    this.inv -= dt; this.cooldown -= dt;
    if (this.fire && this.cooldown <= 0 && this.shots.length < 8) {
      this.shots.push({ x: this.sx + Math.cos(this.sa) * 16, y: this.sy + Math.sin(this.sa) * 16, vx: Math.cos(this.sa) * 560 + this.svx, vy: Math.sin(this.sa) * 560 + this.svy, life: 0.95 });
      this.cooldown = 0.17;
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
    if (this.inv <= 0 && this.rocks.some((r) => { const reach = rockRadius(r.size) * 0.85 + 11; return (r.x - this.sx) ** 2 + (r.y - this.sy) ** 2 < reach * reach; })) {
      this.burst(this.sx, this.sy, accent(), 26); this.burst(this.sx, this.sy, AMBER, 12);
      if (--this.lives <= 0) { this.endGame(); return; }
      this.respawn();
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
    if (this.phase !== "over" && (this.inv <= 0 || Math.floor(this.flicker * 10) % 2 === 0)) {
      const { sx, sy, sa } = this;
      if (this.thrust && this.phase === "playing") {
        const len = 14 + Math.sin(this.flicker * 40) * 4;
        poly(g, [[sx + Math.cos(sa + 2.7) * 8, sy + Math.sin(sa + 2.7) * 8], [sx - Math.cos(sa) * len, sy - Math.sin(sa) * len], [sx + Math.cos(sa - 2.7) * 8, sy + Math.sin(sa - 2.7) * 8]]);
        g.fillStyle = rgba(AMBER); g.fill();
      }
      poly(g, shipPoints(sx, sy, sa, 1)); g.fillStyle = "rgb(20,23,35)"; g.fill(); g.strokeStyle = rgba(A); g.lineWidth = 2.2; g.lineJoin = "round"; g.stroke();
    }
    say(g, fmt(this.score), 26, true, WHITE, 14, 300, 20, "near");
    say(g, `Wave ${this.wave}`, 14, false, muted(), 24, 800);
    g.strokeStyle = rgba(A); g.lineWidth = 1.6; for (let i = 0; i < this.lives; i++) { poly(g, shipPoints(800 - 30 - i * 26, 34, -Math.PI / 2, 0.7)); g.stroke(); }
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
class Nightline extends Game {
  title = "Nightline"; logical = { w: 900, h: 500 };
  constructor() {
    super();
    const r = seeded(11); let x = 0; this.skyline = [];
    while (x < 1800) { const w = 30 + r() * 70; this.skyline.push([x, w, 60 + r() * 140]); x += w + 4; }
    this.restart();
  }
  get overTitle() { return "Off the skyline"; }
  get scoreLine() { return `Score ${fmt(this.score)}   ·   ${fmt(this.distance / 50)} m   ·   Best ${fmt(best(this.title))}`; }
  restart() {
    this.roofs = [{ x: -60, width: 720, top: 360, vent: -1, coin: -1, seed: 1, taken: false }]; this.trail = [];
    this.speed = 330; this.distance = this.time = 0; this.bonus = 0;
    while (this.lastRoof.x + this.lastRoof.width < 1800) this.addRoof();
    this.py = 360 - 26; this.vy = 0; this.grounded = true; this.jumps = 0;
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
  key(k, d) {
    if (!d || !(k === " " || k === "ArrowUp" || k === "w")) return;
    if (this.grounded) { this.vy = -780; this.grounded = false; this.jumps = 1; } else if (this.jumps < 2) { this.vy = -680; this.jumps = 2; }
  }
  step(dt) {
    const PX = 170, BOX = 26;
    this.time += dt; this.speed = Math.min(760, this.speed + 9 * dt);
    const dx = this.speed * dt; this.distance += dx;
    for (const r of this.roofs) r.x -= dx;
    this.roofs = this.roofs.filter((r) => r.x + r.width >= -120);
    while (this.lastRoof.x + this.lastRoof.width < 900 + 400) this.addRoof();
    const before = this.py + BOX; this.vy += 2300 * dt; this.py += this.vy * dt; let bottom = this.py + BOX;
    this.grounded = false;
    for (const r of this.roofs) {
      if (PX + BOX <= r.x || PX >= r.x + r.width) continue;
      if (this.vy >= 0 && before <= r.top + 1 && bottom >= r.top) { this.py = r.top - BOX; this.vy = 0; this.grounded = true; this.jumps = 0; bottom = r.top; }
      else if (bottom > r.top + 6) { this.endGame(); return; }
      if (r.vent >= 0 && PX + BOX > r.x + r.vent + 3 && PX < r.x + r.vent + 19 && bottom > r.top - 30) { this.endGame(); return; }
    }
    for (const r of this.roofs) if (r.coin >= 0 && !r.taken && Math.abs(r.x + r.coin - (PX + BOX / 2)) < 22 && Math.abs(r.top - 80 - (this.py + BOX / 2)) < 26) { r.taken = true; this.bonus += 25; }
    if (this.py > 540) { this.endGame(); return; }
    this.score = Math.floor(this.distance / 50) + this.bonus;
    this.trail.push([PX + BOX / 2, this.py + BOX / 2]); while (this.trail.length > 10) this.trail.shift();
  }
  render(g) {
    const W = 900, H = 500, PX = 170, BOX = 26, A = accent();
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
    this.trail.forEach(([x, y], i) => { const n = i + 1; g.fillStyle = rgba(A, n * 12); g.beginPath(); g.arc(x - n * 1.2 - 1, y, 3, 0, 7); g.fill(); });
    fillRound(g, PX, this.py, BOX, BOX, 7, rgba(A));
    g.fillStyle = "rgb(20,23,35)"; g.fillRect(PX + 14, this.py + 7, 8, 5);
    say(g, fmt(this.score), 26, true, WHITE, 14, 300, 20, "near");
    say(g, `Best ${fmt(best(this.title))}`, 14, false, [170, 176, 200], 24, W - 24, 0, "far");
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

export const GAMES = [
  { title: "Rally", tagline: "A fast paddle duel against the computer. The ball speeds up with every hit. First to 7 wins.", help: "↑ ↓  move   ·   P  pause   ·   Esc  back", touch: [["▲", "ArrowUp"], ["▼", "ArrowDown"]], create: () => new Rally(), preview: Rally.preview },
  { title: "Stackfall", tagline: "Rotate and drop falling blocks to clear full rows. It gets faster every level.", help: "← →  move   ·   ↑  rotate   ·   ↓  faster   ·   Space  drop   ·   P  pause   ·   Esc  back", touch: [["◀", "ArrowLeft"], ["⟳", "ArrowUp"], ["▼", "ArrowDown"], ["▶", "ArrowRight"], ["Drop", " "]], create: () => new Stackfall(), preview: Stackfall.preview },
  { title: "Signal Orbit", tagline: "Orbit the broadcast tower, hop between rings, catch signals and dodge the static.", help: "↑ ↓  change ring   ·   P  pause   ·   Esc  back", touch: [["▼ In", "ArrowDown"], ["▲ Out", "ArrowUp"]], create: () => new SignalOrbit(), preview: SignalOrbit.preview },
  { title: "Coil", tagline: "Steer a growing line of light to eat signals. Golden bonuses are worth more the faster you reach them.", help: "Arrows  steer   ·   P  pause   ·   Esc  back", touch: [["◀", "ArrowLeft"], ["▲", "ArrowUp"], ["▼", "ArrowDown"], ["▶", "ArrowRight"]], swipe: true, create: () => new Coil(), preview: Coil.preview },
  { title: "Shatter", tagline: "Break every brick with the ball. Tough bricks take two hits; catch falling power-ups.", help: "← →  or mouse  move   ·   Space  launch   ·   P  pause   ·   Esc  back", touch: [["◀", "ArrowLeft"], ["Launch", " "], ["▶", "ArrowRight"]], create: () => new Shatter(), preview: Shatter.preview },
  { title: "Drift", tagline: "Fly through a field of rocks and blast them apart. Big rocks split into faster small ones.", help: "← →  turn   ·   ↑  thrust   ·   Space  fire   ·   P  pause   ·   Esc  back", touch: [["⟲", "ArrowLeft"], ["⟳", "ArrowRight"], ["Thrust", "ArrowUp"], ["Fire", " "]], create: () => new Drift(), preview: Drift.preview },
  { title: "Nightline", tagline: "Run the rooftops of a city at night. Jump the gaps, double-jump in the air, dodge vents, grab signals.", help: "Space or ↑  jump (twice to double-jump)   ·   P  pause   ·   Esc  back", touch: [["Jump", " "]], tap: " ", create: () => new Nightline(), preview: Nightline.preview },
  // Still Life, Headcount, Rebound and Showdown are pages of their own (3D), shown in a frame instead of on the shared canvas.
  { title: "Still Life", tagline: "Time moves only when you move. Freeze, read the bullets in the air, then clear each room. Throw an empty gun to stun.", help: "WASD or arrows  move   ·   Mouse  aim   ·   Click  shoot   ·   Right-click or Q  throw   ·   E  swap gun   ·   V  view: overhead, first or third person (the mouse looks around)   ·   P  pause   ·   Esc  back", page: "games/still-life/index.html", preview: StillLife.preview },
  { title: "Headcount", tagline: "Lead a squad down a neon city road at night. Run through the better gates, shoot crates for bigger guns, grab power-ups, dodge saws and turrets, then take down the Warden.", help: "← →  or mouse  steer (drag on a touch screen)   ·   P  pause   ·   Esc  back", page: "games/headcount/index.html", preview: Headcount.preview },
  { title: "Rebound", tagline: "Neon dodgeball against the Vanguard. Hit them to knock them out, catch their throws to bring a teammate back, block with a ball and charge up a power shot. Win two rounds to take each match.", help: "WASD or arrows  move   ·   Mouse  aim   ·   Click  throw (hold to power up)   ·   Space or right-click  catch or block   ·   Shift  dodge   ·   P  pause   ·   Esc  back", page: "games/rebound/index.html", preview: Rebound.preview },
  { title: "Showdown", tagline: "A one-on-one fighting game in a temple courtyard at night. Pick from six fighters, chain punches and kicks, throw specials, then climb the ladder to Goliath. Win the fight and finish it in style.", help: "A D or ← →  walk   ·   W or ↑  jump   ·   S or ↓  crouch   ·   J  punch   ·   K  kick   ·   L  special (→ L dash attack)   ·   Space  block (time it to parry)   ·   U  Overdrive   ·   P  pause   ·   Esc  back", page: "games/showdown/index.html", preview: Showdown.preview },
];

/** Runs one game on a canvas: ~60 fps, scaled to fit, paused when hidden or unfocused. */
export class GameRunner {
  constructor(canvas) {
    this.canvas = canvas; this.game = null; this.last = 0;
    const keys = new Set([" ", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"]);
    canvas.addEventListener("keydown", (e) => { if (!this.game || e.key === "Escape") return; if (keys.has(e.key)) e.preventDefault(); if (!e.repeat) this.game.keyDown(e.key); });
    canvas.addEventListener("keyup", (e) => this.game?.keyUp(e.key));
    canvas.addEventListener("blur", (e) => { if (!e.relatedTarget?.closest?.(".touch-controls")) this.game?.pause(); });
    const point = (e, down) => { if (!this.game) return; const p = this.toLogical(e); this.game.pointer(p.x, p.y, down, e.button); };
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
    const start = make("Start / Pause", () => { const g = this.game; if (!g) return; g.keyDown(g.phase === "ready" || g.phase === "over" ? "Enter" : "p"); }, null, true);
    bar.replaceChildren(start, ...(info.touch ?? []).map(([label, key]) => make(label, () => this.game?.keyDown(key), () => this.game?.keyUp(key), label.length > 2)));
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
