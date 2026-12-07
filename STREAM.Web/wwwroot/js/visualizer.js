// Music visuals for radio, drawn on a canvas from the live sound (Web Audio). Optional: Visuals in the player
// controls steps through the styles. Radio plays through its own <audio> element while visuals are on (see
// Player): routing an element through Web Audio is permanent, and a cross-origin stream without CORS would
// come out silent, so the main <video> element is never touched. When a station refuses analysis, the visuals
// keep moving on their own and say so. The desktop app shows visuals/index.html in WebView2 and feeds it the
// sound it hears (see feed).

export const STYLES = ["off", "psychedelic", "spectrum", "oscilloscope", "rings"];
export const STYLE_NAMES = { off: "Off", psychedelic: "Psychedelic", spectrum: "Spectrum", oscilloscope: "Oscilloscope", rings: "Rings" };

export class Visualizer {
  constructor(canvas, audio) {
    this.canvas = canvas; this.ctx = canvas.getContext("2d"); this.audio = audio;
    this.style = "off"; this.running = false; this.live = false; this.t = 0; this.last = 0;
    this.trail = document.createElement("canvas"); this.tctx = this.trail.getContext("2d");
    this.peaks = new Float32Array(96); this.level = 0; this.bass = 0;
    this.frame = (now) => this.draw(now);
  }

  /** Builds the Web Audio graph once, on a user gesture (browsers start audio contexts only then). */
  ensureAudio() {
    if (this.ac) { if (this.ac.state === "suspended") this.ac.resume().catch(() => {}); return; }
    const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return;
    try {
      this.ac = new AC();
      this.analyser = this.ac.createAnalyser(); this.analyser.fftSize = 2048; this.analyser.smoothingTimeConstant = 0.78;
      this.ac.createMediaElementSource(this.audio).connect(this.analyser);
      this.analyser.connect(this.ac.destination);
      this.freq = new Uint8Array(this.analyser.frequencyBinCount); this.wave = new Float32Array(this.analyser.fftSize);
    } catch { this.ac = null; }
  }

  /** live: the sound is coming through the analysed element (false: draw on our own, unsynced). */
  start(style, live) {
    this.style = style; this.live = live && !!this.analyser;
    if (style === "off") { this.stop(); return; }
    this.canvas.hidden = false;
    if (!this.running) { this.running = true; this.last = performance.now(); requestAnimationFrame(this.frame); }
  }
  stop() { this.running = false; this.canvas.hidden = true; }

  /** The desktop app measures the sound itself and hands each frame over: 1,024 frequency levels (0-255, as
   *  Web Audio gives them) and the latest waveform samples (-1 to 1). */
  feed(freq, wave) {
    if (this.freq?.length !== freq.length) this.freq = new Uint8Array(freq.length);
    if (this.wave?.length !== wave.length) this.wave = new Float32Array(wave.length);
    this.freq.set(freq); this.wave.set(wave); this.fed = true;
  }

  // Reads the sound for this frame, or makes up a gentle one when there is none to read.
  sample(dt) {
    const f = this.freq, w = this.wave;
    if (this.fed) { /* filled by feed() */ }
    else if (this.live && f) {
      this.analyser.getByteFrequencyData(f); this.analyser.getFloatTimeDomainData(w);
    } else {
      const n = f?.length || 1024; if (!f) { this.freq = new Uint8Array(n); this.wave = new Float32Array(n * 2); }
      const t = this.t;
      for (let i = 0; i < this.freq.length; i++) this.freq[i] = Math.max(0, 150 - i * 0.25 + Math.sin(t * 2 + i * 0.07) * 40 + Math.sin(t * 5.3) * 30 * (i < 40));
      for (let i = 0; i < this.wave.length; i++) this.wave[i] = Math.sin(i * 0.02 + t * 6) * 0.25 * Math.sin(t * 1.3);
    }
    let bass = 0, all = 0; const fr = this.freq;
    for (let i = 2; i < 14; i++) bass += fr[i]; bass /= 12 * 255;
    for (let i = 0; i < 400; i++) all += fr[i]; all /= 400 * 255;
    this.bass += (bass - this.bass) * Math.min(1, dt * 18); this.level += (all - this.level) * Math.min(1, dt * 10);
  }

  draw(now) {
    if (!this.running) return;
    requestAnimationFrame(this.frame);
    const dt = Math.min(0.05, (now - this.last) / 1000); this.last = now; this.t += dt;
    const c = this.canvas, dpr = Math.min(window.devicePixelRatio || 1, 2), w = Math.round(c.clientWidth * dpr), h = Math.round(c.clientHeight * dpr);
    if (!w || !h) return;
    if (c.width !== w || c.height !== h) { c.width = w; c.height = h; this.trail.width = w; this.trail.height = h; }
    this.sample(dt);
    const accent = getComputedStyle(document.documentElement).getPropertyValue("--accent").trim() || "#00f2fe";
    this[this.style]?.(this.ctx, w, h, dpr, accent);
  }

  // Bands on a log scale, so the bass doesn't take up the whole picture.
  band(i, n) {
    const f = this.freq, lo = Math.floor(2 * Math.pow(f.length / 3 / 2, i / n)), hi = Math.max(lo + 1, Math.floor(2 * Math.pow(f.length / 3 / 2, (i + 1) / n)));
    let s = 0; for (let k = lo; k < hi; k++) s += f[k]; return s / (hi - lo) / 255;
  }

  // Swirling feedback: last frame drawn back slightly zoomed and turned, so shapes stream outward in trails,
  // and a six-fold flower of the spectrum blooms in the middle with the beat. Colours drift round the wheel.
  psychedelic(g, w, h, dpr) {
    const t = this.tctx, cx = w / 2, cy = h / 2, beat = this.bass;
    t.globalCompositeOperation = "copy"; t.drawImage(this.canvas, 0, 0);
    g.globalCompositeOperation = "source-over"; g.fillStyle = "#04040e"; g.fillRect(0, 0, w, h);
    g.save(); g.translate(cx, cy); g.rotate(0.006 + beat * 0.03); const z = 1.018 + beat * 0.05; g.scale(z, z); g.translate(-cx, -cy);
    g.globalAlpha = 0.86; g.drawImage(this.trail, 0, 0); g.restore(); g.globalAlpha = 1; // each frame keeps 86% of the last
    const hue = (this.t * 40) % 360, R = Math.min(w, h) * (0.12 + beat * 0.16), N = 90;
    g.globalCompositeOperation = "lighter";
    for (let layer = 0; layer < 3; layer++) {
      g.beginPath();
      for (let i = 0; i <= N * 6; i++) {
        const a = (i / (N * 6)) * Math.PI * 2, k = i % (N * 2), m = k < N ? k : N * 2 - k, v = this.band(m, N);
        const r = R * (0.55 + layer * 0.35) + v * Math.min(w, h) * (0.16 + layer * 0.05);
        const aa = a + this.t * (layer % 2 ? -0.4 : 0.3);
        const x = cx + Math.cos(aa) * r, y = cy + Math.sin(aa) * r;
        if (i) g.lineTo(x, y); else g.moveTo(x, y);
      }
      g.closePath(); g.lineWidth = (2 + beat * 6) * dpr;
      g.strokeStyle = `hsla(${(hue + layer * 70) % 360},100%,${45 + beat * 15}%,0.7)`; g.stroke();
    }
    // Sparks thrown out on strong beats.
    if (beat > 0.55) for (let i = 0; i < 14; i++) {
      const a = Math.random() * Math.PI * 2, r = R * (1 + Math.random());
      g.fillStyle = `hsla(${(hue + 180 + Math.random() * 60) % 360},100%,70%,0.9)`;
      g.beginPath(); g.arc(cx + Math.cos(a) * r, cy + Math.sin(a) * r, (1.5 + Math.random() * 3) * dpr, 0, 7); g.fill();
    }
    g.globalCompositeOperation = "source-over";
  }

  // Mirrored bars rising from a horizon line, with falling peak caps and a reflection.
  spectrum(g, w, h, dpr, accent) {
    g.fillStyle = "#06070f"; g.fillRect(0, 0, w, h);
    const n = 64, gap = 3 * dpr, bw = (w * 0.9 - gap * (n - 1)) / n, x0 = w * 0.05, base = h * 0.68;
    const grad = g.createLinearGradient(0, base - h * 0.55, 0, base);
    grad.addColorStop(0, "#ff4d8d"); grad.addColorStop(0.55, accent); grad.addColorStop(1, accent);
    for (let i = 0; i < n; i++) {
      const v = Math.pow(this.band(i, n), 1.4), bh = v * h * 0.55, x = x0 + i * (bw + gap);
      this.peaks[i] = Math.max(this.peaks[i] - h * 0.006, bh);
      g.fillStyle = grad; g.fillRect(x, base - bh, bw, bh);
      g.globalAlpha = 0.18; g.fillRect(x, base + 2 * dpr, bw, bh * 0.45); g.globalAlpha = 1;
      g.fillStyle = "#fff"; g.fillRect(x, base - this.peaks[i] - 4 * dpr, bw, 2 * dpr);
    }
  }

  // Glowing traces of the waveform itself, leaving afterimages.
  oscilloscope(g, w, h, dpr, accent) {
    g.fillStyle = "rgba(4,6,12,0.22)"; g.fillRect(0, 0, w, h);
    // Quiet or heavily compressed stations would draw a flat line: scale the trace to fill the screen.
    const wv = this.wave, n = wv.length; let peak = 0.05; for (let i = 0; i < n; i++) peak = Math.max(peak, Math.abs(wv[i]));
    this.gain = Math.max(peak, (this.gain || peak) * 0.97); const amp = h * 0.36 * (1 / this.gain) / (1 + this.bass);
    g.lineJoin = "round"; g.shadowBlur = 18 * dpr;
    for (const [col, off, lw] of [[accent, 0, 3], ["#ff4d8d", 6, 1.5]]) {
      g.beginPath(); g.shadowColor = col; g.strokeStyle = col; g.lineWidth = lw * dpr;
      for (let i = 0; i < n; i += 2) { const x = (i / n) * w, y = h / 2 + wv[(i + off) % n] * amp * (1 + this.bass); if (i) g.lineTo(x, y); else g.moveTo(x, y); }
      g.stroke();
    }
    g.shadowBlur = 0;
  }

  // Rings pulse out from the middle, one for each part of the sound; louder bands glow brighter and wider.
  rings(g, w, h, dpr, accent) {
    g.fillStyle = "rgba(5,6,14,0.3)"; g.fillRect(0, 0, w, h);
    const cx = w / 2, cy = h / 2, n = 18, maxR = Math.hypot(w, h) / 2;
    g.globalCompositeOperation = "lighter";
    for (let i = 0; i < n; i++) {
      const v = this.band(i * 3, n * 3), r = ((i + 1) / n) * maxR * 0.8 * (0.9 + this.bass * 0.25) + ((this.t * 40) % (maxR / n));
      g.beginPath(); g.arc(cx, cy, r, 0, Math.PI * 2);
      g.strokeStyle = i % 3 === 1 ? `rgba(255,77,141,${0.15 + v * 0.8})` : hexA(accent, 0.15 + v * 0.8);
      g.lineWidth = (1 + v * 10) * dpr; g.stroke();
    }
    g.globalCompositeOperation = "source-over";
  }
}

function hexA(hex, a) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex); if (!m) return `rgba(0,242,254,${a})`;
  const v = parseInt(m[1], 16); return `rgba(${v >> 16},${(v >> 8) & 255},${v & 255},${a})`;
}
