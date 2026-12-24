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
      axes: p.axes ?? [0, 0, 0, 0], c: p.c,
      buttons: (p.buttons ?? []).map((on, b) => {
        const value = b === 6 ? p.triggers?.[0] ?? (on ? 1 : 0) : b === 7 ? p.triggers?.[1] ?? (on ? 1 : 0) : on ? 1 : 0;
        return { pressed: !!on, value };
      }),
    }));
  });
} catch { /* not in the app */ }

// A D-pad reported as a hat axis (DirectInput style: -1 up, then clockwise in steps of 2/7; above 1 when centred).
function hat(h) {
  const step = h >= -1.05 && h <= 1.05 ? Math.round((h + 1) / (2 / 7)) : -9; // 0 up, 1 up-right, 2 right, … 7 up-left
  return { up: step === 7 || step === 0 || step === 1, right: step >= 1 && step <= 3, down: step >= 3 && step <= 5, left: step >= 5 && step <= 7 };
}

// The USB Nintendo 64 controller (0E6D:111D), put in the standard layout. Its buttons, as recorded from one: A 2, B 1,
// Z 6, L 4, R 5, Start 12, and C up 9, down 3, left 0, right 8. It has no Ⓧ, Ⓨ, Select or R2, so outside Nintendo 64
// games its C buttons stand in: left Ⓧ, up Ⓨ, down Select, right R2. `c` has them as themselves. The app's own copy of
// this is in STREAM/GamePads.cs.
const isN64 = (p) => p.mapping !== "standard" && p.buttons.length >= 13 && /0e6d/i.test(p.id) && /111d/i.test(p.id);
function n64Pad(p) {
  const on = (i) => !!p.buttons[i]?.pressed, d = hat(p.axes[9] ?? 2);
  return {
    index: p.index, id: p.id, connected: true, mapping: "standard", timestamp: p.timestamp,
    axes: [p.axes[0] ?? 0, p.axes[1] ?? 0, 0, 0], c: [9, 3, 0, 8].map(on),
    buttons: [on(2), on(1), on(0), on(9), on(4), on(5), on(6), on(8), on(3), on(12), false, false, d.up, d.down, d.left, d.right, false]
      .map((pressed) => ({ pressed, value: pressed ? 1 : 0 })),
  };
}

/** The connected controllers, in connection order. */
export function connectedPads() {
  if (hostPads && performance.now() - hostAt < 1000) return hostPads;
  let list = [];
  try { list = navigator.getGamepads ? [...navigator.getGamepads()] : []; } catch { list = []; }
  return list.filter((p) => p && p.connected && p.buttons.length >= 4).map((p) => (isN64(p) ? n64Pad(p) : p));
}

/** One controller's state: each button by name (a b x y l1 r1 l2 r2 select start l3 r3 up down left right) and the sticks. */
export function readPad(p) {
  const held = { lx: 0, ly: 0, rx: 0, ry: 0 };
  if (!p) return held;
  NAMES.forEach((name, i) => { const b = p.buttons[i]; held[name] = !!(b && (b.pressed || b.value > 0.5)); });
  const dead = (v) => (Math.abs(v || 0) < 0.15 ? 0 : v);
  held.lx = dead(p.axes[0]); held.ly = dead(p.axes[1]); held.rx = dead(p.axes[2]); held.ry = dead(p.axes[3]);
  // The D-pad alone, for games that use it and the stick for different things (the app reports the stick as both).
  held.padup = held.up && held.ly > -0.5; held.paddown = held.down && held.ly < 0.5; held.padleft = held.left && held.lx > -0.5; held.padright = held.right && held.lx < 0.5;
  if (held.lx < -0.5) held.left = true; else if (held.lx > 0.5) held.right = true;
  if (held.ly < -0.5) held.up = true; else if (held.ly > 0.5) held.down = true;
  if (p.mapping !== "standard" && p.axes.length > 9) { const d = hat(p.axes[9]); for (const way in d) if (d[way]) held[way] = true; }
  // A Nintendo 64 controller: its C buttons as themselves.
  held.n64 = !!p.c;
  if (p.c) [held.cup, held.cdown, held.cleft, held.cright] = p.c.map(Boolean);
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
