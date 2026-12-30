// SHOWDOWN — a one-on-one 3D fighting game. Pick a fighter, beat five rivals and then Goliath; two rounds win a
// fight, and the fight-winning knockout can be finished with a slow-motion "showstopper".
// World units: fighters stand on the floor (y = 0) at z = 0 and move along x; the camera looks in from +z.
// Characters and motions are Mixamo files (models/*.fbx, ../still-life/models, ../rebound/models); anything missing
// is replaced by a stand-in figure or the idle pose, so the game always runs.
import * as THREE from "three";
import { FBXLoader } from "three/addons/loaders/FBXLoader.js";
import { clone as cloneSkinned } from "three/addons/utils/SkeletonUtils.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { cleanPass } from "../shared/clean-pass.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";
import { Reflector } from "three/addons/objects/Reflector.js";
import { createPads } from "../shared/pads.js";
import { TOUCH, tallFov, touchControls } from "../shared/touch.js";

const $ = (id) => document.getElementById(id);
const rand = Math.random, clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v)), lerp = (a, b, t) => a + (b - a) * t;
const fmt = (n) => Math.round(n).toLocaleString("en-US");
const pick = (list) => list[Math.floor(rand() * list.length)];
const shuffle = (a) => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };

// ---- Host ------------------------------------------------------------------------------------------------
const params = new URLSearchParams(location.search);
const hex = (params.get("accent") || "").replace("#", "");
const ACCENT = new THREE.Color(/^[0-9a-f]{6}$/i.test(hex) ? "#" + hex : "#00f2fe");
document.documentElement.style.setProperty("--accent", "#" + ACCENT.getHexString());
const store = {
  get(k, d) { try { const v = localStorage.getItem("showdown." + k); return v === null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem("showdown." + k, JSON.stringify(v)); } catch { /* storage unavailable */ } },
};
let best = Math.max(parseInt(params.get("best") || "0", 10) || 0, store.get("best", 0));
function tell(msg) {
  try {
    if (window.chrome?.webview) window.chrome.webview.postMessage(msg);
    else if (window.parent !== window) window.parent.postMessage({ source: "showdown", ...msg }, location.origin);
  } catch { /* no host */ }
}

// ---- The roster ------------------------------------------------------------------------------------------
// h: height in world units; speed, power and def scale walking and move speed, damage dealt and damage taken.
// proj: the special (L) move; dash: the forward-special move.
const ROSTER = [
  { id: "rook", name: "ROOK", model: "../still-life/models/player", h: 52, color: "#4dc3ff", style: "Tactical boxer", idle: "idleMma", proj: "cast", dash: "flyingKick", speed: 1, power: 1, def: 1,
    bio: "Riot-squad veteran. Quick hands, a flash orb and a flying kick that crosses the arena." },
  { id: "kira", name: "KIRA", model: "models/kira", h: 50, color: "#ff4d8d", style: "Wind kicker", idle: "idleFight", proj: "cast", dash: "hurricane", speed: 1.08, power: 0.94, def: 0.95,
    bio: "The fastest feet on the ladder. Her spinning tempest kick hits four times." },
  { id: "sarge", name: "SARGE", model: "../still-life/models/enemy", h: 53, color: "#ffb347", style: "Street brawler", idle: "idleBox", proj: "throw", dash: "knee", speed: 0.95, power: 1.08, def: 1.04,
    bio: "Armoured, stubborn and loud. Lobs shock charges, then leaps in knee-first." },
  { id: "raven", name: "RAVEN", model: "models/raven", h: 51, color: "#a66bff", style: "Shadow mystic", idle: "idleOffensive", proj: "cast2", dash: "flyingKick", speed: 1.04, power: 0.98, def: 0.98,
    bio: "Throws bolts of night from range and punishes anyone who jumps at her." },
  { id: "ashen", name: "ASHEN", model: "models/ashen", h: 54, color: "#ffd75e", style: "Iron knight", idle: "idleBox", proj: "cast2", dash: "slam", speed: 0.9, power: 1.12, def: 1.12,
    bio: "Slow, heavy and very hard to knock down. Leaps into a ground-shaking slam." },
  { id: "grin", name: "GRIN", model: "models/grin", h: 53, color: "#7dff8a", style: "Trickster", idle: "idleFight", proj: "throw", dash: "hurricane", speed: 1.05, power: 0.97, def: 0.96,
    bio: "Nobody knows what's under the make-up. Juggles, spins and never stops smiling." },
  { id: "goliath", name: "GOLIATH", model: "models/goliath", h: 62, color: "#36f2d0", style: "The brute at the top", idle: "mutantIdle", proj: "waveSlam", dash: "bossSlam", speed: 0.92, power: 1.2, def: 0.85, hp: 150, boss: true,
    bio: "Top of the ladder. Pounds the floor into shockwaves you have to jump, and hits like a truck. Beat him to unlock him." },
];
const byId = Object.fromEntries(ROSTER.map((d) => [d.id, d]));
for (const d of ROSTER) d.c = new THREE.Color(d.color);
const SPECIAL_NAMES = { cast: "Flash orb", cast2: "Night bolt", throw: "Shock charge", waveSlam: "Shockwave", flyingKick: "Flying kick", hurricane: "Tempest kick", knee: "Leaping knee", slam: "Meteor slam", bossSlam: "Meteor slam" };

// ---- Rules -----------------------------------------------------------------------------------------------
const XW = 196;                   // the fighters stay within -XW..XW
const MAXSEP = 250, BODY = 9;     // the furthest apart the camera allows; half a body's width (at height 52)
const GRAV = 760, JUMPV = 300, JUMPX = 70, WALK = 52, WALKB = 42;
const ROUND_TIME = 60;
const h = (t, t1, dmg, lvl, reach, o = {}) => ({ t, t1, dmg, lvl, reach, ...o });
// Moves, timed in the motion's own seconds: it plays from `from` to `to` at `spd`; each hit is live between t and
// t1. root: the motion carries the fighter (its recorded travel); airT: when the fighter is off the ground (lows
// miss); proj: when the shot leaves. Hit levels: high (crouching ducks it), mid, low (crouch-block it), over (an
// overhead: stand to block it). knock: fly (launched; can be juggled), sweep (legs taken), stagger.
const MOVES = {
  jab: { clip: "jab", from: 0.12, to: 0.95, spd: 1.55, hits: [h(0.38, 0.52, 4, "high", 24, { stun: 0.3, push: 5 })], chain: ["hook", "kick", "uppercut", "sweep", "flurry", "roundhouse"], cancelAt: 0.5 },
  hook: { clip: "hook", from: 0.05, to: 0.82, spd: 1.3, hits: [h(0.26, 0.4, 8, "high", 22, { stun: 0.42, push: 10 })], chain: ["uppercut", "kick", "roundhouse", "sweep"], cancelAt: 0.4 },
  uppercut: { clip: "uppercut", from: 0.15, to: 1.22, spd: 1.25, hits: [h(0.42, 0.62, 11, "mid", 21, { knock: "fly" })] },
  kick: { clip: "kick", from: 0.22, to: 1.3, spd: 1.35, hits: [h(0.56, 0.76, 8, "mid", 27, { stun: 0.42, push: 12 })], chain: ["roundhouse", "sweep"], cancelAt: 0.78 },
  roundhouse: { clip: "roundhouse", from: 0.45, to: 1.85, spd: 1.35, root: true, hits: [h(0.9, 1.1, 12, "high", 26, { knock: "stagger" })] },
  sweep: { clip: "sweep", from: 0.35, to: 1.5, spd: 1.45, root: true, hits: [h(0.76, 1.02, 8, "low", 24, { knock: "sweep" })] },
  flurry: { clip: "flurry", from: 0.2, to: 2.65, spd: 1.6, hits: [h(0.34, 0.48, 3, "high", 21, { stun: 0.38, push: 3 }), h(1.1, 1.25, 3, "high", 21, { stun: 0.38, push: 3 }), h(1.5, 1.66, 3, "high", 21, { stun: 0.38, push: 3 }), h(2.3, 2.46, 5, "high", 22, { stun: 0.5, push: 15 })] },
  airKick: { clip: "flyingKick", from: 0.26, to: 0.62, spd: 0.75, air: true, hits: [h(0.3, 0.62, 8, "over", 24, { stun: 0.45, push: 10 })] },
  cast: { clip: "cast", from: 0.05, to: 1.1, spd: 1.25, proj: 0.42, special: true },
  cast2: { clip: "cast2", from: 0.3, to: 1.7, spd: 1.4, proj: 0.86, special: true },
  throw: { clip: "throw", from: 0.3, to: 1.35, spd: 1.25, proj: 0.84, special: true },
  flyingKick: { clip: "flyingKick", from: 0, to: 1.25, spd: 1.25, root: true, airT: [0.1, 0.7], special: true, hits: [h(0.26, 0.58, 12, "high", 24, { knock: "fly", chip: 0.2 })] },
  hurricane: { clip: "hurricane", from: 0.1, to: 1.83, spd: 1.2, root: true, airT: [0, 9], special: true, hits: [h(0.36, 0.5, 4, "high", 24, { stun: 0.45, push: 2, chip: 0.2 }), h(0.82, 0.96, 4, "high", 24, { stun: 0.45, push: 2, chip: 0.2 }), h(1.32, 1.46, 4, "high", 24, { stun: 0.45, push: 2, chip: 0.2 }), h(1.7, 1.83, 5, "high", 24, { knock: "fly", chip: 0.2 })] },
  knee: { clip: "knee", from: 0.35, to: 2.5, spd: 1.4, root: true, airT: [0.75, 1.45], special: true, hits: [h(1.22, 1.6, 15, "high", 23, { knock: "fly", chip: 0.2 })] },
  slam: { clip: "slam", from: 0.3, to: 2.95, spd: 1.4, root: true, airT: [0.65, 1.45], special: true, hits: [h(1.42, 1.72, 15, "over", 26, { knock: "sweep", chip: 0.2 })] },
  bossSlam: { clip: "slam", from: 0.3, to: 2.95, spd: 1.35, root: true, airT: [0.65, 1.45], special: true, proj: 1.6, hits: [h(1.42, 1.72, 16, "over", 28, { knock: "sweep", chip: 0.2 })] },
  waveSlam: { clip: "slam", from: 0.3, to: 2.95, spd: 1.45, airT: [0.65, 1.45], special: true, proj: 1.6, hits: [h(1.42, 1.72, 14, "over", 26, { knock: "sweep", chip: 0.2 })] },
  bossPunch: { clip: "mutantPunch", from: 0.02, to: 0.95, spd: 1.1, hits: [h(0.2, 0.36, 12, "high", 25, { stun: 0.5, push: 18 })], chain: ["uppercut", "kick", "sweep"], cancelAt: 0.4 },
};
for (const [k, m] of Object.entries(MOVES)) { m.name = k; m.lastHit = m.hits ? m.hits[m.hits.length - 1].t1 : m.proj ?? m.from; }

// ---- Sound: small synthesized effects (Web Audio) and a ring announcer (speech); M turns them off -------------
const sfx = (() => {
  let ctx = null, master = null, noiseBuf = null, muted = !!store.get("muted", false);
  const VOL = 0.3;
  function ensure() {
    if (!ctx) {
      try {
        ctx = new AudioContext(); master = ctx.createGain(); master.gain.value = muted ? 0 : VOL;
        const comp = ctx.createDynamicsCompressor(); master.connect(comp); comp.connect(ctx.destination);
        noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
        const d = noiseBuf.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
      } catch { ctx = null; }
    }
    if (ctx?.state === "suspended") ctx.resume().catch(() => {});
  }
  const live = () => ctx && !muted && ctx.state === "running";
  function tone(freq, dur, type = "square", vol = 0.2, slide = 1, delay = 0) {
    if (!live()) return;
    const t = ctx.currentTime + delay, o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type; o.frequency.setValueAtTime(freq, t);
    if (slide !== 1) o.frequency.exponentialRampToValueAtTime(Math.max(30, freq * slide), t + dur);
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + 0.01); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g); g.connect(master); o.start(t); o.stop(t + dur + 0.03);
  }
  function noise(dur, vol, f0, f1 = f0 * 0.2, q = 1, delay = 0, type = "lowpass", attack = 0.005) {
    if (!live()) return;
    const t = ctx.currentTime + delay, s = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain();
    s.buffer = noiseBuf; f.type = type; f.Q.value = q;
    f.frequency.setValueAtTime(f0, t); f.frequency.exponentialRampToValueAtTime(Math.max(40, f1), t + dur);
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + attack); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    s.connect(f); f.connect(g); g.connect(master); s.start(t, Math.random() * 1.2); s.stop(t + dur + 0.03);
  }
  const notes = (base, steps, len, type, vol, gap) => steps.forEach((s, i) => tone(base * 2 ** (s / 12), len, type, vol, 1, i * gap));
  // The announcer: the browser's own speech voice, slowed and lowered.
  let voice = null;
  const findVoice = () => { try { const vs = speechSynthesis.getVoices(); voice = vs.find((v) => /^en/i.test(v.lang) && /david|guy|mark|male|daniel|george/i.test(v.name)) || vs.find((v) => /^en/i.test(v.lang)) || null; } catch { voice = null; } };
  try { findVoice(); speechSynthesis.addEventListener?.("voiceschanged", findVoice); } catch { /* no speech */ }
  return {
    ensure,
    get muted() { return muted; },
    toggle() { muted = !muted; store.set("muted", muted); if (master) master.gain.value = muted ? 0 : VOL; if (muted) this.hush(); return muted; },
    say(text) {
      if (muted || !("speechSynthesis" in window)) return;
      try { speechSynthesis.cancel(); const u = new SpeechSynthesisUtterance(text); u.rate = 0.95; u.pitch = 0.45; u.volume = 0.9; if (voice) u.voice = voice; speechSynthesis.speak(u); } catch { /* no speech */ }
    },
    hush() { try { speechSynthesis.cancel(); } catch { /* no speech */ } },
    swing(heavy) { noise(heavy ? 0.2 : 0.12, heavy ? 0.16 : 0.1, 900, 3400, 2.5, 0, "bandpass", 0.05); },
    hit(heavy) { noise(heavy ? 0.22 : 0.14, heavy ? 0.5 : 0.36, heavy ? 1300 : 1800, 120, 1); tone(heavy ? 90 : 130, heavy ? 0.28 : 0.16, "sine", heavy ? 0.42 : 0.28, 0.45); },
    block() { tone(330, 0.08, "square", 0.08, 0.6); noise(0.08, 0.26, 3200, 900, 3); },
    shot() { tone(220, 0.35, "sawtooth", 0.06, 2.6); noise(0.3, 0.12, 600, 2400, 3, 0, "bandpass", 0.04); },
    pop() { noise(0.3, 0.3, 2400, 200, 1); tone(160, 0.25, "sine", 0.22, 0.5); },
    land() { noise(0.12, 0.2, 500, 120, 1); },
    thud() { noise(0.35, 0.45, 600, 60, 1); tone(60, 0.4, "sine", 0.4, 0.6); },
    bell() { tone(880, 0.9, "sine", 0.12); tone(1320, 0.7, "sine", 0.06); tone(1760, 0.5, "sine", 0.04); },
    ko() { tone(70, 1.1, "sine", 0.5, 0.5); noise(0.9, 0.4, 800, 50, 1); },
    tick() { tone(1000, 0.04, "square", 0.04); },
    parry() { tone(1320, 0.35, "triangle", 0.16, 1.02); tone(1980, 0.25, "sine", 0.08); noise(0.1, 0.2, 5000, 2000, 2); },
    overdrive() { tone(110, 0.9, "sawtooth", 0.12, 2); tone(165, 0.9, "sawtooth", 0.08, 2); noise(0.6, 0.3, 400, 3000, 2, 0, "bandpass", 0.05); },
    ready() { notes(523, [0, 7, 12], 0.09, "triangle", 0.07, 0.05); },
    select() { tone(660, 0.06, "triangle", 0.08); },
    confirm() { notes(392, [0, 7, 12], 0.12, "square", 0.07, 0.06); },
    win() { notes(392, [0, 4, 7, 12, 16, 19, 24], 0.24, "triangle", 0.14, 0.08); },
    lose() { notes(330, [0, -3, -7, -12], 0.3, "sawtooth", 0.07, 0.13); },
  };
})();

// ---- Renderer, scene, post-processing ---------------------------------------------------------------------
const canvas = $("gl");
const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: "high-performance" });
renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.2;
renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
const scene = new THREE.Scene();
const FOG = new THREE.Color(0x140c22);
scene.background = FOG; scene.fog = new THREE.FogExp2(FOG, 0.0009);
const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture; scene.environmentIntensity = 0.25;
const camera = new THREE.PerspectiveCamera(38, 16 / 9, 2, 8000);
const target = new THREE.WebGLRenderTarget(16, 16, { type: THREE.HalfFloatType, samples: 4 });
const composer = new EffectComposer(renderer, target);
composer.addPass(new RenderPass(scene, camera));
composer.addPass(cleanPass()); // keeps a stray invalid pixel from flashing black blocks through the glow
const bloom = new UnrealBloomPass(new THREE.Vector2(16, 16), 0.45, 0.5, 0.88);
composer.addPass(bloom);
composer.addPass(new OutputPass());

const hemi = new THREE.HemisphereLight(0xa9a6ff, 0x2a1f30, 1.1); scene.add(hemi);
// A soft fill from the camera side so faces and costumes read clearly.
const fill = new THREE.DirectionalLight(0xffe9d8, 1.1); fill.position.set(40, 90, 400); scene.add(fill);
const moonLight = new THREE.DirectionalLight(0xc4ccff, 1.5);
moonLight.position.set(-160, 420, 300); moonLight.castShadow = true;
moonLight.shadow.mapSize.set(2048, 2048); Object.assign(moonLight.shadow.camera, { left: -280, right: 280, top: 200, bottom: -120, near: 100, far: 1100 });
moonLight.shadow.bias = -0.0005; moonLight.shadow.normalBias = 0.5;
scene.add(moonLight, moonLight.target);
// Coloured rim lights from behind, so the fighters stand out from the night.
const rimL = new THREE.DirectionalLight(0x58c8ff, 1.1); rimL.position.set(-320, 160, -280); scene.add(rimL);
const rimR = new THREE.DirectionalLight(0xff5fa2, 1.1); rimR.position.set(320, 160, -280); scene.add(rimR);
const warm = new THREE.PointLight(0xff9a4a, 0.6, 700, 0); warm.position.set(0, 140, -420); scene.add(warm);

// ---- The stage: a temple courtyard at night ------------------------------------------------------------------
const css = (c, a = 1) => `rgba(${Math.round(c.r * 255)},${Math.round(c.g * 255)},${Math.round(c.b * 255)},${a})`;
const glow = (c, k = 1) => new THREE.MeshBasicMaterial({ color: new THREE.Color(c).multiplyScalar(k), toneMapped: false, fog: false });
// Sky: a gradient dome with stars.
const skyU = { hor: { value: new THREE.Color(0.22, 0.08, 0.22) }, mid: { value: new THREE.Color(0.07, 0.04, 0.17) }, top: { value: new THREE.Color(0.012, 0.012, 0.045) } };
const sky = new THREE.Mesh(new THREE.SphereGeometry(5000, 32, 16), new THREE.ShaderMaterial({
  side: THREE.BackSide, depthWrite: false, fog: false, uniforms: skyU,
  vertexShader: "varying vec3 vP; void main() { vP = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
  fragmentShader: `uniform vec3 hor, mid, top; varying vec3 vP;
    void main() {
      float h = vP.y;
      vec3 c = mix(hor, mid, smoothstep(-0.02, 0.22, h)); c = mix(c, top, smoothstep(0.22, 0.75, h));
      gl_FragColor = vec4(c, 1.0);
    }`,
}));
scene.add(sky);
const starsMat = new THREE.PointsMaterial({ color: 0xbfc4ff, size: 2.2, sizeAttenuation: false, transparent: true, opacity: 0.6, fog: false, depthWrite: false });
{
  const n = 700, pos = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const a = rand() * Math.PI * 2, e = 0.12 + rand() * 1.3;
    pos.set([Math.cos(a) * Math.cos(e) * 4600, Math.sin(e) * 4600, Math.sin(a) * Math.cos(e) * 4600 - 600], i * 3);
  }
  const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  scene.add(new THREE.Points(g, starsMat));
}
// A soft, pale moon (deliberately dim) with a faint halo.
const softDisc = (() => {
  const c = document.createElement("canvas"); c.width = c.height = 128; const g = c.getContext("2d");
  const r = g.createRadialGradient(64, 64, 0, 64, 64, 64); r.addColorStop(0, "rgba(255,255,255,1)"); r.addColorStop(0.35, "rgba(255,255,255,0.35)"); r.addColorStop(1, "rgba(255,255,255,0)");
  g.fillStyle = r; g.fillRect(0, 0, 128, 128); const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
})();
const moon = new THREE.Mesh(new THREE.CircleGeometry(150, 48), new THREE.MeshBasicMaterial({ color: new THREE.Color(0.78, 0.7, 0.6), fog: false }));
moon.position.set(-900, 900, -3600); moon.lookAt(0, 100, 0); scene.add(moon);
const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: softDisc, color: 0xb59aff, transparent: true, opacity: 0.22, fog: false, depthWrite: false }));
halo.scale.set(1100, 1100, 1); halo.position.copy(moon.position).add(new THREE.Vector3(0, 0, -10)); scene.add(halo);
// Mountain ridges in layers, fading into the haze.
function ridgeTexture(seed, jag) {
  const c = document.createElement("canvas"); c.width = 2048; c.height = 256; const g = c.getContext("2d");
  let y = 140, s = seed; const r = () => ((s = (s * 9301 + 49297) % 233280) / 233280);
  g.beginPath(); g.moveTo(0, 256);
  for (let x = 0; x <= 2048; x += 16) { y = clamp(y + (r() - 0.5) * jag + (x % 512 < 256 ? -2 : 2), 30, 220); g.lineTo(x, y); }
  g.lineTo(2048, 256); g.closePath(); g.fillStyle = "#fff"; g.fill();
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}
for (const [z, w, hgt, col, seed, jag, y0] of [[-3000, 9000, 1100, 0x2a1b45, 7, 60, -80], [-2100, 6800, 700, 0x1d1433, 21, 46, -60], [-1300, 4600, 380, 0x130d22, 43, 34, -30]]) {
  const m = new THREE.Mesh(new THREE.PlaneGeometry(w, hgt), new THREE.MeshBasicMaterial({ color: col, alphaMap: ridgeTexture(seed, jag), transparent: true, depthWrite: false, fog: false }));
  m.position.set(0, y0 + hgt / 2, z); scene.add(m);
}
// Floor: worn stone tiles with a glowing rune circle at the centre.
function floorTextures() {
  const S = 1024, c = document.createElement("canvas"); c.width = c.height = S; const g = c.getContext("2d");
  g.fillStyle = "#24212f"; g.fillRect(0, 0, S, S);
  const T = 128;
  for (let y = 0; y < S; y += T) for (let x = 0; x < S; x += T) {
    const v = 30 + Math.floor(rand() * 16); g.fillStyle = `rgb(${v + 4},${v},${v + 12})`; g.fillRect(x + 3, y + 3, T - 6, T - 6);
    for (let i = 0; i < 40; i++) { g.fillStyle = `rgba(255,255,255,${rand() * 0.03})`; g.fillRect(x + rand() * T, y + rand() * T, 2 + rand() * 6, 2 + rand() * 6); }
    if (rand() < 0.25) { g.strokeStyle = "rgba(0,0,0,0.45)"; g.lineWidth = 2; g.beginPath(); let px = x + rand() * T, py = y + rand() * T; g.moveTo(px, py); for (let k = 0; k < 4; k++) { px += (rand() - 0.5) * 50; py += (rand() - 0.5) * 50; g.lineTo(px, py); } g.stroke(); }
  }
  const map = new THREE.CanvasTexture(c); map.colorSpace = THREE.SRGBColorSpace; map.wrapS = map.wrapT = THREE.RepeatWrapping; map.repeat.set(7, 4); map.anisotropy = 8;
  // The rune circle, drawn separately so it can glow.
  const e = document.createElement("canvas"); e.width = e.height = 1024; const q = e.getContext("2d");
  q.translate(512, 512); q.strokeStyle = "#fff"; q.fillStyle = "#fff";
  q.lineWidth = 7; q.beginPath(); q.arc(0, 0, 470, 0, Math.PI * 2); q.stroke();
  q.lineWidth = 3; q.beginPath(); q.arc(0, 0, 430, 0, Math.PI * 2); q.stroke();
  q.lineWidth = 4; q.beginPath(); q.arc(0, 0, 250, 0, Math.PI * 2); q.stroke();
  for (let i = 0; i < 24; i++) { q.save(); q.rotate((i / 24) * Math.PI * 2); q.fillRect(-3, -462, 6, 26); q.font = "bold 34px serif"; q.textAlign = "center"; q.fillText("ᚠᚢᚦᚨᚱᚲᚷᚹᚺᚾᛁᛃ"[i % 12], 0, -360); q.restore(); }
  q.lineWidth = 5; q.beginPath(); for (let i = 0; i <= 6; i++) { const a = (i / 6) * Math.PI * 2 - Math.PI / 2; const fn = i ? "lineTo" : "moveTo"; q[fn](Math.cos(a) * 250, Math.sin(a) * 250); } q.stroke();
  q.beginPath(); for (let i = 0; i <= 6; i++) { const a = (i / 6) * Math.PI * 2 + Math.PI / 6 - Math.PI / 2; const fn = i ? "lineTo" : "moveTo"; q[fn](Math.cos(a) * 250, Math.sin(a) * 250); } q.stroke();
  const emblem = new THREE.CanvasTexture(e); emblem.colorSpace = THREE.SRGBColorSpace;
  return { map, emblem };
}
const FT = floorTextures();
// A rain-slicked courtyard: a mirror just under a stone floor that lets some of it through, so lanterns,
// neon and the fighters reflect softly in the wet stone.
const mirror = new Reflector(new THREE.PlaneGeometry(1800, 1100), { textureWidth: 1024, textureHeight: 640, color: 0x4a4656, clipBias: 0.003 });
mirror.rotation.x = -Math.PI / 2; mirror.position.set(0, -0.3, -300); scene.add(mirror);
const floorMat = new THREE.MeshStandardMaterial({ map: FT.map, roughness: 0.68, metalness: 0.05, transparent: true, opacity: 0.87 });
const floor = new THREE.Mesh(new THREE.PlaneGeometry(1800, 1100), floorMat);
floor.rotation.x = -Math.PI / 2; floor.position.z = -300; floor.receiveShadow = true; scene.add(floor);
const runeMat = new THREE.MeshBasicMaterial({ map: FT.emblem, color: ACCENT.clone().multiplyScalar(0.4), transparent: true, opacity: 0.4, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
const rune = new THREE.Mesh(new THREE.CircleGeometry(150, 64), runeMat); rune.rotation.x = -Math.PI / 2; rune.position.y = 0.3; rune.scale.set(1.5, 0.72, 1); scene.add(rune);
// The temple behind the arena: steps, lacquered pillars, a beam and a two-tier roof with neon eaves.
const stoneMat = new THREE.MeshStandardMaterial({ color: 0x2c2838, roughness: 0.85 });
const lacquer = new THREE.MeshStandardMaterial({ color: 0x5a1820, roughness: 0.55, metalness: 0.1 });
const roofMat = new THREE.MeshStandardMaterial({ color: 0x141020, roughness: 0.7 });
const temple = new THREE.Group(); temple.position.set(0, 0, -560); temple.scale.setScalar(1.25); scene.add(temple);
const add = (geo, mat, x, y, z, parent = temple) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.castShadow = m.receiveShadow = true; parent.add(m); return m; };
for (let i = 0; i < 3; i++) add(new THREE.BoxGeometry(620 - i * 40, 10, 60 - i * 12), stoneMat, 0, 5 + i * 10, 40 - i * 14);
add(new THREE.BoxGeometry(560, 4, 90), stoneMat, 0, 32, -20);
for (const x of [-250, -150, -60, 60, 150, 250]) add(new THREE.CylinderGeometry(7, 8, 120, 16), lacquer, x, 92, -10);
add(new THREE.BoxGeometry(580, 12, 18), lacquer, 0, 156, -10);
add(new THREE.BoxGeometry(540, 70, 8), new THREE.MeshStandardMaterial({ color: 0x1b1424, roughness: 0.9 }), 0, 100, -50);
function roof(w, d, hgt, y) {
  const g = new THREE.CylinderGeometry(0.55, 1, 1, 4, 1); g.rotateY(Math.PI / 4); g.scale(w / Math.SQRT2 * 1.0, hgt, d / Math.SQRT2);
  const m = add(g, roofMat, 0, y, -20);
  const eave = new THREE.Mesh(new THREE.BoxGeometry(w * 0.99, 1.4, 1.4), glow(ACCENT, 0.9)); eave.position.set(0, y - hgt / 2 + 1, -20 + d / 2); temple.add(eave);
  return m;
}
roof(660, 150, 46, 186); add(new THREE.BoxGeometry(320, 40, 70), lacquer, 0, 222, -20); roof(420, 120, 42, 262);
const lanterns = [];
const lanternMat = glow(new THREE.Color(1, 0.17, 0.03), 1.1);
for (const x of [-200, -105, 0, 105, 200]) {
  const g = new THREE.Group(); g.position.set(x, 146, 6);
  const cord = new THREE.Mesh(new THREE.CylinderGeometry(0.4, 0.4, 14, 4), roofMat); cord.position.y = -2; g.add(cord);
  const body = new THREE.Mesh(new THREE.SphereGeometry(6, 16, 12), lanternMat); body.scale.set(1, 1.3, 1); body.position.y = -14; g.add(body);
  temple.add(g); lanterns.push({ g, ph: rand() * 6 });
}
// Gates framing the arena, stone lanterns and a blossom tree.
function gate(x, z, s, col) {
  const g = new THREE.Group(); g.position.set(x, 0, z); g.scale.setScalar(s); scene.add(g);
  for (const px of [-40, 40]) add(new THREE.CylinderGeometry(5, 6, 150, 14), lacquer, px, 75, 0, g);
  add(new THREE.BoxGeometry(124, 9, 10), lacquer, 0, 150, 0, g);
  add(new THREE.BoxGeometry(100, 6, 8), lacquer, 0, 126, 0, g);
  const line = new THREE.Mesh(new THREE.BoxGeometry(122, 1.2, 1.2), glow(col, 0.9)); line.position.set(0, 145, 5.5); g.add(line);
  return g;
}
gate(-270, -250, 1.15, new THREE.Color("#ff4d8d")); gate(270, -250, 1.15, ACCENT);
const windowMat = glow(new THREE.Color(1, 0.2, 0.04), 1);
for (const x of [-232, 232]) {
  const g = new THREE.Group(); g.position.set(x, 0, -190); scene.add(g);
  add(new THREE.BoxGeometry(18, 6, 18), stoneMat, 0, 3, 0, g); add(new THREE.CylinderGeometry(3.5, 4, 26, 8), stoneMat, 0, 19, 0, g);
  add(new THREE.BoxGeometry(16, 13, 16), stoneMat, 0, 38, 0, g); add(new THREE.BoxGeometry(10, 8, 17), windowMat, 0, 38, 0, g);
  const cap = new THREE.CylinderGeometry(0.2, 1, 1, 4); cap.rotateY(Math.PI / 4); cap.scale(18, 10, 18); add(cap, stoneMat, 0, 50, 0, g);
}
{
  const tree = new THREE.Group(); tree.position.set(360, 0, -470); scene.add(tree);
  const bark = new THREE.MeshStandardMaterial({ color: 0x2a1a20, roughness: 0.9 });
  add(new THREE.CylinderGeometry(6, 10, 120, 10), bark, 0, 60, 0, tree).rotation.z = 0.15;
  const blossom = new THREE.MeshStandardMaterial({ color: 0xff8ab8, emissive: 0x5a1030, emissiveIntensity: 0.5, roughness: 0.9, flatShading: true });
  for (let i = 0; i < 70; i++) { const a = rand() * Math.PI * 2, r = Math.sqrt(rand()) * 90; add(new THREE.IcosahedronGeometry(7 + rand() * 9, 1), blossom, Math.cos(a) * r - 15, 128 + Math.sin(a) * r * 0.45 + rand() * 30, (rand() - 0.5) * 70, tree); }
}
// Blossom petals drifting through the arena (slowly; nothing here flickers).
const PETALS = 140;
const petalGeo = new THREE.PlaneGeometry(2.2, 1.4);
const petals = new THREE.InstancedMesh(petalGeo, new THREE.MeshBasicMaterial({ color: new THREE.Color(0.95, 0.32, 0.55), side: THREE.DoubleSide, transparent: true, opacity: 0.8 }), PETALS);
const petalData = Array.from({ length: PETALS }, () => ({ x: (rand() - 0.5) * 900, y: rand() * 260, z: -300 + rand() * 330, s: 0.35 + rand() * 0.55, ph: rand() * 6, sp: 0.5 + rand() }));
scene.add(petals);
// Embers rising slowly from the lanterns' side of the courtyard (soft, steady glows; nothing blinks).
const EMBERS = 70;
const emberGeo = new THREE.BufferGeometry(), emberPos = new Float32Array(EMBERS * 3);
const emberData = Array.from({ length: EMBERS }, () => ({ x: (rand() - 0.5) * 760, y: rand() * 220, z: -420 + rand() * 380, sp: 6 + rand() * 10, ph: rand() * 6 }));
emberGeo.setAttribute("position", new THREE.BufferAttribute(emberPos, 3));
const emberMat = new THREE.PointsMaterial({ map: softDisc, color: new THREE.Color(1, 0.45, 0.12), size: 7, transparent: true, opacity: 0.7, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
const embers = new THREE.Points(emberGeo, emberMat); embers.frustumCulled = false; scene.add(embers);

// Four moods for the courtyard, one per fight: the light, sky, fog and glows all change together.
const MOODS = [
  { name: "Moonlit Court", hor: [0.22, 0.08, 0.22], mid: [0.07, 0.04, 0.17], top: [0.012, 0.012, 0.045], fog: 0x140c22, dens: 0.0009, sky: 0xa9a6ff, gnd: 0x2a1f30,
    rimL: 0x58c8ff, rimR: 0xff5fa2, warm: 0xff9a4a, moon: [0.78, 0.7, 0.6], halo: 0xb59aff, lantern: [1, 0.17, 0.03], petal: [0.95, 0.32, 0.55], ember: [1, 0.45, 0.12], stars: 0.6, mirror: 0x4a4656 },
  { name: "Ember Dusk", hor: [0.5, 0.16, 0.07], mid: [0.2, 0.06, 0.13], top: [0.035, 0.018, 0.06], fog: 0x26101a, dens: 0.001, sky: 0xffb08a, gnd: 0x2c1a1e,
    rimL: 0xff9a4a, rimR: 0xff4d8d, warm: 0xffa050, moon: [0.95, 0.5, 0.26], halo: 0xff7a3d, lantern: [1, 0.22, 0.02], petal: [1, 0.5, 0.25], ember: [1, 0.5, 0.1], stars: 0.25, mirror: 0x58423f },
  { name: "Jade Mist", hor: [0.06, 0.2, 0.2], mid: [0.03, 0.08, 0.11], top: [0.008, 0.018, 0.035], fog: 0x0c1a1e, dens: 0.0014, sky: 0x9affe0, gnd: 0x14201e,
    rimL: 0x36f2d0, rimR: 0x9a7bff, warm: 0x7affc8, moon: [0.68, 0.84, 0.78], halo: 0x7affd8, lantern: [0.15, 1, 0.55], petal: [0.45, 0.95, 0.6], ember: [0.3, 1, 0.7], stars: 0.45, mirror: 0x3e5452 },
  { name: "Blood Moon", hor: [0.3, 0.035, 0.05], mid: [0.1, 0.02, 0.05], top: [0.02, 0.005, 0.02], fog: 0x1a0710, dens: 0.0011, sky: 0xff9a9a, gnd: 0x200a10,
    rimL: 0xff3a3a, rimR: 0xff9a4a, warm: 0xff5030, moon: [0.85, 0.16, 0.1], halo: 0xff3030, lantern: [1, 0.08, 0.04], petal: [0.7, 0.08, 0.12], ember: [1, 0.18, 0.06], stars: 0.35, mirror: 0x4e363c },
];
let mood = MOODS[0];
function setMood(i) {
  const m = mood = MOODS[i % MOODS.length], C = (a) => new THREE.Color(a[0], a[1], a[2]);
  skyU.hor.value.copy(C(m.hor)); skyU.mid.value.copy(C(m.mid)); skyU.top.value.copy(C(m.top));
  scene.fog.color.set(m.fog); scene.fog.density = m.dens; scene.background = scene.fog.color;
  hemi.color.set(m.sky); hemi.groundColor.set(m.gnd);
  rimL.color.set(m.rimL); rimR.color.set(m.rimR); warm.color.set(m.warm);
  moon.material.color.copy(C(m.moon)); halo.material.color.set(m.halo);
  lanternMat.color.copy(C(m.lantern)).multiplyScalar(1.1); windowMat.color.copy(C(m.lantern));
  petals.material.color.copy(C(m.petal)); emberMat.color.copy(C(m.ember)); starsMat.opacity = m.stars;
  mirror.material.uniforms.color.value.set(m.mirror);
}
// A soft glow disc under each fighter, in their colour.
const discTex = softDisc;
// Overdrive aura: a soft column of light around a fighter, fading towards the top.
const auraTex = (() => {
  const c = document.createElement("canvas"); c.width = 4; c.height = 128; const g = c.getContext("2d");
  const r = g.createLinearGradient(0, 0, 0, 128); r.addColorStop(0, "rgba(255,255,255,0)"); r.addColorStop(0.6, "rgba(255,255,255,0.5)"); r.addColorStop(1, "rgba(255,255,255,1)");
  g.fillStyle = r; g.fillRect(0, 0, 4, 128); const t = new THREE.CanvasTexture(c); return t;
})();
const auraGeo = new THREE.CylinderGeometry(13, 17, 62, 28, 1, true); auraGeo.translate(0, 31, 0);

// ---- Characters and motions -----------------------------------------------------------------------------
const MOTIONS = {
  idleMma: "models/idle-mma", idleFight: "models/idle-fight", idleBox: "models/idle-box", idleOffensive: "models/idle-offensive", mutantIdle: "models/mutant-idle",
  walk: "models/walk", walkBack: "models/walk-back", crouch: "models/crouch", jump: "models/jump",
  jab: "models/jab", hook: "models/hook", uppercut: "models/uppercut", kick: "models/kick", roundhouse: "models/roundhouse", sweep: "models/sweep", flurry: "models/flurry",
  cast: "models/cast", cast2: "models/cast2", throw: "../rebound/models/throw", flyingKick: "models/flying-kick", hurricane: "models/hurricane", knee: "models/knee-combo",
  slam: "models/mutant-jump", mutantPunch: "models/mutant-punch",
  hitLight: "models/hit-light", hitMed: "models/hit-med", hitHead: "models/hit-head", hitBody: "models/hit-body", hitBody2: "models/hit-body2",
  stagger: "models/stagger", sweepFall: "models/sweep-fall", fly: "models/knockback", kipUp: "models/kip-up",
  block: "models/block", blockHit: "models/block-hit", dizzy: "models/dizzy", battlecry: "models/battlecry",
  victory: "../rebound/models/victory", taunt: "../rebound/models/taunt", defeated: "../rebound/models/defeated",
};
const assets = { models: {}, clips: {}, root: {} };
const plainName = (n) => n.replace(/^mixamorig\d*[:_]?/, "");
// Samples one component of a keyframe track at time t.
function sampler(times, values, stride, comp) {
  return (t) => {
    const n = times.length; if (!n) return 0;
    if (t <= times[0]) return values[comp];
    if (t >= times[n - 1]) return values[(n - 1) * stride + comp];
    let lo = 0, hi = n - 1;
    while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (times[mid] <= t) lo = mid; else hi = mid; }
    const a = (t - times[lo]) / (times[hi] - times[lo]);
    return values[lo * stride + comp] * (1 - a) + values[hi * stride + comp] * a;
  };
}
function prepareModel(fbx, def) {
  fbx.traverse((o) => {
    if (o.isBone) o.name = plainName(o.name);
    if (o.isMesh) { o.castShadow = true; o.frustumCulled = false; for (const m of [].concat(o.material)) if (m) { m.transparent = false; m.alphaTest = 0; m.depthWrite = true; } }
  });
  const box = new THREE.Box3().setFromObject(fbx), hgt = box.max.y - box.min.y;
  const hips = fbx.getObjectByName("Hips");
  fbx.userData = { scale: def.h / (hgt > 1 ? hgt : 180), hipsLocal: hips ? Math.abs(hips.position.y) || hips.position.length() : 0 };
  return fbx;
}
// Bone names lose their Mixamo prefix; the hips keep their height but not their travel (the game moves the
// fighters), and moves that carry the fighter keep a record of that travel to replay as root motion.
function prepareClip(clip, name) {
  clip.name = name;
  for (const t of clip.tracks) {
    const i = t.name.lastIndexOf("."), node = plainName(t.name.slice(0, i)), prop = t.name.slice(i + 1);
    t.name = node + "." + prop;
    if (node === "Hips" && prop === "position") {
      const v = t.values, z0 = v[2], copy = Float32Array.from(v, (x, k) => (k % 3 === 2 ? x - z0 : x));
      assets.root[name] = sampler(Float32Array.from(t.times), copy, 3, 2);
      assets.hipsY ??= v[1];
      for (let k = 3; k < v.length; k += 3) { v[k] = v[0]; v[k + 2] = v[2]; }
    }
  }
  return clip;
}
// The motions were recorded for a standard-sized figure; for fighters with longer or shorter legs the hips height
// is scaled so their feet stay on the floor.
let REF_HIPS = 0;
function clipsFor(base) {
  if (base.userData.clips) return base.userData.clips;
  const r = REF_HIPS && base.userData.hipsLocal ? base.userData.hipsLocal / REF_HIPS : 1, out = {};
  for (const [k, c] of Object.entries(assets.clips)) {
    if (Math.abs(r - 1) < 0.015) { out[k] = c; continue; }
    out[k] = new THREE.AnimationClip(k, c.duration, c.tracks.map((t) => {
      if (t.name !== "Hips.position") return t;
      const s = t.clone(); s.values = Float32Array.from(t.values, (v) => v * r); return s;
    }));
  }
  return (base.userData.clips = out);
}
let loadedCount = 0;
async function loadAssets(progress) {
  const loader = new FBXLoader();
  const jobs = [...Object.entries(MOTIONS).map(([k, f]) => ["clip", k, f]), ...ROSTER.map((d) => ["model", d.id, d.model])];
  // Motions first (they are small), then the fighters a few at a time.
  const run = async ([kind, k, f]) => {
    try {
      const fbx = await loader.loadAsync(`${f}.fbx`);
      if (kind === "model") assets.models[k] = prepareModel(fbx, byId[k]);
      else if (fbx.animations.length) assets.clips[k] = prepareClip(fbx.animations[0], k);
    } catch { /* missing: a stand-in or the idle pose covers it */ }
    progress(++loadedCount, jobs.length);
  };
  await Promise.all(jobs.filter((j) => j[0] === "clip").map(run));
  const models = jobs.filter((j) => j[0] === "model");
  for (let i = 0; i < models.length; i += 3) await Promise.all(models.slice(i, i + 3).map(run));
  REF_HIPS = assets.models.rook?.userData.hipsLocal || assets.hipsY || 100;
}
function standIn(color, hgt) {
  const g = new THREE.Group(), k = hgt / 52, mat = new THREE.MeshStandardMaterial({ color, roughness: 0.6 }), dark = new THREE.MeshStandardMaterial({ color: color.clone().multiplyScalar(0.55), roughness: 0.6 });
  const body = new THREE.Mesh(new THREE.CapsuleGeometry(8 * k, 20 * k, 4, 10), mat); body.position.y = 22 * k;
  const head = new THREE.Mesh(new THREE.SphereGeometry(6.5 * k, 14, 10), dark); head.position.y = 44 * k;
  g.add(body, head); g.traverse((o) => { if (o.isMesh) o.castShadow = true; });
  return g;
}

// ---- Fighters ----------------------------------------------------------------------------------------------
const tv = new THREE.Vector3();
class Fighter {
  constructor(def, side) {
    this.def = def; this.side = side; this.k = def.h / 52; this.root = new THREE.Group();
    const base = assets.models[def.id];
    if (base) {
      this.model = cloneSkinned(base); this.model.scale.setScalar(base.userData.scale);
      this.mixer = new THREE.AnimationMixer(this.model); this.clips = clipsFor(base);
      this.model.updateMatrixWorld(true);
      const hips = this.model.getObjectByName("Hips");
      const hw = hips ? hips.getWorldPosition(tv).y : 27 * this.k;
      // World units per recorded unit of travel: the hips' standing height over the motion's standing height.
      this.travel = REF_HIPS ? hw / REF_HIPS : 0.29 * this.k;
    } else { this.model = standIn(def.c, def.h); this.clips = {}; this.travel = 0.29 * this.k; }
    this.disc = new THREE.Mesh(new THREE.CircleGeometry(16 * this.k, 32), new THREE.MeshBasicMaterial({ map: discTex, color: def.c.clone().multiplyScalar(0.7), transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }));
    this.disc.rotation.x = -Math.PI / 2; this.disc.position.y = 0.5;
    this.aura = new THREE.Mesh(auraGeo, new THREE.MeshBasicMaterial({ map: auraTex, color: def.c.clone().multiplyScalar(0.9), transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false }));
    this.aura.scale.setScalar(this.k); this.aura.visible = false;
    this.root.add(this.model); scene.add(this.root, this.disc, this.aura);
    this.meter = 0; this.od = 0; this.guardAt = -9;
    this.actions = {}; this.cur = null; this.curName = ""; this.mode = "loop"; this.ct = 0; this.cs = 1;
    this.hpMax = def.hp || 100; this.reset(0, 1);
  }
  reset(x, face) {
    Object.assign(this, { x, y: 0, vy: 0, vx: 0, kx: 0, face, hp: this.hpMax, shownHp: this.hpMax, trailHp: this.hpMax, st: "free", t: 0, posture: "stand",
      move: null, hitDone: [], connected: false, projDone: false, buf: null, projCd: 0, combo: 0, juggles: 0, lastRoot: 0, ko: false, perfect: true, od: 0, guardAt: -9 });
    this.in = { dir: 0, down: false, block: false, jump: false };
    this.loop(this.def.idle, 1, 0);
  }
  act(name) {
    if (!this.mixer) return null;
    const clip = this.clips[name]; if (!clip) return null;
    return (this.actions[name] ??= this.mixer.clipAction(clip));
  }
  // A looping motion.
  loop(name, speed = 1, fade = 0.18) {
    const a = this.act(name) || this.act(this.def.idle) || this.act("idleMma");
    this.mode = "loop"; this.curName = name;
    if (!a) return;
    if (a !== this.cur) {
      a.reset(); a.setLoop(THREE.LoopRepeat, Infinity); a.enabled = true; a.setEffectiveWeight(1);
      if (this.cur && fade > 0) a.crossFadeFrom(this.cur, fade, false); else if (this.cur) this.cur.stop();
      a.play(); this.cur = a;
    }
    a.setEffectiveTimeScale(speed);
  }
  // A one-off motion whose time the game drives (so hits, hit-stop and root motion stay in step with it).
  once(name, from = 0, speed = 1, fade = 0.1) {
    this.mode = "once"; this.curName = name; this.ct = from; this.cs = speed;
    const a = this.act(name); this.cdur = a ? a.getClip().duration : 2;
    if (!a) return;
    if (a === this.cur) { a.time = from; return; }
    a.reset(); a.setLoop(THREE.LoopOnce, 1); a.clampWhenFinished = true; a.enabled = true; a.setEffectiveWeight(1); a.setEffectiveTimeScale(0);
    if (this.cur && fade > 0) a.crossFadeFrom(this.cur, fade, false); else if (this.cur) this.cur.stop();
    a.play(); a.time = from; this.cur = a;
  }
  animate(dt) {
    if (this.mode === "once" && this.cur) this.cur.time = Math.min(this.ct, this.cdur - 0.001);
    this.mixer?.update(dt);
  }
  rootAt(clip, t) { const s = assets.root[clip]; return s ? s(t) : 0; }
  get air() { return this.y > 4 || (this.st === "move" && this.move.airT && this.ct >= this.move.airT[0] && this.ct <= this.move.airT[1]) || this.st === "air"; }
  get crouching() { return this.st === "free" && (this.posture === "crouch" || this.posture === "cblock"); }
  get chestY() { return this.y + 31 * this.k; }
  dispose() { this.mixer?.stopAllAction(); this.root.removeFromParent(); this.disc.removeFromParent(); this.aura.removeFromParent(); }
}

// ---- Effects: sparks, rings, projectiles --------------------------------------------------------------------
const PUFFS = 260;
const puffMesh = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 8, 6), new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }), PUFFS);
puffMesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(PUFFS * 3), 3); puffMesh.frustumCulled = false; scene.add(puffMesh);
const dustMesh = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 8, 6), new THREE.MeshBasicMaterial({ color: 0x8a8098, transparent: true, opacity: 0.35, depthWrite: false }), 80);
dustMesh.frustumCulled = false; scene.add(dustMesh);
const puffs = [], dusts = [];
function burst(x, y, z, color, n = 14, sp = 90, size = 1) {
  for (let i = 0; i < n; i++) {
    if (puffs.length >= PUFFS) puffs.shift();
    const a = rand() * Math.PI * 2, b = (rand() - 0.3) * Math.PI;
    puffs.push({ x, y, z, vx: Math.cos(a) * Math.cos(b) * sp * (0.4 + rand()), vy: Math.sin(b) * sp * (0.4 + rand()), vz: Math.sin(a) * Math.cos(b) * sp * 0.5, life: 0.25 + rand() * 0.25, max: 0.5, s: (0.8 + rand() * 0.9) * size, c: color });
  }
}
function dust(x, n = 8, sp = 40) {
  for (let i = 0; i < n; i++) { if (dusts.length >= 80) dusts.shift(); dusts.push({ x: x + (rand() - 0.5) * 14, y: 1 + rand() * 3, z: (rand() - 0.5) * 12, vx: (rand() - 0.5) * sp * 2, vy: 10 + rand() * sp * 0.5, life: 0.6 + rand() * 0.4, max: 1, s: 2 + rand() * 3 }); }
}
// Impact stars: a short-lived glowing star sprite (small and quick; nothing flashes the screen).
const starTex = (() => {
  const c = document.createElement("canvas"); c.width = c.height = 128; const g = c.getContext("2d"); g.translate(64, 64);
  const r = g.createRadialGradient(0, 0, 0, 0, 0, 64); r.addColorStop(0, "rgba(255,255,255,1)"); r.addColorStop(0.25, "rgba(255,255,255,0.6)"); r.addColorStop(1, "rgba(255,255,255,0)");
  g.fillStyle = r; g.beginPath(); for (let i = 0; i < 16; i++) { const a = (i / 16) * Math.PI * 2, rr = i % 2 ? 18 : 62; g.lineTo(Math.cos(a) * rr, Math.sin(a) * rr); } g.closePath(); g.fill();
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
})();
const stars = [];
function impact(x, y, color, size = 1) {
  let s = stars.find((q) => q.life <= 0);
  if (!s) { s = { sp: new THREE.Sprite(new THREE.SpriteMaterial({ map: starTex, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false })) }; scene.add(s.sp); stars.push(s); }
  s.sp.material.color.copy(color).lerp(new THREE.Color(1, 1, 1), 0.35).multiplyScalar(1.1); s.sp.material.rotation = rand() * Math.PI;
  s.sp.position.set(x, y, 6); s.life = 0.16; s.max = 0.16; s.size = 16 * size; s.sp.visible = true;
}
const rings = [];
function ring(x, y, color, size = 1, flat = false) {
  let r = rings.find((q) => q.life <= 0);
  if (!r) { r = { m: new THREE.Mesh(new THREE.RingGeometry(0.8, 1, 48), new THREE.MeshBasicMaterial({ transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, side: THREE.DoubleSide })) }; scene.add(r.m); rings.push(r); }
  r.m.material.color.copy(color).multiplyScalar(0.9); r.m.position.set(x, y, flat ? 0 : 4); r.m.rotation.set(flat ? -Math.PI / 2 : 0, 0, 0);
  r.life = 0.45; r.max = 0.45; r.size = 34 * size; r.m.visible = true;
}
const shots = [];
const orbGeo = new THREE.SphereGeometry(5, 20, 14), coreGeo = new THREE.SphereGeometry(2.6, 12, 10);
const waveGeo = (() => { const g = new THREE.TorusGeometry(10, 2.4, 8, 24, Math.PI); g.rotateY(Math.PI / 2); return g; })();
function fireShot(f) {
  const wave = f.def.proj === "waveSlam" || f.move?.name === "bossSlam";
  const g = new THREE.Group();
  if (wave) { const m = new THREE.Mesh(waveGeo, glow(f.def.c, 1.4)); m.scale.set(1, 1.3, 1.6); g.add(m); }
  else { g.add(new THREE.Mesh(orbGeo, glow(f.def.c, 1.25)), new THREE.Mesh(coreGeo, glow(new THREE.Color(1, 1, 1), 1))); }
  const x = f.x + f.face * 16 * f.k, y = wave ? 0 : f.y + 33 * f.k;
  g.position.set(x, y, 0); scene.add(g);
  shots.push({ owner: f, x, y, vx: f.face * (wave ? 190 : 175), g, wave, dmg: wave ? 10 : 9, life: 3, ph: 0 });
  sfx.shot(); if (wave) { sfx.thud(); dust(f.x + f.face * 24, 14, 60); ring(f.x + f.face * 20, 0.5, f.def.c, 1.4, true); S.shake = Math.max(S.shake, 2); }
}
function killShot(s, popIt = true) { if (popIt) { burst(s.x, s.y + (s.wave ? 6 : 0), 0, s.owner.def.c, 16, 80); ring(s.x, s.y + (s.wave ? 8 : 0), s.owner.def.c, 0.6); } s.g.removeFromParent(); s.dead = true; }

// ---- Game state -----------------------------------------------------------------------------------------------
const S = {
  phase: "loading", sub: "", subT: 0, gt: 0, firstHit: false, demo: true, score: 0, wins: [0, 0], round: 1, time: ROUND_TIME, hitstop: 0, slow: 0, shake: 0,
  f: [], ai: [null, null], pick: 0, ladder: [], stage: 0, you: null, finisher: null, newBest: false, champion: false,
  // Two players: versus is on, player 2 fights as S.you2, and both pick a fighter in turn (picks, pickWho).
  versus: false, you2: null, picks: [], pickWho: 0,
};
let unlocked = !!store.get("goliath", false);

// ---- Combat ---------------------------------------------------------------------------------------------------
const other = (f) => (S.f[0] === f ? S.f[1] : S.f[0]);
const projMove = (f) => f.def.proj;
const dashMove = (f) => f.def.dash;
// What a button press means, from the stick direction at that moment.
function resolve(f, button) {
  if (f.st === "air" || (f.st === "move" && f.move.air)) return button === "special" ? null : "airKick";
  const { dir, down } = f.in;
  if (button === "punch") return down ? "uppercut" : dir > 0 ? "flurry" : dir < 0 ? (f.def.boss ? "bossPunch" : "hook") : "jab";
  if (button === "kick") return down ? "sweep" : dir > 0 ? "roundhouse" : "kick";
  if (button === "special") return dir > 0 && !down ? dashMove(f) : projMove(f);
  return null;
}
function press(f, button) {
  const name = resolve(f, button); if (!name) return;
  f.buf = { name, t: 0.24 };
}
function canStart(f, name) {
  const m = MOVES[name]; if (!m) return false;
  if (m.proj && !m.hits && (f.projCd > 0 || shots.some((s) => s.owner === f && !s.dead))) return false;
  if (f.st === "free") return !m.air;
  if (f.st === "air") return !!m.air && !f.airUsed;
  if (f.st === "move" && f.connected && f.ct >= (f.move.cancelAt ?? 99)) return (f.move.chain || []).includes(name) || !!m.special;
  if (f.st === "move" && f.connected && f.move.special === undefined && m.special && f.ct >= f.move.lastHit) return true;
  return false;
}
function startMove(f, name) {
  // A repeated jab becomes a hook, and a punch after the hook an uppercut: the classic three-hit string.
  if (f.st === "move" && name === "jab") name = f.move.name === "jab" ? (f.def.boss ? "bossPunch" : "hook") : f.move.name === "hook" || f.move.name === "bossPunch" ? "uppercut" : name;
  const m = MOVES[name];
  const wasAir = f.st === "air";
  f.st = "move"; f.move = m; f.t = 0; f.hitDone = (m.hits || []).map(() => false); f.connected = false; f.projDone = false;
  f.once(m.clip, m.from, m.spd * (f.def.speed > 1 ? f.def.speed : 1) * (f.od > 0 ? 1.15 : 1), 0.08); f.lastRoot = f.rootAt(m.clip, m.from);
  if (m.air) { f.airUsed = true; if (!wasAir) f.vy = Math.max(f.vy, 60); }
  if (m.proj && !m.hits) f.projCd = 0.9;
  sfx.swing(m.special || (m.hits && m.hits[0].dmg >= 10));
}
// Can o be hit right now?
function hittable(o) {
  if (["down", "getup", "ko", "sweep", "intro", "win", "lose"].includes(o.st)) return false;
  if (o.st === "fly") return o.ct >= 0.12 && o.ct <= 0.75 && o.juggles < 3;
  if (o.st === "dizzy") return !!S.finisher?.go;
  return true;
}
function blocks(o, lvl) {
  if (!(o.st === "free" || o.st === "block") || o.y > 1) return false;
  const p = o.posture;
  if (p === "block") return lvl !== "low";
  if (p === "cblock") return lvl === "mid" || lvl === "low";
  return false;
}
function tryHit(f, o, hit) {
  if (!hittable(o)) return false;
  const dx = (o.x - f.x) * f.face;
  if (dx < -6) return false;
  const reach = hit.reach * f.k + BODY * o.k + (S.finisher?.go && S.finisher.by === f ? 60 : 0);
  if (dx > reach) return false;
  if (hit.lvl === "low" && o.air) return false;
  if (hit.lvl === "high" && o.crouching) return false;
  if (blocks(o, hit.lvl)) { blocked(f, o, hit); return true; }
  landHit(f, o, hit);
  return true;
}
function contact(f, o, lvl) {
  const y = o.y + (lvl === "low" ? 8 : lvl === "mid" ? 30 : 42) * o.k;
  return [o.x - f.face * 6 * o.k, y];
}
function blocked(f, o, hit, ranged = false) {
  // A parry: blocking just as the hit arrives takes no damage and throws the attacker off balance.
  if (S.gt - o.guardAt < 0.18 && !(S.finisher?.go)) {
    o.st = "free"; o.kx = f.face * 30; o.meter = Math.min(100, o.meter + 18); o.guardAt = -9;
    const [x, y] = contact(f, o, hit.lvl);
    impact(x, y, new THREE.Color(1, 0.85, 0.4), 1.2); ring(x, y, new THREE.Color(1, 0.8, 0.3), 0.9); burst(x, y, 0, new THREE.Color(1, 0.85, 0.4), 12, 90, 0.8);
    sfx.parry(); S.hitstop = 0.14; f.connected = true;
    pop("PARRY!", o, new THREE.Color("#ffcf4d"), 1.25);
    if (!S.demo && o === S.you) addScore(250);
    if (!ranged) { f.st = "stagger"; f.t = 0; f.stun = 0.6; f.move = null; f.buf = null; f.once("stagger", 0.1, 1.25, 0.06); f.lastRoot = f.rootAt("stagger", f.ct); }
    return;
  }
  const chip = (hit.chip || 0) * hit.dmg * f.def.power * (f.od > 0 ? 2 : 1);
  o.hp = Math.max(o.hp > 1 ? 1 : 0, o.hp - chip); o.meter = Math.min(100, o.meter + 3);
  o.st = "block"; o.t = 0; o.stun = 0.14 + hit.dmg * 0.012; o.kx = f.face * (hit.push || 8) * 10;
  if (o.act("blockHit")) o.once("blockHit", 0.15, 1.8, 0.05);
  const [x, y] = contact(f, o, hit.lvl);
  impact(x, y, new THREE.Color(0.55, 0.75, 1), 0.7); burst(x, y, 0, new THREE.Color(0.6, 0.8, 1), 6, 60, 0.7);
  sfx.block(); S.hitstop = 0.05; f.connected = true;
}
function landHit(f, o, hit, mult = 1) {
  const juggle = o.st === "fly";
  // A counter hit: catching them while their own attack is still winding up.
  const counter = o.st === "move" && !!o.move?.hits && o.ct < o.move.hits[0].t && !S.finisher?.go;
  o.combo = ["hit", "stagger", "fly", "block"].includes(o.st) && o.st !== "block" ? o.combo + 1 : 1;
  const scale = Math.max(0.45, 1 - 0.1 * (o.combo - 1)) * (juggle ? 0.7 : 1);
  const dmg = (hit.dmg * f.def.power / o.def.def) * scale * mult * (counter ? 1.3 : 1) * (f.od > 0 ? 1.3 : 1);
  o.hp = Math.max(0, o.hp - dmg); o.perfect = false;
  f.connected = true;
  f.meter = Math.min(100, f.meter + dmg * (f.od > 0 ? 0 : 1.5)); o.meter = Math.min(100, o.meter + dmg * 0.9);
  const heavy = hit.dmg >= 10 || !!hit.knock || counter;
  S.hitstop = counter ? 0.13 : heavy ? 0.1 : 0.065; S.shake = Math.max(S.shake, heavy ? 2.2 : 0.9);
  const you = !S.demo && f === S.you;
  if (counter) { pop("COUNTER!", o, new THREE.Color("#ff8a3d"), 1.15); if (you) addScore(200); }
  if (!S.firstHit && S.sub === "fight") { S.firstHit = true; pop("FIRST HIT", f, f.def.c, 1); if (you) addScore(200); }
  const call = { 4: "Brutal!", 6: "Savage!", 9: "Unstoppable!" }[o.combo];
  if (call) { pop(call.toUpperCase(), o, new THREE.Color("#ffcf4d"), 1.3); sfx.say(call); if (you) addScore(100 * o.combo); }
  const [x, y] = contact(f, o, hit.lvl);
  impact(x, y, f.def.c, heavy ? 1.35 : 0.95); burst(x, y, 0, f.def.c, heavy ? 18 : 10, heavy ? 110 : 80); if (heavy) ring(x, y, f.def.c, 0.8);
  sfx.hit(heavy);
  if (o.combo >= 2) showCombo(f, o.combo);
  if (!S.demo && f === S.you) { addScore(dmg * 10); if (o.combo >= 3) addScore(15 * o.combo); }
  if (o.hp <= 0) { knockOut(f, o); return; }
  const knock = hit.knock || (o.air || juggle ? "fly" : null);
  if (knock === "fly") {
    if (juggle) o.juggles++; else o.juggles = 0;
    o.st = "fly"; o.t = 0; o.y = 0; o.vy = 0; o.once("fly", juggle ? 0.14 : 0.02, 1.15, 0.06); o.lastRoot = o.rootAt("fly", o.ct); o.face = -f.face;
  } else if (knock === "sweep") {
    o.st = "sweep"; o.t = 0; o.once("sweepFall", 0.85, 1.25, 0.06); o.lastRoot = o.rootAt("sweepFall", o.ct); o.face = -f.face;
  } else if (knock === "stagger") {
    o.st = "stagger"; o.t = 0; o.stun = 0.85; o.once("stagger", 0.1, 1.2, 0.06); o.lastRoot = o.rootAt("stagger", o.ct);
  } else {
    o.st = "hit"; o.t = 0; o.stun = hit.stun || 0.35; o.kx = f.face * (hit.push || 6) * 11;
    const name = hit.lvl === "mid" || hit.lvl === "low" ? (rand() < 0.5 ? "hitBody" : "hitBody2") : hit.dmg < 6 ? "hitLight" : hit.dmg < 10 ? "hitMed" : "hitHead";
    const a = o.act(name), dur = a ? a.getClip().duration : 1;
    o.once(name, 0, clamp(dur / (o.stun + 0.3), 0.8, 2.6), 0.05);
  }
  // Pinned against the wall, the attacker is pushed back instead.
  if (Math.abs(o.x) > XW - 6 && Math.sign(o.x) === f.face) f.kx = -f.face * (hit.push || 6) * 9;
}
function knockOut(f, o) {
  const w = S.f.indexOf(f);
  if (!S.finisher?.go) S.wins[w]++;
  o.ko = true;
  const decides = S.wins[w] >= 2;
  if (decides && S.sub === "fight") {
    // The fight is won: the loser is left dazed, and the winner may finish it.
    o.st = "dizzy"; o.t = 0; o.loop("dizzy", 1, 0.2); o.hp = 0;
    S.sub = "finish"; S.subT = 0; S.finisher = { by: f, on: o, go: false };
    S.slow = 0.6; sfx.ko(); sfx.say("Finish it!");
    const human = !S.demo && (f === S.you || f === S.you2), who = f === S.you ? 1 : 2;
    showBanner("FINISH IT!", !human ? "" : S.versus ? `Player ${who}: special for the showstopper` : TOUCH ? "Press Special for the showstopper" : "Press L (or →L, or Ⓨ) for the showstopper", "danger", 2.2);
    if (human) $("prompt").hidden = false, $("prompt").textContent = S.versus ? `PLAYER ${who} · SPECIAL` : TOUCH ? "PRESS SPECIAL" : "PRESS L";
    return;
  }
  o.st = "fly"; o.t = 0; o.once("fly", 0.02, 1.0, 0.06); o.lastRoot = o.rootAt("fly", o.ct); o.face = -f.face; o.juggles = 9;
  S.sub = S.finisher?.go ? "finishing" : "ko"; S.subT = 0; S.slow = S.finisher?.go ? 2.2 : 1.3;
  sfx.ko();
  if (!S.finisher?.go) { showBanner("K.O.", "", "danger", 2); sfx.say("K. O."); }
}
function doFinisher(f) {
  const fin = S.finisher; if (!fin || fin.go || fin.by !== f) return;
  const o = fin.on, m = MOVES[dashMove(f)], last = m.hits[m.hits.length - 1];
  fin.go = true; $("prompt").hidden = true; $("banner").hidden = true;
  // Line the winner up so the move lands, under a quick camera cut.
  const travel = (f.rootAt(m.clip, last.t) - f.rootAt(m.clip, m.from)) * f.travel;
  f.face = o.x >= f.x ? 1 : -1;
  f.x = clamp(o.x - f.face * (travel + last.reach * f.k * 0.55 + BODY * o.k), -XW, XW);
  f.st = "free"; startMove(f, m.name);
  S.sub = "finishing"; S.subT = 0; S.slow = 9; S.cut = true;
  sfx.say("Showstopper!");
}
function finishLanded(f, o) {
  if (S.finisher.landed) return; S.finisher.landed = true;
  burst(o.x, o.y + 30 * o.k, 0, f.def.c, 40, 170, 1.4); ring(o.x, 30 * o.k, f.def.c, 2.2); ring(o.x, 0.6, f.def.c, 3, true);
  S.shake = 3.5;
  if (!S.demo && f === S.you) { addScore(3000); pop("SHOWSTOPPER +3,000", o, new THREE.Color("#ffcf4d"), 1.4); }
  showBanner("SHOWSTOPPER!", f.def.name + " wins", "gold", 3.2);
}

// Overdrive: with a full meter, a burst of power that shoves the opponent back, then six seconds of
// harder, faster hits (and blocks that chip more).
const OD_TIME = 6;
function overdrive(f) {
  if (f.meter < 100 || f.od > 0 || f.st !== "free" || S.sub !== "fight") return false;
  const o = other(f);
  f.meter = 0; f.od = OD_TIME;
  const gap = Math.abs(o.x - f.x);
  if (gap < 70 && hittable(o) && o.st !== "fly") { o.kx = Math.sign(o.x - f.x || f.face) * 240; if (o.st === "free" || o.st === "block") { o.st = "hit"; o.t = 0; o.stun = 0.3; o.once("hitBody", 0, 1.6, 0.05); } }
  burst(f.x, 30 * f.k, 0, f.def.c, 30, 140, 1.2); ring(f.x, 30 * f.k, f.def.c, 1.6); ring(f.x, 0.6, f.def.c, 2.4, true);
  S.shake = Math.max(S.shake, 2); S.hitstop = 0.12; S.slow = Math.max(S.slow, 0.35);
  sfx.overdrive(); sfx.say("Overdrive!");
  pop("OVERDRIVE", f, f.def.c, 1.35);
  return true;
}

// ---- Fighter update -------------------------------------------------------------------------------------------
function stepFighter(f, o, dt) {
  f.t += dt; f.projCd -= dt; if (f.od > 0) f.od = Math.max(0, f.od - dt);
  if (f.buf && (f.buf.t -= dt) <= 0) f.buf = null;
  const want = o.x >= f.x ? 1 : -1;
  const control = S.sub === "fight" || (S.sub === "finish" && f === S.finisher?.by);
  if (!control) { f.in.dir = 0; f.in.down = false; f.in.block = false; f.in.jump = false; if (S.sub !== "finish") f.buf = null; }
  switch (f.st) {
    case "free": {
      f.face = want;
      if (f.buf && canStart(f, f.buf.name)) { const n = f.buf.name; f.buf = null; startMove(f, n); break; }
      if (f.in.jump && control) {
        f.in.jump = false; f.st = "air"; f.airUsed = false; f.vy = JUMPV; f.vx = f.in.dir * f.face * JUMPX * f.def.speed; f.once("jump", 0.74, 1.15, 0.08);
        break;
      }
      const p = f.in.block ? (f.in.down ? "cblock" : "block") : f.in.down ? "crouch" : f.in.dir ? "walk" : "stand";
      // The parry window opens as the guard goes up (not for guards tapped again straight after).
      if ((p === "block" || p === "cblock") && f.posture !== "block" && f.posture !== "cblock") { f.guardAt = S.gt - (f.lastGuard ?? -9) < 0.45 ? -9 : S.gt; f.lastGuard = S.gt; }
      f.posture = p;
      if (p === "walk") {
        const sp = (f.in.dir > 0 ? WALK : WALKB) * f.def.speed * (f.od > 0 ? 1.15 : 1);
        f.x += f.in.dir * f.face * sp * dt;
        f.loop(f.in.dir > 0 ? "walk" : "walkBack", clamp(sp / (f.in.dir > 0 ? 31 : 35) / f.k, 0.7, 2), 0.15);
      } else if (p === "block") f.loop("block", 1, 0.08);
      else if (p === "crouch" || p === "cblock") f.loop("crouch", 1, 0.1);
      else if (S.sub === "finish" && f === S.finisher?.by) f.loop(f.def.idle);
      else f.loop(f.def.idle);
      break;
    }
    case "air": {
      if (f.buf && canStart(f, f.buf.name)) { const n = f.buf.name; f.buf = null; startMove(f, n); }
      break;
    }
    case "move": {
      const m = f.move;
      if (m.root) { const r = f.rootAt(m.clip, f.ct); f.x += f.face * (r - f.lastRoot) * f.travel; f.lastRoot = r; }
      if (m.hits) m.hits.forEach((hit, i) => {
        if (f.hitDone[i]) return;
        if (f.ct >= hit.t && f.ct <= hit.t1 + 0.02) {
          if (tryHit(f, o, hit)) { f.hitDone[i] = true; if (S.finisher?.go && S.finisher.by === f && o.ko) finishLanded(f, o); }
        } else if (f.ct > hit.t1) f.hitDone[i] = true;
      });
      if (m.proj != null && !f.projDone && f.ct >= m.proj) { f.projDone = true; fireShot(f); }
      // Chains and special cancels, once a hit has connected.
      if (f.buf && f.connected && canStart(f, f.buf.name)) { const n = f.buf.name; f.buf = null; startMove(f, n); break; }
      if (m.air) { if (f.y <= 0 && f.t > 0.08) { land(f); break; } }
      else if (f.ct >= m.to) { f.st = "free"; f.move = null; f.loop(f.def.idle, 1, 0.16); }
      // A finisher that somehow missed still ends the fight.
      if (f.st !== "move" && S.finisher?.go && S.finisher.by === f && !S.finisher.landed) { landHit(f, o, { dmg: 99, lvl: "high", knock: "fly" }); finishLanded(f, o); }
      break;
    }
    case "hit": if (f.t >= f.stun) { f.st = "free"; f.combo = f.combo; f.loop(f.def.idle, 1, 0.15); } break;
    case "block": if (f.t >= f.stun) { f.st = "free"; } break;
    case "stagger": {
      const r = f.rootAt("stagger", f.ct); f.x += f.face * (r - f.lastRoot) * f.travel; f.lastRoot = r;
      if (f.t >= f.stun) { f.st = "free"; f.loop(f.def.idle, 1, 0.2); }
      break;
    }
    case "fly": {
      const boost = S.finisher?.go && f.ko ? 2.4 : 1;
      const r = f.rootAt("fly", f.ct); f.x += f.face * (r - f.lastRoot) * f.travel * boost; f.lastRoot = r;
      if (f.ct >= 0.95) { f.st = f.ko ? "ko" : "down"; f.t = 0; sfx.thud(); dust(f.x, 12, 50); S.shake = Math.max(S.shake, 1.2); }
      break;
    }
    case "sweep": {
      const r = f.rootAt("sweepFall", f.ct); f.x += f.face * (r - f.lastRoot) * f.travel; f.lastRoot = r;
      if (f.ct >= 1.5) { f.st = f.ko ? "ko" : "down"; f.t = 0; sfx.land(); dust(f.x, 10, 40); }
      break;
    }
    case "down": if (f.t >= 0.4) { f.st = "getup"; f.t = 0; f.combo = 0; f.once("kipUp", 0, 1.4, 0.15); } break;
    case "getup": if (f.ct >= 1.88) { f.st = "free"; f.loop(f.def.idle, 1, 0.2); } break;
    case "intro": if (f.mode === "once" && f.ct >= f.cdur - 0.05) { f.st = "free"; f.loop(f.def.idle, 1, 0.3); } break;
    case "win": if (f.mode === "once" && f.ct >= f.cdur - 0.05) { f.loop(f.def.idle, 1, 0.4); } break;
    default: break;
  }
  if (f.st !== "fly" && f.st !== "sweep" && f.st !== "ko" && f.st !== "down" && f.st !== "getup") f.combo = f.st === "hit" || f.st === "stagger" ? f.combo : 0;
  // Gravity for jumps (and jump kicks).
  if (f.st === "air" || (f.st === "move" && f.move.air) || f.y > 0) {
    if (f.st === "air" || (f.st === "move" && f.move.air)) { f.vy -= GRAV * dt; f.y += f.vy * dt; f.x += f.vx * dt; }
    else f.y = Math.max(0, f.y - 300 * dt);
    if (f.st === "air" && f.y <= 0) land(f);
  }
  f.x += f.kx * dt; f.kx *= Math.exp(-11 * dt);
  if (f.mode === "once") f.ct += dt * f.cs;
  if (f.st === "move" && f.move.air) f.ct = Math.min(f.ct, f.move.to);
  f.in.jump = false;
}
function land(f) {
  f.y = 0; f.vy = 0; f.vx = 0; f.st = "free"; f.move = null; f.loop(f.def.idle, 1, 0.1); sfx.land(); dust(f.x, 5, 25);
}
function separate(a, b) {
  const minSep = BODY * (a.k + b.k) * 1.05;
  let dx = b.x - a.x;
  if (Math.abs(dx) < minSep && !(a.st === "ko" || b.st === "ko")) {
    const s = Math.sign(dx) || (a.side === 0 ? 1 : -1), push = (minSep - Math.abs(dx)) / 2;
    a.x -= s * push; b.x += s * push;
  }
  for (const f of [a, b]) f.x = clamp(f.x, -XW, XW);
  dx = b.x - a.x;
  if (Math.abs(dx) < minSep) { if (Math.abs(a.x) >= XW) b.x = a.x + Math.sign(dx || -a.x) * minSep; else a.x = b.x - Math.sign(dx || 1) * minSep; }
  if (Math.abs(dx) > MAXSEP) { const over = (Math.abs(dx) - MAXSEP) / 2, s = Math.sign(dx); a.x += s * over; b.x -= s * over; }
}
function stepShots(dt) {
  for (const s of shots) {
    if (s.dead) continue;
    s.x += s.vx * dt; s.life -= dt; s.ph += dt; s.g.position.set(s.x, s.y + (s.wave ? 0 : Math.sin(s.ph * 18) * 0.6), 0); s.g.rotation.x += dt * 6;
    if (s.wave) { if (rand() < 0.5) dust(s.x, 1, 30); s.g.scale.setScalar(1 + 0.08 * Math.sin(s.ph * 20)); }
    else if (rand() < 0.8) burst(s.x - Math.sign(s.vx) * 5, s.y, 0, s.owner.def.c, 1, 15, 0.7);
    if (s.life <= 0 || Math.abs(s.x) > XW + 120) { killShot(s, false); continue; }
    // Two shots meeting cancel out.
    for (const t of shots) if (t !== s && !t.dead && t.owner !== s.owner && !t.wave && !s.wave && Math.abs(t.x - s.x) < 10) { killShot(s); killShot(t); sfx.pop(); break; }
    if (s.dead) continue;
    const o = other(s.owner);
    if (!hittable(o) || Math.abs(o.x - s.x) > BODY * o.k + 4) continue;
    if (s.wave) { if (o.air || o.y > 6) continue; }
    else { const top = o.y + (o.crouching ? 27 : 50) * o.k; if (s.y > top || s.y < o.y - 4) continue; }
    const hit = { dmg: s.dmg, lvl: s.wave ? "low" : "high", stun: 0.5, push: 14, chip: 0.15, knock: s.wave ? "sweep" : undefined };
    const f = s.owner, face = f.face; f.face = Math.sign(o.x - s.x) || face;
    if (blocks(o, hit.lvl)) blocked(f, o, hit, true); else landHit(f, o, hit);
    f.face = face; killShot(s); sfx.pop();
  }
  for (let i = shots.length - 1; i >= 0; i--) if (shots[i].dead) shots.splice(i, 1);
}

// ---- AI ---------------------------------------------------------------------------------------------------------
// d: 0 (gentle) .. 1 (fierce). Decisions come every `react` seconds; blocking and anti-air are chances, not certainties.
function makeAI(d) {
  return { d, react: lerp(0.34, 0.11, d), blockP: lerp(0.22, 0.72, d), aggr: lerp(0.45, 0.85, d), antiAir: lerp(0.15, 0.75, d), punish: lerp(0.25, 0.85, d), chainP: lerp(0.25, 0.8, d), projP: lerp(0.3, 0.55, d),
    t: 0.5, walk: 0, walkT: 0, guard: 0, guardLow: false, crouchT: 0 };
}
function threatOf(o) {
  if (o.st !== "move" || !o.move.hits) return null;
  const m = o.move, i = o.hitDone.findIndex((d) => !d);
  return i < 0 ? null : { hit: m.hits[i], eta: (m.hits[i].t - o.ct) / (m.spd || 1) };
}
function think(f, o, ai, dt) {
  const inp = f.in; ai.t -= dt; ai.walkT -= dt; ai.guard -= dt; ai.crouchT -= dt;
  const gap = Math.abs(o.x - f.x) - BODY * (f.k + o.k);
  inp.block = ai.guard > 0; inp.down = (ai.guard > 0 && ai.guardLow) || ai.crouchT > 0; inp.dir = ai.walkT > 0 ? ai.walk : 0;
  if (S.sub === "finish") { if (S.finisher?.by === f && S.subT > 1.2) doFinisher(f); return; }
  // Chain the next hit once one connects.
  if (f.st === "move" && f.connected && !f.buf && rand() < ai.chainP * dt * 8) {
    const next = f.move.name === "jab" ? "jab" : f.move.name === "hook" || f.move.name === "bossPunch" ? (rand() < 0.5 ? "jab" : "kick") : f.move.name === "kick" ? (rand() < 0.5 ? "roundhouse" : null) : f.move.name === "uppercut" && rand() < ai.chainP * 0.5 ? "special" : null;
    if (next === "special") { f.in.dir = 1; press(f, "special"); } else if (next) f.buf = { name: next, t: 0.3 };
  }
  if (ai.t > 0) return;
  if (f.meter >= 100 && gap < 90 && rand() < 0.25 + ai.d * 0.5 && overdrive(f)) return;
  ai.t = ai.react * (0.6 + rand() * 0.8);
  if (f.st !== "free" && f.st !== "block") return;
  // Incoming: an attack about to land, or a shot.
  const th = threatOf(o);
  if (th && th.eta < 0.45 && gap < th.hit.reach * o.k + 14) {
    if (rand() < ai.blockP) { ai.guard = 0.5 + th.eta; ai.guardLow = th.hit.lvl === "low"; inp.block = true; inp.down = ai.guardLow; inp.dir = 0; ai.walkT = 0; return; }
    if (th.hit.lvl === "high" && rand() < ai.blockP * 0.5) { ai.crouchT = 0.5; inp.down = true; return; }
  }
  const shot = shots.find((s) => !s.dead && s.owner === o && Math.sign(f.x - s.x) === Math.sign(s.vx) && Math.abs(f.x - s.x) < 170);
  if (shot) {
    const r = rand();
    if (shot.wave) { if (r < ai.blockP) { if (rand() < 0.5) inp.jump = true; else { ai.guard = 0.9; ai.guardLow = true; } return; } }
    else if (r < ai.blockP * 0.45) { ai.crouchT = 0.8; return; }
    else if (r < ai.blockP) { ai.guard = 0.8; ai.guardLow = false; return; }
    else if (r < ai.blockP + 0.15) { inp.jump = true; inp.dir = 1; return; }
  }
  if (ai.guard > 0) return;
  // Anti-air: an uppercut for anyone jumping in.
  if (o.air && o.st !== "fly" && gap < 46 && rand() < ai.antiAir) { inp.down = true; press(f, "punch"); inp.down = false; return; }
  // Punish a whiffed move, or someone getting up.
  if (o.st === "move" && o.ct > o.move.lastHit && !o.connected && gap < 34 && rand() < ai.punish) { f.buf = { name: pick(["uppercut", "jab", "sweep", "roundhouse"]), t: 0.3 }; return; }
  if (o.st === "down" || o.st === "getup" || o.st === "fly") { ai.walk = gap > 40 ? 1 : gap < 20 ? -1 : 0; ai.walkT = 0.4; return; }
  const r = rand();
  if (gap > 110) {
    if (r < ai.projP) press(f, "special");
    else if (r < ai.projP + 0.12) { inp.dir = 1; press(f, "special"); }
    else if (r < ai.projP + 0.2) { inp.jump = true; inp.dir = 1; }
    else { ai.walk = 1; ai.walkT = 0.5 + rand() * 0.5; }
  } else if (gap > 20) {
    if (r < 0.1) { inp.dir = 1; press(f, "special"); }
    else if (r < 0.18) press(f, "special");
    else if (r < 0.26) { inp.jump = true; inp.dir = 1; }
    else if (r < 0.32) { inp.dir = 1; press(f, "kick"); }
    else if (r < 0.32 + ai.aggr * 0.6) { ai.walk = 1; ai.walkT = 0.3 + rand() * 0.4; }
    else { ai.walk = -1; ai.walkT = 0.3; }
  } else {
    if (r < ai.aggr) {
      const q = rand();
      const name = q < 0.3 ? "jab" : q < 0.48 ? "kick" : q < 0.6 ? "sweep" : q < 0.7 ? "uppercut" : q < 0.82 ? (f.def.boss ? "bossPunch" : "hook") : q < 0.9 ? "flurry" : "roundhouse";
      f.buf = { name, t: 0.3 };
    } else if (r < ai.aggr + 0.12) { ai.guard = 0.4; ai.guardLow = rand() < 0.4; }
    else { ai.walk = -1; ai.walkT = 0.25; }
  }
}

// ---- Rounds and fights ------------------------------------------------------------------------------------------
function newFight(d0, d1, aiLevel) {
  for (const f of S.f) f.dispose();
  for (const s of shots) killShot(s, false); shots.length = 0;
  S.f = [new Fighter(d0, 0), new Fighter(d1, 1)];
  S.you = S.demo ? null : S.f[0];
  S.you2 = S.versus && !S.demo ? S.f[1] : null; // in versus, player 2 fights instead of the computer
  S.ai = [S.demo ? makeAI(0.55) : null, S.you2 ? null : makeAI(aiLevel)];
  S.wins = [0, 0]; S.round = 1; S.finisher = null;
  runeMat.color.copy(d1.c).lerp(ACCENT, 0.5).multiplyScalar(0.4);
  startRound(true);
}
function startRound(first) {
  const [a, b] = S.f;
  for (const s of shots) killShot(s, false); shots.length = 0;
  a.reset(-62, 1); b.reset(62, -1);
  S.firstHit = false; S.time = ROUND_TIME; S.finisher = null; S.slow = 0; S.cut = false; S.sub = first ? "intro" : "ready"; S.subT = 0; S.said = {}; S.lastWinner = undefined;
  // The opening: both fighters size each other up (longer when it follows the versus screen).
  S.introLen = S.demo ? 3.2 : 4.8;
  $("prompt").hidden = true;
  if (first) { a.st = b.st = "intro"; a.once("battlecry", 0.2, 1.1, 0); b.once(b.def.boss ? "battlecry" : "taunt", 0, 1, 0); }
  camSnap = true;
}
function step(dt) {
  S.subT += dt; S.gt += dt;
  const [a, b] = S.f;
  switch (S.sub) {
    case "intro": if (S.subT > S.introLen) { S.sub = "ready"; S.subT = 0; for (const f of S.f) if (f.st === "intro") { f.st = "free"; f.loop(f.def.idle, 1, 0.3); } } break;
    case "ready":
      if (!S.said.r) { S.said.r = true; showBanner(`ROUND ${S.round}`, S.demo ? "" : `${a.def.name}  vs  ${b.def.name}`, "", 1.25); sfx.say(`Round ${S.round}`); sfx.bell(); }
      if (S.subT > 1.35 && !S.said.f) { S.said.f = true; showBanner("FIGHT!", "", "danger", 0.8); sfx.say("Fight!"); }
      if (S.subT > 1.9) { S.sub = "fight"; S.subT = 0; }
      break;
    case "fight":
      S.time -= dt;
      if (S.time <= 0) { S.time = 0; timeOut(); }
      break;
    case "finish":
      if (S.subT > 5) { // Mercy: no finisher came, so the dazed fighter just falls.
        const o = S.finisher.on; S.finisher = null; $("prompt").hidden = true;
        o.st = "fly"; o.t = 0; o.once("fly", 0.3, 0.9, 0.2); o.lastRoot = o.rootAt("fly", o.ct); o.juggles = 9;
        S.sub = "ko"; S.subT = 0;
      }
      break;
    case "ko": case "finishing": case "timeout":
      if (S.subT > 2.3 && S.lastWinner != null) {
        const winner = S.f[S.lastWinner], loser = other(winner);
        if (!S.said.s) { S.said.s = true; if (!S.demo) roundScore(winner); }
        if (!S.said.w && (winner.st === "free" || winner.st === "block")) { S.said.w = true; winner.st = "win"; winner.once(rand() < 0.5 ? "victory" : "taunt", 0, 1, 0.3); }
        if (!S.said.l && S.sub === "timeout" && loser.st !== "ko") { S.said.l = true; loser.st = "lose"; loser.once("defeated", 0, 1, 0.3); }
      }
      if (S.subT > 5.2) endRound();
      break;
    default: break; // "post": the fight is over and a card is up
  }
  if (S.hitstop > 0) { S.hitstop -= dt; for (const f of S.f) f.animate(0); return; }
  if (S.ai[0]) think(a, b, S.ai[0], dt); else if (!S.demo && S.phase === "fight") humanInput(a, 0);
  if (S.ai[1]) think(b, a, S.ai[1], dt); else if (S.you2 && S.phase === "fight") humanInput(b, 1);
  stepFighter(a, b, dt); stepFighter(b, a, dt);
  separate(a, b);
  stepShots(dt);
  for (const f of S.f) f.animate(dt);
  // Who won the round, for the celebrations.
  if ((S.sub === "ko" || S.sub === "finishing") && S.lastWinner === undefined) S.lastWinner = a.ko ? 1 : 0;
}
function timeOut() {
  const [a, b] = S.f;
  const w = Math.abs(a.hp - b.hp) < 0.5 ? -1 : a.hp > b.hp ? 0 : 1;
  S.sub = "timeout"; S.subT = 0;
  if (w < 0) { showBanner("DRAW", "Time over", "", 2); sfx.say("Draw"); S.lastWinner = null; return; }
  S.wins[w]++; S.lastWinner = w; S.f[1 - w].ko = true;
  showBanner("TIME", `${S.f[w].def.name} wins the round`, "", 2); sfx.say("Time!");
}
function roundScore(winner) {
  if (winner !== S.you) return;
  const bonus = 500 + Math.round(winner.hp) * 10 + Math.round(S.time) * 10;
  addScore(bonus); pop(`ROUND +${fmt(bonus)}`, winner, ACCENT, 1.2);
  if (winner.perfect) { addScore(1500); showBanner("PERFECT", "+1,500", "gold", 1.8); sfx.say("Perfect!"); }
}
function endRound() {
  S.lastWinner = undefined;
  const decided = S.wins[0] >= 2 || S.wins[1] >= 2;
  if (!decided) { S.round++; startRound(false); return; }
  if (S.demo) { startDemo(); return; }
  S.sub = "post";
  if (S.versus) {
    const w = S.wins[0] >= 2 ? 0 : 1;
    S.phase = "over"; sfx.win(); sfx.say(`Player ${w + 1} wins`);
    showCard(`PLAYER ${w + 1} WINS`, `${S.f[w].def.name} beats ${S.f[1 - w].def.name}   ·   Rounds ${S.wins[w]}–${S.wins[1 - w]}`, "Space or Ⓐ for a rematch · Enter or Ⓑ for new fighters", "Rematch");
    return;
  }
  if (S.wins[0] >= 2) {
    addScore(1000 * (S.stage + 1));
    S.stage++;
    if (S.stage >= S.ladder.length) return champion();
    S.phase = "result"; sfx.win();
    showCard("VICTORY", `${S.you.def.name} beats ${S.f[1].def.name}   ·   Score ${fmt(S.score)}   ·   Fight ${S.stage} of ${S.ladder.length} cleared`, `Next: ${byId[S.ladder[S.stage]].name}${S.ladder[S.stage] === "goliath" ? " — the brute at the top" : ""}. Press Space`, "Next fight");
  } else {
    sfx.lose(); gameOver();
  }
}

// ---- Drawing the frame ------------------------------------------------------------------------------------------
const camPos = new THREE.Vector3(0, 40, 260), camLook = new THREE.Vector3(0, 26, 0);
let camSnap = true;
const m4 = new THREE.Matrix4(), qq = new THREE.Quaternion(), sc = new THREE.Vector3(), p3 = new THREE.Vector3(), eul = new THREE.Euler();
function syncWorld(dt, real, time) {
  // Fighters: place, face, glow disc.
  for (const f of S.f) {
    f.root.position.set(f.x, f.y, 0);
    const wantRot = S.phase === "select" ? 0.35 : f.face * Math.PI / 2;
    f.root.rotation.y += (wantRot - f.root.rotation.y) * (1 - Math.exp(-14 * real));
    // Full meter: the disc breathes slowly. Overdrive: a soft column of light rises around them.
    const full = f.meter >= 100 && S.phase !== "select";
    f.disc.position.x = f.x; f.disc.material.opacity = (0.45 + (full || f.od > 0 ? 0.25 + 0.12 * Math.sin(time * 2.4) : 0)) / (1 + f.y * 0.05);
    f.disc.scale.setScalar(f.od > 0 ? 1.5 : full ? 1.25 : 1);
    const want = f.od > 0 ? Math.min(1, f.od) * (0.12 + 0.03 * Math.sin(time * 2)) : 0;
    f.aura.material.opacity += (want - f.aura.material.opacity) * (1 - Math.exp(-6 * real));
    f.aura.visible = f.aura.material.opacity > 0.01;
    f.aura.position.set(f.x, f.y, 0); f.aura.rotation.y = time * 0.6;
  }
  // Camera.
  const [a, b] = S.f;
  let pos = tv.set(0, 40, 260), look = p3.set(0, 26, 0);
  if (S.phase === "select" && a) {
    const narrow = camera.aspect < 0.9; pos.set(a.x + (narrow ? 0 : 34), narrow ? 26 : 34, narrow ? 135 : 120); look.set(a.x + (narrow ? 0 : 34), narrow ? 6 : 28, 0);
  } else if (a && b) {
    const mid = (a.x + b.x) / 2, sep = Math.abs(a.x - b.x), dist = clamp(sep * 0.8 + 112, 150, 300);
    pos.set(mid, 30 + dist * 0.06, dist); look.set(mid, 27, 0);
    if (S.sub === "intro") {
      const half = (S.introLen || 3.2) / 2, t = S.subT, f = t < half ? a : b, side = t < half ? 1 : -1, u = Math.min(1, (t % half) / half);
      pos.set(f.x + side * (46 - u * 12), 30, 74 - u * 10); look.set(f.x, 32, 0);
    } else if (S.sub === "finish" && S.finisher) {
      const o = S.finisher.on; pos.set(lerp(mid, o.x, 0.4), 26, dist * 0.8); look.set(lerp(mid, o.x, 0.5), 30, 0);
    } else if (S.sub === "finishing" && S.finisher) {
      const o = S.finisher.on, t = S.subT; pos.set(mid - S.finisher.by.face * (20 + t * 10), 18 + t * 4, 110 + t * 22); look.set(lerp(mid, o.x, 0.4), 36, 0);
    } else if (S.sub === "ko") {
      const l = a.ko ? a : b; pos.set(lerp(mid, l.x, 0.5), 28, dist * 0.85); look.set(lerp(mid, l.x, 0.5), 22, 0);
    }
  }
  if (camSnap || S.cut) { camPos.copy(pos); camLook.copy(look); camSnap = false; S.cut = false; }
  else { const k = 1 - Math.exp(-(S.sub === "intro" ? 3 : 5) * real); camPos.lerp(pos, k); camLook.lerp(look, k); }
  S.shake = Math.max(0, S.shake - real * 7);
  camera.position.copy(camPos).add(tv.set((rand() - 0.5) * S.shake, (rand() - 0.5) * S.shake, 0));
  camera.lookAt(camLook);
  // Effects.
  for (let i = 0; i < PUFFS; i++) {
    const p = puffs[i];
    if (!p) { m4.makeScale(0, 0, 0); puffMesh.setMatrixAt(i, m4); continue; }
    p.life -= dt; p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt; p.vy -= 140 * dt; p.vx *= 0.96;
    const s = Math.max(0, p.life / p.max) * p.s;
    m4.compose(sc.set(p.x, Math.max(0.5, p.y), p.z), qq.identity(), tv.set(s, s, s)); puffMesh.setMatrixAt(i, m4); puffMesh.setColorAt(i, p.c);
  }
  for (let i = puffs.length - 1; i >= 0; i--) if (puffs[i].life <= 0) puffs.splice(i, 1);
  puffMesh.instanceMatrix.needsUpdate = true; if (puffMesh.instanceColor) puffMesh.instanceColor.needsUpdate = true;
  for (let i = 0; i < 80; i++) {
    const p = dusts[i];
    if (!p) { m4.makeScale(0, 0, 0); dustMesh.setMatrixAt(i, m4); continue; }
    p.life -= dt; p.x += p.vx * dt; p.y += p.vy * dt; p.vx *= 0.94; p.vy *= 0.94;
    const s = p.s * (1.6 - Math.max(0, p.life / p.max));
    m4.compose(sc.set(p.x, p.y, p.z), qq.identity(), tv.set(s, s * 0.7, s)); dustMesh.setMatrixAt(i, m4);
  }
  for (let i = dusts.length - 1; i >= 0; i--) if (dusts[i].life <= 0) dusts.splice(i, 1);
  dustMesh.instanceMatrix.needsUpdate = true;
  for (const s of stars) { if (s.life <= 0) { s.sp.visible = false; continue; } s.life -= real; const u = 1 - s.life / s.max; s.sp.scale.setScalar(s.size * (0.6 + u * 0.8)); s.sp.material.opacity = 1 - u; }
  for (const r of rings) { if (r.life <= 0) { r.m.visible = false; continue; } r.life -= real; const u = 1 - r.life / r.max; r.m.scale.setScalar(r.size * (0.2 + u)); r.m.material.opacity = (1 - u) * 0.8; if (r.m.rotation.x === 0) r.m.quaternion.copy(camera.quaternion); }
  // Stage life: lanterns sway, petals drift.
  for (const l of lanterns) l.g.rotation.z = Math.sin(time * 0.9 + l.ph) * 0.06;
  for (let i = 0; i < PETALS; i++) {
    const p = petalData[i];
    p.x += (18 + Math.sin(time * 0.3 + p.ph) * 10) * p.sp * real; p.y -= 9 * p.sp * real;
    if (p.y < 0) { p.y = 260; p.x = -450 + rand() * 300; }
    if (p.x > 460) p.x = -460;
    m4.compose(sc.set(p.x + Math.sin(time + p.ph) * 6, p.y, p.z), qq.setFromEuler(eul.set(time * p.sp + p.ph, time * 0.7 + p.ph, 0)), tv.set(p.s, p.s, p.s));
    petals.setMatrixAt(i, m4);
  }
  petals.instanceMatrix.needsUpdate = true;
  for (let i = 0; i < EMBERS; i++) {
    const e = emberData[i];
    e.y += e.sp * real; if (e.y > 240) { e.y = 0; e.x = (rand() - 0.5) * 760; }
    emberPos[i * 3] = e.x + Math.sin(time * 0.5 + e.ph) * 12; emberPos[i * 3 + 1] = e.y; emberPos[i * 3 + 2] = e.z;
  }
  emberGeo.attributes.position.needsUpdate = true;
  rune.material.opacity = 0.32 + 0.06 * Math.sin(time * 0.8);
}

// ---- HUD ------------------------------------------------------------------------------------------------------------
const marks = $("marks"), pops = [];
function toScreen(x, y, z) {
  p3.set(x, y, z).project(camera); if (p3.z > 1) return null;
  return [(p3.x * 0.5 + 0.5) * innerWidth, (-p3.y * 0.5 + 0.5) * innerHeight];
}
function pop(text, at, color, size = 1) {
  const el = document.createElement("div"); el.className = "pop"; el.textContent = text;
  el.style.color = css(color); el.style.fontSize = 18 * size + "px"; marks.append(el);
  pops.push({ el, x: at.x, y: (at.y || 0) + (at.k || 1) * 44 + 6, z: 0, life: 1.4 });
}
function addScore(n) { if (!S.versus) S.score += n; } // two players fight for the win, not for a score
const comboT = [0, 0];
function showCombo(f, n) {
  const i = S.f.indexOf(f), el = $("combo" + i);
  el.innerHTML = `${n} HITS<small>COMBO</small>`; el.style.color = css(f.def.c); el.classList.add("show"); comboT[i] = 1.2;
}
let hudKey = "";
function syncHud(dt) {
  const fighting = S.phase === "fight" && !S.demo;
  $("hud").hidden = !(S.phase === "fight" || S.phase === "paused" || S.phase === "result" || S.phase === "over") || S.demo;
  $("sound").hidden = S.phase === "loading";
  if (S.f.length === 2 && !$("hud").hidden) {
    const key = [S.f[0].def.id, S.f[1].def.id, S.wins.join(), S.stage, S.demo, S.versus].join("|");
    if (key !== hudKey) {
      hudKey = key;
      for (let i = 0; i < 2; i++) {
        const f = S.f[i];
        $("name" + i).textContent = f.def.name; $("name" + i).style.color = css(f.def.c);
        $("tag" + i).textContent = S.versus ? `P${i + 1}` : i === 0 ? "YOU" : "CPU";
        $("medals" + i).innerHTML = [0, 1].map((k) => `<i class="${S.wins[i] > k ? "on" : ""}"></i>`).join("");
      }
      $("fightno").textContent = S.ladder.length ? `FIGHT ${Math.min(S.stage + 1, S.ladder.length)} OF ${S.ladder.length}` : "";
    }
    for (let i = 0; i < 2; i++) {
      const f = S.f[i], frac = f.hp / f.hpMax;
      f.trailHp = f.trailHp > f.hp ? Math.max(f.hp, f.trailHp - f.hpMax * 0.35 * dt) : f.hp;
      $("fill" + i).style.width = frac * 100 + "%"; $("trail" + i).style.width = (f.trailHp / f.hpMax) * 100 + "%";
      $("fill" + i).className = "fill" + (frac < 0.25 ? " low" : frac < 0.5 ? " mid" : "");
      // The Overdrive meter: fills, then reads READY; during Overdrive it drains with the time left.
      const mfrac = f.od > 0 ? f.od / OD_TIME : f.meter / 100, el = $("meter" + i);
      el.style.width = mfrac * 100 + "%"; el.style.background = css(f.def.c);
      const label = f.od > 0 ? "OVERDRIVE" : f.meter >= 100 ? (i === 0 ? "READY · U" : S.versus ? "READY · ;" : "READY") : "";
      if ($("mlabel" + i).textContent !== label) $("mlabel" + i).textContent = label;
      if (f.meter >= 100 && !f.wasFull && (i === 0 || S.versus) && S.sub === "fight") sfx.ready();
      f.wasFull = f.meter >= 100;
    }
    const t = Math.ceil(S.time); $("timer").textContent = t; $("timer").classList.toggle("low", t <= 10);
    $("score").textContent = S.versus ? "" : fmt(S.score);
  }
  for (let i = 0; i < 2; i++) if (comboT[i] > 0 && (comboT[i] -= dt) <= 0) $("combo" + i).classList.remove("show");
  for (const p of pops) {
    p.life -= dt; p.y += 26 * dt;
    const s = toScreen(p.x, p.y, p.z);
    if (!s || p.life <= 0) { p.el.hidden = true; continue; }
    p.el.hidden = false; p.el.style.left = s[0] + "px"; p.el.style.top = s[1] + "px"; p.el.style.opacity = clamp(p.life * 1.8, 0, 1);
  }
  for (let i = pops.length - 1; i >= 0; i--) if (pops[i].life <= 0) { pops[i].el.remove(); pops.splice(i, 1); }
  void fighting;
}
let bannerTimer = 0;
function showBanner(title, line, kind, time) {
  const b = $("banner"), t = $("banner-title");
  t.textContent = title; $("banner-line").textContent = line || "";
  b.classList.toggle("danger", kind === "danger"); b.classList.toggle("gold", kind === "gold");
  t.style.animation = "none"; void t.offsetWidth; t.style.animation = "";
  b.hidden = false; bannerTimer = time;
}
function syncSound() { $("sound").textContent = sfx.muted ? "Sound off · M" : "Sound on · M"; }

// ---- Screens: title, select, versus, results ----------------------------------------------------------------------
function showCard(title, line, hint, button) {
  const home = title === "SHOWDOWN"; $("logo").toggleAttribute("hidden", !home); $("card-title").hidden = home;
  $("card-title").textContent = title; $("card-line").textContent = line; $("card-hint").textContent = hint;
  $("card-button").textContent = button; $("card").hidden = false;
  $("card-keys").hidden = !(home || S.phase === "paused");
}
function startDemo() {
  S.demo = true; S.phase = "title"; S.ladder = [];
  const pool = ROSTER.filter((d) => !d.boss), [d0, d1] = shuffle([...pool]);
  setMood(Math.floor(rand() * 3));
  newFight(d0, d1, 0.55);
}
function playable() { return ROSTER.filter((d) => !d.boss || unlocked); }
function openSelect() {
  sfx.ensure();
  S.phase = "select"; S.demo = false; $("card").hidden = true; $("select").hidden = false; $("banner").hidden = true;
  S.pickWho = 0; S.picks = [];
  $("select").querySelector("h2").textContent = S.versus ? "PLAYER 1 · CHOOSE YOUR FIGHTER" : "CHOOSE YOUR FIGHTER";
  for (const s of shots) killShot(s, false); shots.length = 0;
  const list = $("roster"); list.innerHTML = "";
  ROSTER.forEach((d, i) => {
    const locked = d.boss && !unlocked, el = document.createElement("div");
    el.className = "pick" + (locked ? " locked" : ""); el.style.color = d.color;
    el.innerHTML = `<div class="em" style="background:${d.color}">${locked ? "?" : d.name[0]}</div><b>${locked ? "???" : d.name}</b><small>${locked ? "Beat the ladder" : d.style}</small>`;
    el.addEventListener("click", () => { if (locked) return; if (S.pick === i) confirmPick(); else choose(i); });
    list.append(el);
  });
  choose(clamp(S.pick, 0, ROSTER.length - 1), true);
}
function choose(i, quiet) {
  const d = ROSTER[i]; if (d.boss && !unlocked) return;
  S.pick = i; if (!quiet) sfx.select();
  [...$("roster").children].forEach((el, k) => el.classList.toggle("on", k === i));
  $("info").style.color = d.color; $("info-name").textContent = d.name; $("info-style").textContent = d.style; $("info-bio").textContent = d.bio;
  $("st-speed").style.width = ((d.speed - 0.8) / 0.35) * 100 + "%"; $("st-power").style.width = ((d.power - 0.8) / 0.45) * 100 + "%"; $("st-def").style.width = ((d.def - 0.8) / 0.4) * 100 + "%";
  for (const id of ["st-speed", "st-power", "st-def"]) $(id).style.background = d.color;
  $("info-specials").innerHTML = `<b>L</b><span>${SPECIAL_NAMES[d.proj]}</span><b>→ L</b><span>${SPECIAL_NAMES[d.dash]}</span>`;
  // The fighter, large, in the courtyard.
  for (const f of S.f) f.dispose();
  const f = new Fighter(d, 0); f.x = -30; S.f = [f]; f.st = "intro"; f.once("battlecry", 0.25, 1.1, 0);
  camSnap = true;
}
function confirmPick() {
  const d = ROSTER[S.pick]; if (d.boss && !unlocked) return;
  sfx.confirm(); sfx.say(d.name);
  if (S.versus) {
    // Player 1 picks, then player 2; then straight to the fight.
    S.picks[S.pickWho] = S.pick;
    if (S.pickWho === 0) { S.pickWho = 1; $("select").querySelector("h2").textContent = "PLAYER 2 · CHOOSE YOUR FIGHTER"; return; }
    $("select").hidden = true; startVersus(); return;
  }
  $("select").hidden = true;
  const rivals = shuffle(ROSTER.filter((r) => r.id !== d.id && !r.boss).map((r) => r.id));
  // Six fights: the five rivals, then Goliath (or, playing as Goliath, all six of the others).
  S.ladder = d.id === "goliath" ? shuffle(ROSTER.filter((r) => !r.boss).map((r) => r.id)) : [...rivals, "goliath"];
  S.stage = 0; S.score = 0; S.newBest = false; S.champion = false;
  nextFight();
}
function nextFight() {
  const me = ROSTER[S.pick], foe = byId[S.ladder[S.stage]];
  S.demo = false; S.phase = "versus"; S.phaseT = 0; $("card").hidden = true; hudKey = "";
  $("vs-l").innerHTML = `${me.name}<small>${me.style}</small>`; $("vs-l").style.color = me.color;
  $("vs-r").innerHTML = `${foe.name}<small>${foe.style}</small>`; $("vs-r").style.color = foe.color;
  setMood(foe.boss ? 3 : S.stage % 3);
  $("vs-at").textContent = `FIGHT ${S.stage + 1} OF ${S.ladder.length}  ·  ${mood.name.toUpperCase()}${foe.boss ? "  ·  FINAL" : ""}`;
  $("vs").hidden = false;
  // Rivals get tougher up the ladder.
  const level = foe.boss ? 0.85 : clamp(0.18 + S.stage * 0.13, 0, 0.8);
  newFight(me, foe, level);
  sfx.say(`${me.name}. Versus. ${foe.name}`);
}
/** A two-player fight between the fighters the players picked, in a random courtyard mood. */
function startVersus() {
  const me = ROSTER[S.picks[0]], foe = ROSTER[S.picks[1]];
  S.demo = false; S.phase = "versus"; S.phaseT = 0; S.ladder = []; S.stage = 0; S.score = 0; S.champion = false;
  $("card").hidden = true; $("card").classList.remove("new-best"); hudKey = "";
  $("vs-l").innerHTML = `${me.name}<small>Player 1</small>`; $("vs-l").style.color = me.color;
  $("vs-r").innerHTML = `${foe.name}<small>Player 2</small>`; $("vs-r").style.color = foe.color;
  setMood(Math.floor(rand() * 3));
  $("vs-at").textContent = `2 PLAYERS  ·  ${mood.name.toUpperCase()}`;
  $("vs").hidden = false;
  newFight(me, foe, 0);
  sfx.say(`${me.name}. Versus. ${foe.name}`);
}
function champion() {
  S.phase = "over"; S.champion = true; sfx.win();
  if (!unlocked) { unlocked = true; store.set("goliath", true); }
  const score = Math.round(S.score);
  if (score > best) { best = score; S.newBest = true; store.set("best", best); }
  tell({ type: "score", score });
  showCard("CHAMPION!", `${S.newBest ? "New best!   ·   " : ""}${S.you.def.name} conquered the ladder   ·   Score ${fmt(score)}   ·   Best ${fmt(best)}`, "Goliath is now playable. Press Space to choose a fighter", "Play again");
  $("card").classList.toggle("new-best", S.newBest);
  sfx.say("Champion!");
}
function gameOver() {
  const score = Math.round(S.score);
  if (score > best) { best = score; S.newBest = true; store.set("best", best); }
  tell({ type: "score", score });
  S.phase = "over";
  showCard("DEFEATED", `${S.newBest ? "New best!   ·   " : ""}Score ${fmt(score)}   ·   Fell at fight ${S.stage + 1} of ${S.ladder.length}   ·   Best ${fmt(best)}`, "Press Space to continue (score resets) · Enter to pick a new fighter", "Continue");
  $("card").classList.toggle("new-best", S.newBest);
}
function continueRun() { S.score = 0; S.newBest = false; $("card").classList.remove("new-best"); nextFight(); }
function pause() {
  if (S.demo || S.phase !== "fight") return;
  S.phase = "paused"; for (const h of held) for (const k in h) h[k] = false; sfx.hush();
  showCard("Paused", `Score ${fmt(S.score)}   ·   ${S.f[0].def.name} vs ${S.f[1].def.name}   ·   Round ${S.round}`, "Press P or Space to carry on", "Resume");
}
function resume() { if (S.phase !== "paused") return; S.phase = "fight"; $("card").hidden = true; canvas.focus(); }
function primary() {
  if (S.phase === "loading") return;
  if (S.phase === "title") openSelect();
  else if (S.phase === "select") confirmPick();
  else if (S.phase === "paused") resume();
  else if (S.phase === "result") nextFight();
  else if (S.phase === "over") { if (S.versus) startVersus(); else if (S.champion) { $("card").hidden = true; openSelect(); } else continueRun(); }
}
/** Turns two-player versus on or off (on the title screen): Ⓐ on a second controller, or 2 and 1 on the keyboard. */
function setVersus(on) {
  if (S.versus === on) return;
  S.versus = on; sfx.select();
  $("card-hint").textContent = on ? "2 players, versus · Press Space or Ⓐ to choose fighters · 1 (or Ⓑ on controller 2) for one player"
    : "Press Space to choose your fighter · 2 players: Ⓐ on a second controller, or press 2";
}
$("card-button").addEventListener("click", primary);

// ---- Input: keyboard and controllers ----------------------------------------------------------------------------
// One player: W A S D or the arrows, J K L (or Z X C), Space or Shift to block, U or V for Overdrive.
// Versus: player 1 keeps W A S D with J K L, Space and U; player 2 has the arrows with , . / to punch, kick and
// special, ' to block and ; for Overdrive. Controllers: the first is player 1, the second player 2.
const held = [{}, {}]; // keyboard directions and block, per player
const DIRS = { a: "left", arrowleft: "left", d: "right", arrowright: "right", w: "up", arrowup: "up", s: "down", arrowdown: "down", " ": "block", shift: "block" };
const BUTTONS = { j: "punch", z: "punch", k: "kick", x: "kick", l: "special", c: "special" };
const DIRS2 = { arrowleft: "left", arrowright: "right", arrowup: "up", arrowdown: "down", "'": "block" };
const BUTTONS2 = { ",": "punch", ".": "kick", "/": "special" };
const ARROWS = new Set(["arrowleft", "arrowright", "arrowup", "arrowdown"]);
const blankPad = () => ({ left: false, right: false, up: false, down: false, block: false });
let padState = [blankPad(), blankPad()];
const fighterOf = (i) => (i === 0 ? S.you : S.you2);
function humanInput(f, i) {
  const pad = padState[i], keys = held[i];
  const x = (keys.right || pad.right ? 1 : 0) - (keys.left || pad.left ? 1 : 0);
  f.in.dir = x * f.face; f.in.down = !!(keys.down || pad.down); f.in.block = !!(keys.block || pad.block);
}
function playerPress(i, button) {
  const f = fighterOf(i); if (!f) return;
  if (S.sub === "finish" && S.finisher?.by === f && button === "special") { doFinisher(f); return; }
  humanInput(f, i); press(f, button);
}
function stepPick(dir) {
  const list = playable(), at = list.indexOf(ROSTER[S.pick]);
  choose(ROSTER.indexOf(list[(at + dir + list.length) % list.length]));
}
addEventListener("keydown", (e) => {
  const key = e.key.toLowerCase();
  if (["arrowleft", "arrowright", "arrowup", "arrowdown", " ", "'", "/"].includes(key)) e.preventDefault();
  if (key === "escape") { tell({ type: "back" }); return; }
  if (key === "m") { sfx.ensure(); sfx.toggle(); syncSound(); return; }
  sfx.ensure();
  if (S.phase === "title" && (key === "1" || key === "2")) { setVersus(key === "2"); return; }
  if (S.phase === "select") {
    if (key === "arrowleft" || key === "a") stepPick(-1);
    else if (key === "arrowright" || key === "d") stepPick(1);
    else if (key === " " || key === "enter" || key === "j") confirmPick();
    return;
  }
  if (S.phase === "over" && key === "enter" && (S.versus || !S.champion)) { $("card").hidden = true; openSelect(); return; }
  if (["title", "paused", "result", "over"].includes(S.phase)) { if (key === " " || key === "enter" || (key === "p" && S.phase === "paused")) primary(); return; }
  if (key === "p") { pause(); return; }
  if (S.phase !== "fight" || !S.you) return;
  // In versus the arrows and , . / ' ; belong to player 2.
  const two = S.versus && S.you2 && (ARROWS.has(key) || DIRS2[key] || BUTTONS2[key] || key === ";");
  const i = two ? 1 : 0, dirs = two ? DIRS2 : DIRS, buttons = two ? BUTTONS2 : BUTTONS;
  const dir = dirs[key];
  if (dir) {
    if (dir === "up" && !held[i].up && !e.repeat) fighterOf(i).in.jump = true;
    held[i][dir] = true;
  }
  if (buttons[key] && !e.repeat) playerPress(i, buttons[key]);
  if (!e.repeat && (two ? key === ";" : key === "u" || key === "v")) overdrive(fighterOf(i));
});
addEventListener("keyup", (e) => {
  const key = e.key.toLowerCase();
  if (S.versus && (ARROWS.has(key) || DIRS2[key])) { held[1][DIRS2[key]] = false; return; }
  if (DIRS[key]) held[0][DIRS[key]] = false;
});
// Controllers (standard layout): X punch, A kick, Y special, B or a bumper or left trigger block, right trigger
// Overdrive, Start pause. On the menus Ⓐ goes on and Ⓑ goes back; a second controller's Ⓐ on the title screen
// starts two-player versus.
const pads = createPads(2);
function pollPad() {
  const states = pads();
  padState = states.map((s) => ({ left: !!s.held.left, right: !!s.held.right, up: !!s.held.up, down: !!s.held.down, block: !!(s.held.b || s.held.l1 || s.held.r1 || s.held.l2) }));
  for (let i = 0; i < states.length; i++) {
    const p = states[i].pressed;
    if (S.phase === "title") {
      if (i === 1 && (p("a") || p("start"))) { setVersus(true); continue; }
      if (i === 1 && p("b")) { setVersus(false); continue; }
      if (i === 0 && p("b")) { tell({ type: "back" }); return; }
    }
    if (S.phase === "select") {
      if (p("left")) stepPick(-1);
      if (p("right")) stepPick(1);
      if (p("a") || p("start")) { confirmPick(); return; }
      continue;
    }
    if (S.phase === "fight") {
      if (p("start")) { pause(); return; }
      const f = fighterOf(i);
      if (!f || (i === 1 && !S.versus)) continue;
      if (p("up")) f.in.jump = true;
      if (p("x")) playerPress(i, "punch");
      if (p("a")) playerPress(i, "kick");
      if (p("y")) playerPress(i, "special");
      if (p("r2")) overdrive(f);
      continue;
    }
    if (p("a") || p("start")) { primary(); return; }
    if (p("b")) {
      if (S.phase === "paused") { tell({ type: "back" }); return; }
      if (S.phase === "over") { $("card").hidden = true; openSelect(); return; }
    }
  }
}
canvas.addEventListener("pointerdown", () => { canvas.focus(); sfx.ensure(); if (S.phase === "title") openSelect(); });
canvas.addEventListener("contextmenu", (e) => e.preventDefault());
if (TOUCH) document.querySelector("#select .help").textContent = "Tap a fighter to look, tap again to fight";
$("leave").addEventListener("click", () => tell({ type: "back" }));
let upWas = false;
touchControls({
  phase: () => S.phase === "fight" ? "play" : S.phase === "title" ? "ready" : "", pause, back: () => tell({ type: "back" }), wide: true,
  help: [["Left thumb", "Walk, crouch and jump"], ["Punch, Kick", "Tap in a row for a chain. Down + Punch is an uppercut, down + Kick a sweep"], ["Special", "An energy shot; with forward, a dash attack"], ["Block", "Hold. Add down to block sweeps"], ["Overdrive", "Lights up when your meter is full"]],
  stick: (x, y) => { const h = held[0], up = y < -0.6; h.left = x < -0.4; h.right = x > 0.4; h.down = y > 0.5; h.up = up; if (up && !upWas && S.phase === "fight" && S.you) S.you.in.jump = true; upWas = up; },
  buttons: [
    { label: "Punch", at: [92, 14], size: 70, down: () => playerPress(0, "punch") }, { label: "Kick", at: [14, 30], size: 70, down: () => playerPress(0, "kick") },
    { label: "Special", at: [22, 112], size: 66, down: () => playerPress(0, "special"), hot: () => S.sub === "finish" }, { label: "Block", at: [104, 96], size: 66, down: () => { held[0].block = true; }, up: () => { held[0].block = false; } },
    { label: "Over-\ndrive", at: [28, 190], size: 60, down: () => { if (S.you) overdrive(S.you); }, show: () => (S.you?.meter ?? 0) >= 100, hot: () => true }],
});
addEventListener("blur", () => pause());
document.addEventListener("visibilitychange", () => { if (document.hidden) pause(); });

const baseFov = camera.fov;
function resize() {
  const w = innerWidth, hh = innerHeight;
  renderer.setSize(w, hh, false); composer.setSize(w, hh); bloom.resolution.set(w, hh);
  camera.aspect = w / hh; camera.fov = tallFov(baseFov, camera.aspect, 1.25, 74); camera.updateProjectionMatrix();
}
addEventListener("resize", resize);
resize();
syncSound();

// Load the fighters, then run an exhibition fight behind the title card.
showCard("SHOWDOWN", $("card-line").textContent, "Loading the fighters…", "Play");
loadAssets((n, total) => { $("card-hint").textContent = `Loading the fighters… ${n} / ${total}`; }).then(() => {
  startDemo();
  $("card-hint").textContent = "Press Space to choose your fighter · 2 players: Ⓐ on a second controller, or press 2"; $("card-button").disabled = false;
});
let last = performance.now(), clock = 0;
function frame(now) {
  requestAnimationFrame(frame);
  const real = Math.min(0.05, (now - last) / 1000); last = now; clock += real;
  let dt = real;
  if (S.slow > 0) { S.slow -= real; dt *= S.sub === "finishing" ? 0.4 : 0.35; }
  if (S.phase === "versus") { S.phaseT += real; if (S.phaseT > 2.6) { S.phase = "fight"; $("vs").hidden = true; } }
  const running = S.phase === "fight" || S.phase === "title" || S.phase === "versus" || S.phase === "result" || S.phase === "over";
  if (S.phase !== "loading") pollPad();
  if (running && S.f.length === 2) step(dt);
  else if (S.phase === "select" && S.f[0]) { const f = S.f[0]; if (f.mode === "once") { f.ct += real * f.cs; if (f.ct >= f.cdur - 0.05) f.loop(f.def.idle, 1, 0.3); } f.animate(real); }
  if (S.phase !== "loading") syncWorld(S.phase === "paused" ? 0 : dt, S.phase === "paused" ? 0 : real, clock);
  syncHud(real);
  if (bannerTimer > 0 && (bannerTimer -= real) <= 0) $("banner").hidden = true;
  composer.render();
}
requestAnimationFrame(frame);
// For automated play-testing.
window.__showdown = { S, MOVES, ROSTER, overdrive, setMood, MOODS, press, startMove, openSelect, confirmPick, choose, nextFight, primary, get shots() { return shots; }, get assets() { return assets; }, doFinisher, makeAI };
