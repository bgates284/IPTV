// Game controllers through the browser's Gamepad API, shared by every game (the canvas games in js/games.js and the
// 3D pages). Wired or Bluetooth makes no difference here. Pads the browser recognises (Stadia, Xbox, PlayStation and
// most others) come in its "standard" layout; for any other pad the same button numbers are assumed and a D-pad
// reported as a hat axis is read too. Pads are numbered in the order they were connected: the first is player 1.
// Browsers only reveal a controller once one of its buttons has been pressed while the page is open.

const NAMES = ["a", "b", "x", "y", "l1", "r1", "l2", "r2", "select", "start", "l3", "r3", "up", "down", "left", "right"];

// Inside the desktop app (WebView2) the app reads the controllers itself and sends them here every frame, since the
// browser there only notices a controller after a button is pressed on the page. While those messages keep coming
// they are used instead of the browser's own list.
let hostPads = null, hostAt = 0;
try {
  window.chrome?.webview?.addEventListener("message", (e) => {
    if (e.data?.type !== "pads" || !Array.isArray(e.data.pads)) return;
    hostAt = performance.now();
    hostPads = e.data.pads.map((p, i) => ({
      index: i, id: "STREAM controller", connected: true, mapping: "standard", timestamp: hostAt,
      axes: p.axes ?? [0, 0, 0, 0],
      buttons: (p.buttons ?? []).map((on, b) => {
        const value = b === 6 ? p.triggers?.[0] ?? (on ? 1 : 0) : b === 7 ? p.triggers?.[1] ?? (on ? 1 : 0) : on ? 1 : 0;
        return { pressed: !!on, value };
      }),
    }));
  });
} catch { /* not in the app */ }

/** The connected controllers, in connection order. */
export function connectedPads() {
  if (hostPads && performance.now() - hostAt < 1000) return hostPads;
  let list = [];
  try { list = navigator.getGamepads ? [...navigator.getGamepads()] : []; } catch { list = []; }
  return list.filter((p) => p && p.connected && p.buttons.length >= 4);
}

/** One controller's state: each button by name (a b x y l1 r1 l2 r2 select start l3 r3 up down left right) and the sticks. */
export function readPad(p) {
  const held = { lx: 0, ly: 0, rx: 0, ry: 0 };
  if (!p) return held;
  NAMES.forEach((name, i) => { const b = p.buttons[i]; held[name] = !!(b && (b.pressed || b.value > 0.5)); });
  const dead = (v) => (Math.abs(v || 0) < 0.15 ? 0 : v);
  held.lx = dead(p.axes[0]); held.ly = dead(p.axes[1]); held.rx = dead(p.axes[2]); held.ry = dead(p.axes[3]);
  if (held.lx < -0.5) held.left = true; else if (held.lx > 0.5) held.right = true;
  if (held.ly < -0.5) held.up = true; else if (held.ly > 0.5) held.down = true;
  // A D-pad as a hat axis (DirectInput style: -1 up, then clockwise in steps of 2/7; above 1 when centred).
  if (p.mapping !== "standard" && p.axes.length > 9) {
    const h = p.axes[9];
    if (h >= -1.05 && h <= 1.05) {
      const step = Math.round((h + 1) / (2 / 7)); // 0 up, 1 up-right, 2 right, … 7 up-left
      if (step === 7 || step <= 1) held.up = true;
      if (step >= 1 && step <= 3) held.right = true;
      if (step >= 3 && step <= 5) held.down = true;
      if (step >= 5 && step <= 7) held.left = true;
    }
  }
  return held;
}

/**
 * Reads up to `count` players' controllers once a frame, with presses and releases since the last read. Whatever is
 * already held when a controller is first seen (the press that opened a game, say) counts as held, not as a press.
 * Returns an array of { connected, held, pressed(name), released(name) }.
 */
export function createPads(count = 2) {
  let prev = [];
  return function poll() {
    const pads = connectedPads();
    const out = [];
    for (let i = 0; i < count; i++) {
      const p = pads[i], held = readPad(p), was = prev[i] && prev[i].slot === p?.index ? prev[i].held : held;
      out.push({ connected: !!p, held, pressed: (n) => !!held[n] && !was[n], released: (n) => !held[n] && !!was[n] });
      prev[i] = { slot: p?.index ?? null, held };
    }
    return out;
  };
}

/** How many controllers are connected. */
export const padCount = () => connectedPads().length;
