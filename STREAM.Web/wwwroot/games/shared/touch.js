// Touch controls for the 3D games, shown only where a finger is the main pointer (phones and tablets): a thumb stick
// that appears under the left thumb, round buttons under the right one, a pause button, and a start card that says how
// to play by touch instead of listing keys. Sizes are for thumbs, and everything keeps clear of a phone's notch.
export const TOUCH = matchMedia("(pointer: coarse)").matches;

const CSS = `
html.touch, html.touch body { overscroll-behavior: none; -webkit-touch-callout: none; -webkit-tap-highlight-color: transparent; touch-action: none; }
#tui { position: fixed; inset: 0; z-index: 4; pointer-events: none; display: none; font: 700 14px "Segoe UI", system-ui, sans-serif; color: #fff; user-select: none; -webkit-user-select: none; }
#tui.on { display: block; }
#tui .zone { position: absolute; left: 0; bottom: 0; width: 46%; height: 62%; pointer-events: auto; touch-action: none; }
#tui .stick { position: absolute; width: 116px; height: 116px; margin: -58px 0 0 -58px; border-radius: 50%; background: rgba(255, 255, 255, 0.08); box-shadow: inset 0 0 0 2px rgba(255, 255, 255, 0.28); opacity: 0.6; }
#tui .stick.held { opacity: 1; }
#tui .stick i { position: absolute; left: 50%; top: 50%; width: 52px; height: 52px; margin: -26px; border-radius: 50%; background: rgba(255, 255, 255, 0.5); }
#tui button { position: absolute; pointer-events: auto; touch-action: none; display: grid; place-content: center; padding: 0; margin: 0; min-height: 0; border: 0; border-radius: 50%; color: #fff; font: inherit; line-height: 1.1; background: rgba(18, 20, 32, 0.55); box-shadow: inset 0 0 0 2px rgba(255, 255, 255, 0.4); text-shadow: 0 1px 2px #000; }
#tui button.down { background: var(--accent); color: #0b0d16; text-shadow: none; }
#tui button.hot { box-shadow: inset 0 0 0 3px var(--accent), 0 0 18px var(--accent); }
#tui button[hidden] { display: none; }
#tui button.fills:not(.hot):not(.down) { background: conic-gradient(rgba(255, 197, 61, 0.55) var(--fill, 0%), rgba(18, 20, 32, 0.55) 0); }
#tui .pause { top: calc(10px + env(safe-area-inset-top)); right: calc(10px + env(safe-area-inset-right)); width: 44px; height: 44px; font-size: 15px; letter-spacing: 1px; }
html.touch #hud { left: calc(12px + env(safe-area-inset-left)); right: calc(64px + env(safe-area-inset-right)); top: calc(10px + env(safe-area-inset-top)); }
html.touch #sound { display: none; }
html.touch #card { box-sizing: border-box; grid-template-columns: minmax(0, 560px); place-content: safe center; overflow-y: auto; touch-action: pan-y; padding: calc(14px + env(safe-area-inset-top)) calc(18px + env(safe-area-inset-right)) calc(14px + env(safe-area-inset-bottom)) calc(18px + env(safe-area-inset-left)); }
html.touch #card .keys, html.touch .touch-hint { display: none !important; }
html.touch #card p { font-size: 15px; }
html.touch svg#logo { width: min(400px, 78vw); height: auto; max-height: 30vh; justify-self: center; }
html.touch #card h1 { font-size: 34px; }
html.touch #banner b { font-size: 30px; }
html.touch #banner span { font-size: 14px; }
.touch-help { justify-self: center; display: grid; grid-template-columns: max-content minmax(0, auto); gap: 5px 12px; margin: 10px 0 0; text-align: left; font-size: 14px; line-height: 1.35; color: #d5d9e6; }
.touch-help b { color: #fff; }
.touch-extra { display: flex; flex-wrap: wrap; justify-content: center; gap: 10px; }
#card .touch-extra button { margin-top: 12px; min-height: 44px; padding: 0 18px; font-size: 15px; color: #fff; background: rgba(255, 255, 255, 0.16); box-shadow: none; border-radius: 12px; border: 0; }
.touch-turn { margin-top: 10px; font-size: 13px; color: #ffd27a; }
@media (orientation: landscape) { .touch-turn { display: none; } }
@media (max-height: 480px) { .touch-help { font-size: 13px; gap: 2px 12px; margin-top: 4px; } html.touch #card p { margin-bottom: 2px; } html.touch #card button { margin-top: 8px; } html.touch #card h1 { font-size: 28px; } }
`;

/**
 * @param phase    () => "ready" (the start card), "play", or anything else
 * @param help     [[what, does what], …] for the start card
 * @param stick    (x, y) => void, each -1 to 1; left out, the game steers some other way
 * @param buttons  [{ label, at: [right, bottom], size, down, up, show, hot, fill }]; `at` in px from the bottom right
 *                 corner; `fill` () => 0 to 1 shows how far something has charged
 * @param pause    () => void
 * @param two      { on: () => bool, set: (bool) => void } where two people can take turns on the one phone
 * @param back     () => void, back to the Games menu
 * @param wide     true if the game is better with the phone on its side
 */
export function touchControls({ phase, help = [], stick, buttons = [], pause, two, back, wide }) {
  if (!TOUCH) return;
  document.documentElement.classList.add("touch");
  const make = (tag, cls, text, into) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; into?.append(e); return e; };
  make("style", "", CSS, document.head);
  const ui = make("div"), all = []; ui.id = "tui"; document.body.append(ui);
  ui.addEventListener("contextmenu", (e) => e.preventDefault());
  // iOS zooms on a double tap or a pinch whatever the page asks for.
  for (const name of ["gesturestart", "dblclick"]) document.addEventListener(name, (e) => e.preventDefault(), { passive: false });

  let letGo = () => {};
  if (stick) {
    const zone = make("div", "zone", "", ui), ring = make("div", "stick", "", zone), knob = make("i", "", "", ring); let id = null, ox = 0, oy = 0;
    const rest = () => { ring.style.left = "calc(86px + env(safe-area-inset-left))"; ring.style.top = "calc(100% - 92px - env(safe-area-inset-bottom))"; knob.style.transform = ""; };
    letGo = () => { if (id === null) return; id = null; ring.classList.remove("held"); rest(); stick(0, 0); };
    zone.addEventListener("pointerdown", (e) => { e.preventDefault(); if (id !== null) return; id = e.pointerId; try { zone.setPointerCapture(id); } catch { /* gone already */ } const r = zone.getBoundingClientRect(); ox = e.clientX; oy = e.clientY; ring.style.left = ox - r.left + "px"; ring.style.top = oy - r.top + "px"; ring.classList.add("held"); });
    zone.addEventListener("pointermove", (e) => { if (e.pointerId !== id) return; let x = (e.clientX - ox) / 46, y = (e.clientY - oy) / 46; const l = Math.hypot(x, y); if (l > 1) { x /= l; y /= l; } knob.style.transform = `translate(${x * 34}px, ${y * 34}px)`; stick(l < 0.18 ? 0 : x, l < 0.18 ? 0 : y); });
    for (const name of ["pointerup", "pointercancel", "lostpointercapture"]) zone.addEventListener(name, (e) => { if (e.pointerId === id) letGo(); });
    rest();
  }
  for (const b of buttons) {
    const e = make("button", "", b.label, ui), size = b.size ?? 64; e.type = "button"; e.tabIndex = -1; Object.assign(e.style, { width: size + "px", height: size + "px", right: `calc(${b.at[0]}px + env(safe-area-inset-right))`, bottom: `calc(${b.at[1]}px + env(safe-area-inset-bottom))` });
    const up = () => { if (!e.classList.contains("down")) return; e.classList.remove("down"); b.up?.(); };
    e.addEventListener("pointerdown", (v) => { v.preventDefault(); try { e.setPointerCapture(v.pointerId); } catch { /* gone already */ } e.classList.add("down"); b.down?.(); });
    for (const name of ["pointerup", "pointercancel", "lostpointercapture"]) e.addEventListener(name, up);
    all.push({ e, b, up });
  }
  if (pause) { const e = make("button", "pause", "❚❚", ui); e.type = "button"; e.setAttribute("aria-label", "Pause"); e.addEventListener("pointerdown", (v) => { v.preventDefault(); pause(); }); }

  // The start card.
  const card = document.getElementById("card"), hint = document.getElementById("card-hint"), list = make("div", "touch-help"), turn = make("div", "touch-turn", "Turn your phone sideways for a bigger picture"), extra = make("div", "touch-extra");
  for (const [what, does] of help) { make("b", "", what, list); make("span", "", does, list); }
  hint.after(list); card.append(extra); if (wide) card.append(turn);
  const pair = two && make("button", "", "", extra), leave = back && window.parent !== window && make("button", "", "‹ Games", extra);
  if (pair) { pair.type = "button"; pair.addEventListener("click", (e) => { e.stopPropagation(); two.set(!two.on()); }); }
  if (leave) { leave.type = "button"; leave.addEventListener("click", (e) => { e.stopPropagation(); back(); }); }
  let was = null;
  setInterval(() => {
    const now = phase(), play = now === "play"; if (now !== was) { was = now; ui.classList.toggle("on", play); list.hidden = now !== "ready"; list.style.display = now === "ready" ? "" : "none"; turn.style.display = play ? "none" : ""; if (!play) { letGo(); all.forEach((a) => a.up()); } }
    // Hints name keys and controller buttons; what is left is worth keeping ("Loading…", the best score).
    const text = hint.textContent, plain = text.split("·").filter((t) => !/Space|press |Press |Ⓐ|controller|for one player/.test(t)).join("·").trim(); if (plain !== text) hint.textContent = plain;
    if (pair) { pair.style.display = now === "ready" ? "" : "none"; const t = two.on() ? "2 players, taking turns ✓" : "2 players, taking turns"; if (pair.textContent !== t) pair.textContent = t; }
    if (play) for (const { e, b, up } of all) { const show = !b.show || b.show(); if (e.hidden === show) { e.hidden = !show; if (!show) up(); } e.classList.toggle("hot", !!b.hot?.()); if (b.fill) { e.classList.add("fills"); e.style.setProperty("--fill", Math.round(b.fill() * 100) + "%"); } }
  }, 80);
}
/** A camera angle that keeps the scene's width in view on a tall, narrow screen. `fov` is right at `from` (w / h) and wider. */
export const tallFov = (fov, aspect, from = 1.2, most = 88) => aspect >= from ? fov : Math.min(most, 2 * Math.atan(Math.tan(fov * Math.PI / 360) * from / aspect) * 180 / Math.PI);
