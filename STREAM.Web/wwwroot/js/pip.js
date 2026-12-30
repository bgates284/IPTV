// Picture in picture: a small floating panel for something that keeps playing while the app does something else.
// It holds the <video> element itself, moved out of the player page, so the stream carries on without reconnecting.
// The panels are popovers, which puts them above everything on the page, a full screen player or game included.
import { isLiveItem } from "./player.js";

const ICONS = {
  pause: "M7 5h4v14H7zm6 0h4v14h-4z", play: "M8 5v14l11-7z", back: "M4 4h16v16H4zm2 2v12h12V6zm2 2h8v8H8z", close: "m6.4 5 5.6 5.6L17.6 5 19 6.4 13.4 12l5.6 5.6-1.4 1.4-5.6-5.6L6.4 19 5 17.6l5.6-5.6L5 6.4z",
  sound: "M4 9v6h4l5 5V4L8 9zm12.5 3a4.5 4.5 0 0 0-2.5-4v8a4.5 4.5 0 0 0 2.5-4z", muted: "M4 9v6h4l5 5V4L8 9zm11.4 0L14 10.4l1.6 1.6-1.6 1.6 1.4 1.4 1.6-1.6 1.6 1.6 1.4-1.4-1.6-1.6 1.6-1.6L18.6 9 17 10.6z",
};
const GAP = 12, CONTROLS = () => innerWidth < 700 ? 116 : 74; // clear of the player's controls

/** Moves an element without stopping what it plays, where the browser can; elsewhere playback is picked up again. */
export function moveVideo(video, parent, before = null) {
  const playing = !video.paused;
  try { parent.moveBefore(video, before); } catch { parent.insertBefore(video, before); }
  if (playing && video.paused) video.play().catch(() => {});
}

export class PipPanel {
  /** art: what a station shows in place of a picture (an element), or null. */
  constructor(item, player, volume, { onBack, onClose, art = null }) {
    this.item = item; this.player = player; this.volume = volume; this.recorded = false; this.nextSave = Date.now() + 10000;
    const el = this.el = document.createElement("section"); el.className = "pip"; el.setAttribute("aria-label", "Popped out: " + item.name);
    this.picture = document.createElement("div"); this.picture.className = "pip-picture";
    const bar = document.createElement("div"); bar.className = "pip-bar"; this.title = document.createElement("span"); bar.append(this.title);
    const button = (act) => { const b = document.createElement("button"); b.addEventListener("click", act); bar.append(b); return b; };
    this.pauseButton = button(() => this.togglePause());
    this.soundButton = button(() => { this.muted = !this.muted; });
    this.face(button(() => onBack(this)), "back", "Back to the player");
    this.face(button(() => onClose(this)), "close", "Stop and close");
    this.grip = document.createElement("i"); this.grip.className = "pip-grip";
    el.append(this.picture, bar, this.grip); document.body.append(el);
    if (el.showPopover) { el.popover = "manual"; el.showPopover(); }
    moveVideo(player.main, this.picture); this.setArt(art);
    this.picture.addEventListener("dblclick", () => onBack(this));
    // The buttons don't take the focus, so a game keeps the keyboard.
    el.addEventListener("mousedown", (e) => e.preventDefault());
    el.addEventListener("wheel", (e) => { e.preventDefault(); this.setVolume((this.muted ? 0 : this.volume) - Math.sign(e.deltaY) * 5); }, { passive: false });
    this.drag(this.picture, (x, y, b) => this.place(b.x + x, b.y + y)); this.drag(this.title, (x, y, b) => this.place(b.x + x, b.y + y));
    this.drag(this.grip, (x, y, b) => { el.style.width = Math.max(200, Math.min(innerWidth - b.x, b.width + x)) + "px"; el.style.height = Math.max(140, Math.min(innerHeight - b.y, b.height + y)) + "px"; });
    this.show();
  }
  face(button, icon, label) {
    if (button.dataset.icon === icon) return;
    button.dataset.icon = icon; button.title = label; button.setAttribute("aria-label", label);
    button.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${ICONS[icon]}"/></svg>`;
  }
  setArt(art) { this.art?.remove(); this.art = art; this.player.main.hidden = !!art; if (art) this.picture.append(art); }
  setItem(item) { this.item = item; this.recorded = false; this.show(); }

  get muted() { return this.player.main.muted; }
  set muted(on) { this.player.main.muted = on; if (!on && this.volume === 0) this.volume = 50; this.player.setVolume(this.volume / 100); this.show(); }
  setVolume(v) { this.volume = Math.max(0, Math.min(100, v)); this.player.setVolume(this.volume / 100); this.player.main.muted = this.volume === 0; this.show(); }
  togglePause() { if (!this.player.togglePause()) this.player.play(this.item.url, { radio: this.item.kind === "Radio", live: isLiveItem(this.item) }); this.show(); }

  /** The buttons and the title, as things stand. */
  show() {
    const p = this.player, paused = p.held || p.state === "paused" || p.state === "error" || p.ended;
    this.face(this.pauseButton, paused ? "play" : "pause", paused ? "Play" : "Pause");
    this.face(this.soundButton, this.muted ? "muted" : "sound", this.muted ? "Unmute" : "Mute (the mouse wheel changes the volume)");
    this.soundButton.classList.toggle("on", !this.muted);
    const note = p.state === "error" ? "Playback failed  ·  " : p.reconnecting ? "Reconnecting…  ·  " : p.state === "connecting" ? "Connecting…  ·  " : "";
    if (this.title.textContent !== note + this.item.name) this.title.textContent = note + this.item.name;
  }

  get bounds() { const { x, y, width, height } = this.el.getBoundingClientRect(); return { x, y, width, height }; }
  place(x, y) {
    const b = this.bounds;
    this.el.style.left = Math.max(0, Math.min(innerWidth - b.width, x)) + "px"; this.el.style.top = Math.max(0, Math.min(innerHeight - b.height, y)) + "px";
  }
  putAt(b) { this.el.style.width = b.width + "px"; this.el.style.height = b.height + "px"; this.place(b.x, b.y); }
  /** Bottom right, each next one above the last, then a new column. */
  putBeside(others) {
    const b = this.bounds, taken = others.map((o) => o.bounds);
    const free = (x, y) => !taken.some((t) => x < t.x + t.width && t.x < x + b.width && y < t.y + t.height && t.y < y + b.height);
    for (let x = innerWidth - GAP - b.width; x >= 0; x -= b.width + GAP)
      for (let y = innerHeight - CONTROLS() - b.height; y >= 0; y -= b.height + GAP) if (free(x, y)) { this.place(x, y); return; }
    this.place(innerWidth - GAP - b.width, innerHeight - CONTROLS() - b.height - 40 * others.length);
  }
  /** Above whatever just went full screen. */
  raise() { if (this.el.hidePopover) { this.el.hidePopover(); this.el.showPopover(); } }

  drag(handle, move) {
    let from = null;
    handle.addEventListener("pointerdown", (e) => { if (e.button) return; from = { x: e.clientX, y: e.clientY, bounds: this.bounds }; handle.setPointerCapture(e.pointerId); });
    handle.addEventListener("pointermove", (e) => { if (from) move(e.clientX - from.x, e.clientY - from.y, from.bounds); });
    for (const end of ["pointerup", "pointercancel"]) handle.addEventListener(end, () => { from = null; });
  }
  remove() { this.el.remove(); }
}
