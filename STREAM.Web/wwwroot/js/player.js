// Playback in the browser. The desktop app handed any address to VLC; here the format decides the player:
// HLS (.m3u8) → hls.js, MPEG-TS / FLV → mpegts.js, files and radio → the <video> element itself.
// Addresses that don't say what they are get probed by the server. When one way fails, the next is tried.
import { proxyUrl } from "./net.js";

const NATIVE_EXT = /\.(mp4|m4v|mkv|webm|mov|mp3|aac|m4a|ogg|oga|opus|wav|flac)$/i;
const CONNECT_TIMEOUT = 25000;
// A live channel or station that drops is connected again: at once, then with growing waits (seconds), and in the end
// not any more. The desktop app does the same (LiveWatch.cs).
const WAITS = [0, 2, 4, 8, 15], MOST_TRIES = 12, FROZEN = 12000, REOPEN = 20000;
/** Live channels and stations; not a recording that a playlist lists among its channels. */
export const isLiveItem = (item) => item.kind === "Radio" || item.kind === "Live TV" && !/\.(mp4|m4v|mkv|avi|mov|webm|wmv)$/i.test(String(item.url).split(/[?#]/)[0]);

// Every track gets a name, and repeated names are numbered so each can be told apart (and remembered).
function named(tracks) {
  const used = new Set();
  return tracks.map((t, i) => {
    const name = t.name || `Track ${i + 1}`; let unique = name;
    for (let n = 2; used.has(unique); n++) unique = `${name} (${n})`;
    used.add(unique);
    return { ...t, name: unique };
  });
}

export class Player {
  // audio: a second element just for radio with visuals on (see visualizer.js); this.video is whichever
  // element the current attempt plays in.
  constructor(video, { onChange, audio = null }) {
    this.video = video; this.main = video; this.audio = audio; this.onChange = onChange; this.server = false; this.visuals = false;
    this.generation = 0; this.engine = null; this.state = "idle"; this.message = "";
    this.held = false; // the viewer paused: nothing below may start it again until they resume
    this.oldTextTracks = new WeakSet();
    for (const el of [video, audio].filter(Boolean)) this.listen(el);
  }
  listen(video) {
    for (const event of ["playing", "pause", "waiting", "timeupdate", "durationchange", "ended", "loadedmetadata"])
      video.addEventListener(event, () => { if (video !== this.video) return; if (event === "playing") this.connected(); if (event === "ended" && this.canReconnect) { this.drop(); return; } this.onChange?.(event); });
    video.addEventListener("error", () => {
      // Only errors for the address the current native attempt set; a replaced source can still report late.
      if (video === this.video && this.engine?.src && video.error && video.getAttribute("src") === this.engine.src) this.fail(this.generation, "media error");
    });
  }

  // Live HLS reports its sliding window as a duration, so hls.js's playlist type decides there.
  get live() { return !!this.engine?.live || !Number.isFinite(this.video.duration) || this.video.duration <= 0; }
  get seekable() { return !this.live && this.video.seekable.length > 0; }
  get timeMs() { return Math.max(0, this.video.currentTime * 1000); }
  get durationMs() { return this.live ? 0 : this.video.duration * 1000; }
  get playing() { return !this.video.paused && !this.video.ended; }
  get ended() { return this.video.ended; }

  /** Starts a stream. startAtMs seeks there once the stream is ready and seekable (resume). */
  async play(url, { radio = false, startAtMs = 0, live = false } = {}) {
    this.stop();
    const generation = ++this.generation;
    this.held = false;
    this.keep = live; this.wasUp = false; this.tries = 0;
    this.url = url; this.pendingSeek = startAtMs > 0 ? startAtMs : null; this.seekDeadline = Date.now() + 40000;
    this.setState("connecting", "");
    let plan = await this.plan(url, radio);
    if (generation !== this.generation) return;
    this.plan_ = plan; this.step = -1;
    this.next(generation);
  }

  async plan(url, radio) {
    const s = this.server; let path = "";
    try { path = new URL(url).pathname; } catch { /* keep "" */ }
    if (/\.m3u8$/i.test(path)) return ["hls", "native"];
    if (/\.ts$/i.test(path)) return ["mpegts", "hls"];
    if (/\.flv$/i.test(path)) return ["flv"];
    // Radio with visuals: through the analysed audio element, by way of the proxy first (same origin, so it can
    // be analysed), then directly (works if the station allows CORS), then plainly without visuals.
    if (radio && this.visuals && this.audio) return s ? ["viz-proxy", "viz", "native", "hls"] : ["viz", "native", "hls"];
    if (NATIVE_EXT.test(path) || radio) return s ? ["native", "native-proxy", "hls"] : ["native", "hls"];
    if (s) {
      try {
        const probe = await (await fetch("api/probe?url=" + encodeURIComponent(url))).json();
        if (probe.kind === "hls") return ["hls", "native"];
        if (probe.kind === "mpegts") return ["mpegts", "native-proxy"];
        if (probe.kind === "flv") return ["flv"];
        if (probe.kind === "native") return ["native", "native-proxy"];
      } catch { /* fall through */ }
    }
    return ["hls", "native", "mpegts"];
  }

  next(generation) {
    if (generation !== this.generation) return;
    this.teardown();
    this.step++;
    const kind = this.plan_?.[this.step];
    if (!kind) { this.setState("error", "This stream could not be played. It may be offline, geo-blocked, or in a format the browser can't decode."); return; }
    this.engine = { kind };
    this.video = kind.startsWith("viz") ? this.audio : this.main;
    clearTimeout(this.connectTimer);
    // Too slow to start: try the next way, if there is one.
    if (this.step < this.plan_.length - 1) this.connectTimer = setTimeout(() => { if (this.state === "connecting") this.fail(generation, "timeout"); }, CONNECT_TIMEOUT);
    try {
      if (kind === "hls") this.startHls(generation);
      else if (kind === "mpegts" || kind === "flv") this.startMpegts(generation, kind);
      else this.startNative(generation, kind === "native-proxy" || kind === "viz-proxy" ? proxyUrl(this.url) : this.url);
    } catch { this.fail(generation, "start"); }
  }

  fail(generation, _reason) {
    if (generation !== this.generation || this.state === "error") return;
    if (this.canReconnect) this.drop(); else this.next(generation);
  }

  // ---- Live: connecting again. Only for something that has played; the way that worked is used again.
  get canReconnect() { return !!this.keep && !!this.wasUp; }
  drop() {
    const generation = ++this.generation; clearTimeout(this.retryTimer);
    this.teardown();
    if (this.held) { this.reconnecting = false; this.restart = true; this.setState("paused", ""); return; } // Play connects it again
    if (++this.tries > MOST_TRIES) { this.reconnecting = false; this.setState("error", "The channel dropped and didn't come back. Press Play to try again."); return; }
    this.reconnecting = true; this.setState("connecting", "");
    this.retryTimer = setTimeout(() => this.reopen(generation), (WAITS[this.tries - 1] ?? 30) * 1000);
  }
  reopen(generation) {
    if (generation !== this.generation) return;
    this.step--; this.next(generation);
    this.retryTimer = setTimeout(() => { if (generation === this.generation && this.reconnecting) this.drop(); }, REOPEN);
  }
  /** On a timer: something live whose position stands still has dropped, even if nothing said so. */
  watch() {
    const now = Date.now(), at = this.video.currentTime, gap = now - (this.watchedAt ?? 0); this.watchedAt = now;
    if (!this.canReconnect || this.state !== "playing" || this.held || this.video.paused || at !== this.lastAt || gap > 5000) { this.lastAt = at; this.movedAt = now; if (this.tries && this.state === "playing" && now - this.upAt > 30000) this.tries = 0; return; }
    if (now - this.movedAt > FROZEN) this.drop();
  }

  startNative(generation, src) {
    this.engine.src = src;
    this.video.src = src;
    this.kick(generation);
  }

  startHls(generation) {
    const Hls = window.Hls;
    const src = this.server ? proxyUrl(this.url, true) : this.url;
    if (!Hls?.isSupported()) {
      if (this.video.canPlayType("application/vnd.apple.mpegurl")) return this.startNative(generation, src); // Safari plays HLS itself
      return this.fail(generation, "no hls");
    }
    const hls = new Hls({ enableWorker: true, lowLatencyMode: false, backBufferLength: 60, manifestLoadingMaxRetry: 2, levelLoadingMaxRetry: 3, fragLoadingMaxRetry: 4 });
    this.engine.hls = hls;
    let recovered = false;
    hls.on(Hls.Events.ERROR, (_, data) => {
      if (!data.fatal || generation !== this.generation) return;
      if (data.type === Hls.ErrorTypes.MEDIA_ERROR && !recovered) { recovered = true; hls.recoverMediaError(); return; }
      this.fail(generation, data.details);
    });
    hls.on(Hls.Events.LEVEL_LOADED, (_, data) => { if (this.engine?.hls === hls) this.engine.live = !!data.details?.live; });
    hls.on(Hls.Events.AUDIO_TRACKS_UPDATED, () => this.onChange?.("tracks"));
    hls.on(Hls.Events.SUBTITLE_TRACKS_UPDATED, () => this.onChange?.("tracks"));
    hls.on(Hls.Events.MANIFEST_PARSED, () => this.kick(generation));
    hls.loadSource(src);
    hls.attachMedia(this.video);
  }

  startMpegts(generation, type) {
    const mpegts = window.mpegts;
    if (!mpegts?.isSupported()) return this.fail(generation, "no mpegts");
    const player = mpegts.createPlayer({ type, isLive: true, url: this.server ? new URL(proxyUrl(this.url), location.href).href : this.url },
      { enableWorker: true, lazyLoad: false, liveBufferLatencyChasing: true, liveBufferLatencyMaxLatency: 6, liveBufferLatencyMinRemain: 1 });
    this.engine.mpegts = player;
    player.on(mpegts.Events.ERROR, () => this.fail(generation, "mpegts"));
    player.attachMediaElement(this.video);
    player.load();
    this.kick(generation);
  }

  kick(generation) {
    if (this.held) return;
    const attempt = this.video.play();
    attempt?.catch((error) => {
      if (generation !== this.generation) return;
      if (error.name === "NotAllowedError") this.setState("paused", "Press Play to start.");
      // AbortError happens when a load replaces this one; other failures surface through the error events.
    });
  }

  connected() {
    clearTimeout(this.connectTimer);
    if (this.held) { this.video.pause(); return; }
    if (!this.wasUp || this.reconnecting) { this.wasUp = true; this.upAt = this.movedAt = Date.now(); this.reconnecting = false; clearTimeout(this.retryTimer); }
    if (this.state !== "playing") this.setState("playing", "");
  }

  /** Called on a timer: applies a pending resume position once the stream can seek. */
  tick() {
    this.watch();
    if (this.pendingSeek == null) return null;
    if (this.playing && this.seekable && this.durationMs > this.pendingSeek) { this.video.currentTime = this.pendingSeek / 1000; this.pendingSeek = null; }
    else if (Date.now() > this.seekDeadline && !this.held) { this.pendingSeek = null; return "This stream could not seek to its saved position"; }
    return null;
  }

  togglePause() {
    if (this.state === "error" || this.state === "idle") return false;
    if (this.restart) { this.restart = this.held = false; this.tries = 0; this.drop(); return true; }
    if (this.reconnecting) { this.held = true; this.drop(); return true; }
    // While connecting, the element can say it is paused although it is about to play: that press is a pause.
    if (this.held || this.video.ended || this.video.paused && this.state !== "connecting") { this.held = false; this.kick(this.generation); }
    else {
      this.held = true; this.video.pause();
      if (this.state === "connecting") { clearTimeout(this.connectTimer); this.setState("paused", ""); }
    }
    return true;
  }

  // ---- Audio tracks and subtitles: [{ id, name, on }]. HLS streams list theirs through hls.js; for files it is up to
  // the browser (Safari lists them, Chrome and Edge play the first audio track and don't show built-in subtitles).
  get audioTracks() {
    const hls = this.engine?.hls;
    if (hls) return named(hls.audioTracks.map((t, i) => ({ id: i, name: t.name || t.lang, on: i === hls.audioTrack })));
    return named([...(this.video.audioTracks ?? [])].map((t, i) => ({ id: i, name: t.label || t.language, on: t.enabled })));
  }
  get subtitleTracks() {
    const hls = this.engine?.hls;
    if (hls) return named(hls.subtitleTracks.map((t, i) => ({ id: i, name: t.name || t.lang, on: i === hls.subtitleTrack })));
    return named(this.textTracks().map((t, i) => ({ id: i, name: t.label || t.language, on: t.mode === "showing" })));
  }
  textTracks() { return [...(this.video.textTracks ?? [])].filter((t) => (t.kind === "subtitles" || t.kind === "captions") && !this.oldTextTracks.has(t)); }
  setAudioTrack(id) {
    const hls = this.engine?.hls;
    if (hls) hls.audioTrack = id; else [...(this.video.audioTracks ?? [])].forEach((t, i) => { t.enabled = i === id; });
  }
  /** id -1 turns subtitles off. */
  setSubtitleTrack(id) {
    const hls = this.engine?.hls;
    if (hls) { hls.subtitleDisplay = id >= 0; hls.subtitleTrack = id; }
    else this.textTracks().forEach((t, i) => { t.mode = i === id ? "showing" : "disabled"; });
  }
  skip(seconds) { if (this.seekable) this.video.currentTime = Math.max(0, Math.min(this.video.duration - 1, this.video.currentTime + seconds)); }
  seekFraction(f) { if (this.seekable) this.video.currentTime = f * this.video.duration; }

  /** True while the sound plays through the element the visualizer listens to. */
  get analysed() { return !!this.audio && this.video === this.audio && !!this.engine; }
  setVolume(v) { for (const el of [this.main, this.audio]) if (el) el.volume = v; }

  setState(state, message) { this.state = state; this.message = message; this.onChange?.("state"); }

  teardown() {
    clearTimeout(this.connectTimer);
    const e = this.engine; this.engine = null;
    if (e?.hls) for (const t of this.video.textTracks ?? []) this.oldTextTracks.add(t); // hls.js's own can't be removed from the element
    try { e?.hls?.destroy(); } catch { /* ignore */ }
    try { if (e?.mpegts) { e.mpegts.pause(); e.mpegts.unload(); e.mpegts.detachMediaElement(); e.mpegts.destroy(); } } catch { /* ignore */ }
    this.video.pause();
    this.video.removeAttribute("src");
    this.video.load();
  }
  stop() { this.generation++; clearTimeout(this.retryTimer); this.keep = this.wasUp = this.reconnecting = this.restart = false; this.teardown(); this.pendingSeek = null; this.state = "idle"; this.message = ""; }
}
