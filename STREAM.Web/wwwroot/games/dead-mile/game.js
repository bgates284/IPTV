// DEAD MILE — a squad on a two-lane highway out of a dead city. The left lane is the horde and the crates it is
// packed around; the right lane is lined with gates that add soldiers. You can only stand in one of them. At the end
// of each mile the Colossus walks down the road. Rules are in step(); everything drawn is in sync().
// Units are metres. The squad stays at z = 0 and the road comes to it; ahead is -z.
import * as THREE from "three";
import { FBXLoader } from "three/addons/loaders/FBXLoader.js";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { cleanPass } from "../shared/clean-pass.js";
import { createPads } from "../shared/pads.js";
import { TOUCH, touchControls } from "../shared/touch.js";
import { Crowd, aim, bake, fitClip, tidy } from "./crowd.js";

const $ = (id) => document.getElementById(id);
const rand = Math.random, clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v)), lerp = (a, b, t) => a + (b - a) * t;
const ri = (a, b) => Math.floor(a + rand() * (b - a + 1)), span = (a, b) => a + rand() * (b - a), any = (list) => list[Math.floor(rand() * list.length)];
const fmt = (n) => Math.round(n).toLocaleString("en-US");

// ---- Host ------------------------------------------------------------------------------------------------
const params = new URLSearchParams(location.search), hex = (params.get("accent") || "").replace("#", "");
const ACCENT = new THREE.Color(/^[0-9a-f]{6}$/i.test(hex) ? "#" + hex : "#00f2fe");
document.documentElement.style.setProperty("--accent", "#" + ACCENT.getHexString());
const store = {
  get(k, d) { try { const v = localStorage.getItem("deadmile." + k); return v === null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem("deadmile." + k, JSON.stringify(v)); } catch { /* storage unavailable */ } },
};
let best = Math.max(parseInt(params.get("best") || "0", 10) || 0, store.get("best", 0));
function tell(msg) {
  try {
    if (window.chrome?.webview) window.chrome.webview.postMessage(msg);
    else if (window.parent !== window) window.parent.postMessage({ source: "dead-mile", ...msg }, location.origin);
  } catch { /* no host */ }
}

// ---- Rules -----------------------------------------------------------------------------------------------
const EDGE = 6.6, LANE = 3.6, SPLIT = -13, FAR = -92; // half the road, a lane's middle, where the barrier ends, where things appear
const GUNS = [
  { name: "Rifle", rate: 3.4, dmg: 1, speed: 70, c: 0xffd27a, len: 0.75 },
  { name: "SMG", rate: 7.5, dmg: 0.75, speed: 75, c: 0xfff0b0, len: 0.6 },
  { name: "Shotgun", rate: 2, dmg: 1.25, speed: 62, c: 0xffa552, len: 0.8, pellets: 3 },
  { name: "Minigun", rate: 11, dmg: 0.95, speed: 80, c: 0xff8a3c, len: 1.05 },
  { name: "Launcher", rate: 1.5, dmg: 5, speed: 42, c: 0xff5a2a, len: 1.1, splash: 2.3 },
  { name: "Railgun", rate: 3, dmg: 6, speed: 120, c: 0x7ad8ff, len: 1.25, pierce: true },
];
const KINDS = {
  walker: { hp: 3, speed: 1.5, r: 0.45, scale: 1, bite: 1, score: 10, tint: [0.62, 0.74, 0.55] },
  runner: { hp: 2.2, speed: 4.4, r: 0.42, scale: 0.94, bite: 1, score: 15, tint: [0.85, 0.6, 0.48] },
  bloater: { hp: 11, speed: 1.1, r: 0.6, scale: 1.12, bite: 3, score: 30, tint: [0.62, 0.95, 0.42] },
  riot: { hp: 9, speed: 1.35, r: 0.55, scale: 1.1, bite: 2, score: 30, tint: [0.42, 0.55, 0.85] }, // armoured: bullets do half, explosions and fire do all
  screamer: { hp: 7, speed: 1.2, r: 0.45, scale: 1.05, bite: 1, score: 45, tint: [1.25, 0.35, 0.4] }, // its scream sets the walkers around it running
  brute: { hp: 60, speed: 1.2, r: 0.85, scale: 1.75, bite: 6, score: 90, tint: [0.72, 0.5, 0.46] },
};
// Specialists and boosts offered at the end of a mile. Taking a specialist again raises their level.
const CARDS = [
  { id: "medic", icon: "✚", name: "Medic", c: "#f2f5f7", crew: true, text: (l) => `Brings a fallen soldier back every ${medicTime(l).toFixed(1)} seconds` },
  { id: "flamer", icon: "🔥", name: "Flamethrower", c: "#ff8a3c", crew: true, text: (l) => `Burns everything within ${flameReach(l).toFixed(0)} m of the squad` },
  { id: "guard", icon: "⛨", name: "Shield bearer", c: "#5cb8ff", crew: true, text: (l) => `Blocks ${Math.round(guardChance(l) * 100)}% of bites and softens crushing blows` },
  { id: "sniper", icon: "⌖", name: "Sniper", c: "#ffc53d", crew: true, text: (l) => `Hits the toughest enemy in sight, in either lane, every ${sniperTime(l).toFixed(1)} seconds` },
  { id: "bomber", icon: "✹", name: "Grenadier", c: "#ff6a4d", crew: true, text: (l) => `Lobs a grenade into the thickest crowd every ${bomberTime(l).toFixed(1)} seconds` },
  { id: "drone", icon: "✈", name: "Drone", c: "#7ef0c8", crew: true, text: () => "Guards the lane you are not standing in" },
  { id: "damage", icon: "✦", name: "Hollow points", c: "#ff9d9d", text: () => "+25% damage for the whole squad" },
  { id: "rate", icon: "≫", name: "Fast hands", c: "#d9b3ff", text: () => "+20% rate of fire for the whole squad" },
  { id: "troops", icon: "☷", name: "Reinforcements", c: "#9fe07a", text: () => `+${troopCard()} soldiers right now` },
  { id: "gates", icon: "⊞", name: "Recruiter", c: "#8ec5ff", text: () => "Every + gate gives 1 more soldier" },
];
// From the second mile a road is made of stretches, each with a rule of its own. The first miles introduce them in
// this order; after that they are drawn at random.
const ROADS = {
  open: {}, wrecks: { name: "Pile-up", line: "Steer around the wrecks. Red barrels explode when shot" }, charge: { name: "Locked gates", line: "Shoot a gate to raise its number" },
  swap: { name: "Wrong way", line: "The horde and the gates change lanes" }, stampede: { name: "Stampede", line: "Runners, in both lanes" }, slide: { name: "Loose gates", line: "They won't stay still" },
  truck: { name: "Runaway truck", line: "Stop it before it gets away" }, acid: { name: "Acid spill", line: "Keep off the green" }, hold: { name: "Road blocked", line: "Stand your ground until it's clear" },
};
const PLANS = [["open"], ["open", "wrecks", "charge"], ["swap", "stampede", "slide"], ["truck", "acid", "hold"]];
const BOSSES = [
  { id: "colossus", name: "The Colossus", line: "It owns the right lane. Bring it down before it reaches you", hp: 1, scale: 1, tint: 0xffffff },
  { id: "ram", name: "The Ram", line: "When the road turns red, get out of its way", hp: 0.62, scale: 0.9, tint: 0xffa070 },
  { id: "spitter", name: "The Spitter", line: "Dodge the acid, and watch for what it calls", hp: 0.8, scale: 0.95, tint: 0x9dff70 },
  { id: "digger", name: "The Digger", line: "It goes under. Don't stand where the ground shakes", hp: 0.62, scale: 1.05, tint: 0x9fb4ff },
];
const byId = Object.fromEntries(CARDS.map((c) => [c.id, c]));
const medicTime = (l) => 7 / (0.6 + 0.4 * l), flameReach = (l) => 7 + l * 2, guardChance = (l) => 1 - 0.72 ** l, sniperTime = (l) => 2.6 / (0.7 + 0.3 * l), bomberTime = (l) => 4 / (0.7 + 0.3 * l), troopCard = () => 10 + 4 * S.mile;
// Bought with scrap between runs, and kept.
const SHOP = [
  { id: "crew", icon: "☷", name: "Bigger crew", c: "#9fe07a", max: 8, text: (l) => `Start each run with ${5 + l * 2} soldiers` },
  { id: "power", icon: "✦", name: "Better ammo", c: "#ff9d9d", max: 8, text: (l) => `+${l * 10}% damage` },
  { id: "armor", icon: "⛨", name: "Body armor", c: "#5cb8ff", max: 6, text: (l) => `${l * 5}% of bites do nothing` },
  { id: "radio", icon: "✈", name: "Radio", c: "#ffc53d", max: 5, text: (l) => `Airstrikes charge ${l * 15}% faster` },
];
const shop = { scrap: 0, crew: 0, power: 0, armor: 0, radio: 0, ...store.get("shop", {}) };
const price = (l) => 40 + 45 * l + 15 * l * l;
const STRIKE_KILLS = 70;
const ZONES = [
  { name: "Refinery Row", fog: 0xaab4ae, top: 0x5f86a8, low: 0xc9cdbd, sun: 0xfff0d2, sunPower: 2.5, sky: 0xc3d6e4, ground: 0x5b5a4c, amb: 1.5, sunAt: [-14, 24, 12] },
  { name: "Rust Belt", fog: 0xc48a5e, top: 0x6d4a5e, low: 0xf0a868, sun: 0xffb573, sunPower: 2.6, sky: 0xe7b394, ground: 0x5a3b2c, amb: 1.3, sunAt: [-20, 14, 6] },
  { name: "The Green Zone", fog: 0x7f9c62, top: 0x3e5a45, low: 0xb4d46c, sun: 0xe9ffb8, sunPower: 1.9, sky: 0xb4d69a, ground: 0x3c4a2a, amb: 1.4, sunAt: [12, 22, 10] },
  { name: "Blackout", fog: 0x2c3a52, top: 0x0c1322, low: 0x41587c, sun: 0xa9c6ff, sunPower: 1.6, sky: 0x6d8bc0, ground: 0x1c2230, amb: 1.25, sunAt: [16, 24, 8] },
  { name: "Floodgate", fog: 0x5f7684, top: 0x33454f, low: 0x8da3ab, sun: 0xd4ecff, sunPower: 1.5, sky: 0x9db9c9, ground: 0x39444a, amb: 1.5, sunAt: [-8, 26, 8], weather: "rain" },
  { name: "Firestorm", fog: 0x6b2f22, top: 0x2a1216, low: 0xe0602a, sun: 0xff8a4a, sunPower: 2.4, sky: 0xd97a5a, ground: 0x3a1a14, amb: 1.2, sunAt: [18, 12, 4], weather: "embers" },
  { name: "Whiteout", fog: 0xc9d3dc, top: 0x8fa3b5, low: 0xe6edf2, sun: 0xffffff, sunPower: 1.7, sky: 0xdfe9f2, ground: 0x7d868f, amb: 1.6, sunAt: [-12, 22, 10], weather: "snow" },
];

// ---- Sound: small synthesized effects and a low pulse under the action; M turns them off ---------------------
const sfx = (() => {
  let ctx = null, master = null, noiseBuf = null, muted = !!store.get("muted", false), beatAt = 0, beat = 0; const last = {}, VOL = 0.32;
  function ensure() {
    if (!ctx) {
      try {
        ctx = new AudioContext(); master = ctx.createGain(); master.gain.value = muted ? 0 : VOL;
        const comp = ctx.createDynamicsCompressor(); master.connect(comp); comp.connect(ctx.destination);
        noiseBuf = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate); const d = noiseBuf.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
      } catch { ctx = null; }
    }
    if (ctx?.state === "suspended") ctx.resume().catch(() => {});
  }
  const live = (key, gap) => { if (!ctx || muted || ctx.state !== "running") return false; if (key) { if (ctx.currentTime - (last[key] ?? -9) < gap) return false; last[key] = ctx.currentTime; } return true; };
  function tone(freq, dur, type = "square", vol = 0.2, slide = 1, delay = 0) {
    if (!live()) return; const t = ctx.currentTime + delay, o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type; o.frequency.setValueAtTime(freq, t); if (slide !== 1) o.frequency.exponentialRampToValueAtTime(Math.max(25, freq * slide), t + dur);
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur); o.connect(g); g.connect(master); o.start(t); o.stop(t + dur + 0.03);
  }
  function noise(dur, vol, freq, q = 1, delay = 0, type = "lowpass") {
    if (!live()) return; const t = ctx.currentTime + delay, s = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain();
    s.buffer = noiseBuf; f.type = type; f.Q.value = q; f.frequency.setValueAtTime(freq, t); f.frequency.exponentialRampToValueAtTime(Math.max(60, freq * 0.2), t + dur);
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur); s.connect(f); f.connect(g); g.connect(master); s.start(t, Math.random() * 0.5); s.stop(t + dur + 0.03);
  }
  const notes = (base, steps, len, type, vol, gap) => steps.forEach((s, i) => tone(base * 2 ** (s / 12), len, type, vol, 1, i * gap));
  return {
    ensure, get muted() { return muted; },
    toggle() { muted = !muted; store.set("muted", muted); if (master) master.gain.value = muted ? 0 : VOL; return muted; },
    shot(g) { if (!live("shot", 0.06)) return; if (g === 4) { noise(0.25, 0.16, 900); tone(140, 0.2, "sine", 0.12, 0.5); } else if (g === 5) tone(1500, 0.14, "sawtooth", 0.05, 0.2); else { noise(g === 2 ? 0.12 : 0.055, g === 2 ? 0.13 : 0.08, 2600 - g * 250); tone(170, 0.05, "square", 0.04, 0.5); } },
    splat() { if (live("splat", 0.045)) noise(0.09, 0.07, 700, 3); },
    crack() { if (live("crack", 0.05)) noise(0.05, 0.06, 1800, 4, 0, "bandpass"); },
    gate(k) { if (live("gate", 0.04)) notes(440 * 2 ** (Math.min(k, 12) / 12), [0, 7], 0.12, "triangle", 0.13, 0.05); },
    big() { notes(523, [0, 4, 7, 12], 0.16, "triangle", 0.15, 0.05); },
    bad() { tone(300, 0.4, "sawtooth", 0.09, 0.4); },
    weapon() { noise(0.06, 0.2, 3000); noise(0.06, 0.2, 2200, 1, 0.1); notes(262, [0, 7, 12], 0.3, "sawtooth", 0.05, 0.05); },
    boom(s = 1) { if (!live("boom", 0.05)) return; noise(0.5 * s, 0.4 * Math.min(1.3, s), 900); tone(80, 0.5, "sine", 0.35 * Math.min(1.3, s), 0.4); },
    bite() { if (live("bite", 0.07)) { noise(0.12, 0.18, 1200, 2); tone(220, 0.16, "sawtooth", 0.07, 0.5); } },
    jet() { noise(1.4, 0.3, 1600, 0.7); tone(520, 1.3, "sawtooth", 0.03, 0.35); },
    roar() { tone(95, 1.1, "sawtooth", 0.22, 0.45); tone(71, 1.2, "square", 0.12, 0.5); noise(1, 0.2, 500, 3); },
    warn() { tone(330, 0.13, "square", 0.07); tone(330, 0.13, "square", 0.07, 1, 0.2); },
    win() { notes(392, [0, 4, 7, 12, 16, 19], 0.28, "triangle", 0.14, 0.08); }, over() { notes(262, [0, -3, -7, -12], 0.4, "sawtooth", 0.07, 0.16); }, pick() { notes(660, [0, 7], 0.1, "triangle", 0.12, 0.06); },
    pulse(danger) { // called every frame while playing; schedules the next beat a little ahead
      if (!live()) { beatAt = 0; return; } if (beatAt < ctx.currentTime) beatAt = ctx.currentTime + 0.05;
      while (beatAt < ctx.currentTime + 0.12) {
        const d = beatAt - ctx.currentTime, k = beat++ % 16, root = [41.2, 41.2, 49, 36.7][Math.floor(beat / 16) % 4];
        if (k % 4 === 0) tone(105, 0.16, "sine", 0.3, 0.35, d); if (k % 8 === 4) noise(0.1, 0.07, 2400, 1, d); if (k % 2 || danger) noise(0.025, 0.025, 7000, 1, d, "highpass");
        if ([0, 3, 6, 8, 11, 14].includes(k)) tone(root * (k === 11 ? 1.5 : 1) * 2, 0.17, "sawtooth", 0.055, 1, d); if (danger && k % 4 === 2) tone(root * 8 * (k === 14 ? 1.06 : 1), 0.1, "square", 0.018, 1, d);
        beatAt += 60 / (danger ? 138 : 122) / 4;
      }
    },
  };
})();

// ---- Renderer, sky and light --------------------------------------------------------------------------------
const canvas = $("gl"), renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: "high-performance" });
let sharp = Math.min(devicePixelRatio, 1.25); renderer.setPixelRatio(sharp);
renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.4; renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
const scene = new THREE.Scene(), fog = scene.fog = new THREE.Fog(0xaab4ae, 38, 175), camera = new THREE.PerspectiveCamera(46, 16 / 9, 0.5, 900);
const composer = new EffectComposer(renderer, new THREE.WebGLRenderTarget(16, 16, { type: THREE.HalfFloatType, samples: 4 }));
composer.addPass(new RenderPass(scene, camera)); composer.addPass(cleanPass());
const bloom = new UnrealBloomPass(new THREE.Vector2(16, 16), 0.32, 0.4, 1.05); composer.addPass(bloom); composer.addPass(new OutputPass());
const skyU = { top: { value: new THREE.Color() }, low: { value: new THREE.Color() }, fogc: { value: new THREE.Color() }, sunc: { value: new THREE.Color() }, sun: { value: new THREE.Vector3(0.35, 0.3, -1).normalize() }, time: { value: 0 } };
const sky = new THREE.Mesh(new THREE.SphereGeometry(700, 32, 16), new THREE.ShaderMaterial({
  side: THREE.BackSide, depthWrite: false, fog: false, uniforms: skyU,
  vertexShader: "varying vec3 vP; void main(){ vP = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
  fragmentShader: `uniform vec3 top, low, fogc, sunc, sun; uniform float time; varying vec3 vP;
    float h(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
    float n(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(h(i), h(i + vec2(1, 0)), f.x), mix(h(i + vec2(0, 1)), h(i + vec2(1, 1)), f.x), f.y); }
    void main(){ float y = max(vP.y, 0.0); vec3 c = mix(fogc, low, smoothstep(0.0, 0.09, y)); c = mix(c, top, smoothstep(0.06, 0.5, y));
      vec2 p = vP.xz / (vP.y + 0.18) * 1.6 + time * 0.012; float k = n(p) * 0.55 + n(p * 2.3) * 0.3 + n(p * 5.1) * 0.15;
      c = mix(c, mix(fogc, sunc, 0.45), smoothstep(0.45, 0.85, k) * 0.6 * smoothstep(0.0, 0.16, y));
      float s = max(dot(vP, sun), 0.0); c += sunc * (pow(s, 220.0) * 0.8 + pow(s, 9.0) * 0.14); gl_FragColor = vec4(c, 1.0); }`,
}));
scene.add(sky);
const hemi = new THREE.HemisphereLight(0xffffff, 0x555555, 1.5), sun = new THREE.DirectionalLight(0xffffff, 2.4); scene.add(hemi, sun, sun.target);
sun.castShadow = true; sun.shadow.mapSize.set(1536, 1536); Object.assign(sun.shadow.camera, { left: -17, right: 17, top: 30, bottom: -22, near: 1, far: 90 }); sun.shadow.bias = -0.0012; sun.shadow.normalBias = 0.04; sun.target.position.set(0, 0, -14);
const flash = new THREE.PointLight(0xffa04a, 0, 30, 1.6); scene.add(flash);
const mood = { zone: null };
function setZone(z, now) {
  const to = { fog: new THREE.Color(z.fog), top: new THREE.Color(z.top), low: new THREE.Color(z.low), sun: new THREE.Color(z.sun), sky: new THREE.Color(z.sky), ground: new THREE.Color(z.ground), sunPower: z.sunPower, amb: z.amb, at: new THREE.Vector3(...z.sunAt) };
  mood.zone = to; if (now) blendZone(1);
}
function blendZone(t) {
  const z = mood.zone; if (!z) return;
  fog.color.lerp(z.fog, t); skyU.fogc.value.copy(fog.color); skyU.top.value.lerp(z.top, t); skyU.low.value.lerp(z.low, t); skyU.sunc.value.lerp(z.sun, t);
  hemi.color.lerp(z.sky, t); hemi.groundColor.lerp(z.ground, t); sun.color.lerp(z.sun, t); hemi.intensity = lerp(hemi.intensity, z.amb, t); sun.intensity = lerp(sun.intensity, z.sunPower, t); sun.position.lerp(z.at, t);
}

// ---- Building blocks ------------------------------------------------------------------------------------------
function canvasTexture(w, h, draw, repeat = false) {
  const c = document.createElement("canvas"); c.width = w; c.height = h; draw(c.getContext("2d"), w, h);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping; return t;
}
/** One mesh's worth of coloured shapes: add with put(), then build(). */
class Kit {
  constructor() { this.list = []; }
  put(geo, colour, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) {
    const g = geo.index ? geo.toNonIndexed() : geo.clone(), n = g.attributes.position.count, c = new THREE.Color(colour), a = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) a.set([c.r, c.g, c.b], i * 3); g.setAttribute("color", new THREE.BufferAttribute(a, 3)); g.deleteAttribute("uv");
    g.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), new THREE.Vector3(1, 1, 1))); this.list.push(g); return this;
  }
  box(w, h, d, colour, x, y, z, rx, ry, rz) { return this.put(new THREE.BoxGeometry(w, h, d), colour, x, y, z, rx, ry, rz); }
  tube(r, h, colour, x, y, z, rx, ry, rz, r2 = r, sides = 14) { return this.put(new THREE.CylinderGeometry(r2, r, h, sides), colour, x, y, z, rx, ry, rz); }
  build() { return mergeGeometries(this.list); }
}
const painted = new THREE.MeshLambertMaterial({ vertexColors: true });

// ---- The road ---------------------------------------------------------------------------------------------------
const TILE = 24, roadTex = canvasTexture(1024, 1536, (g, w, h) => {
  const m = w / 15; g.fillStyle = "#66676a"; g.fillRect(0, 0, w, h);
  for (let i = 0; i < 26000; i++) { const v = 80 + rand() * 50; g.fillStyle = `rgba(${v},${v},${v + 3},0.35)`; g.fillRect(rand() * w, rand() * h, 2 + rand() * 2, 2 + rand() * 2); }
  for (let i = 0; i < 26; i++) { g.fillStyle = `rgba(20,20,22,${0.08 + rand() * 0.14})`; g.beginPath(); g.ellipse(rand() * w, rand() * h, 20 + rand() * 90, 14 + rand() * 60, rand() * 3, 0, 7); g.fill(); }
  g.strokeStyle = "rgba(18,18,20,0.75)"; for (let i = 0; i < 22; i++) { let x = rand() * w, y = 60 + rand() * (h - 200); g.lineWidth = 1 + rand() * 2; g.beginPath(); g.moveTo(x, y); for (let k = 0; k < 7; k++) g.lineTo(x += (rand() - 0.5) * 60, y += (rand() - 0.3) * 40); g.stroke(); }
  g.fillStyle = "rgba(235,232,220,0.8)"; for (const x of [-LANE, LANE]) for (let k = 0; k < 4; k++) g.fillRect(w / 2 + x * m - 5, k * h / 4 + 40, 10, h / 8);
  for (const x of [-6.95, 6.95, -0.5, 0.5]) g.fillRect(w / 2 + x * m - 4, 0, 8, h);
  for (const s of [-1, 1]) for (let y = 0; y < h; y += 64) { const x = w / 2 + s * 7.25 * m; g.fillStyle = "#c99a1e"; g.fillRect(x - 0.22 * m, y, 0.44 * m, 64); g.fillStyle = "#26262a"; g.beginPath(); g.moveTo(x - 0.22 * m, y + 32); g.lineTo(x + 0.22 * m, y); g.lineTo(x + 0.22 * m, y + 32); g.lineTo(x - 0.22 * m, y + 64); g.fill(); }
  g.fillStyle = "rgba(0,0,0,0.35)"; g.fillRect(0, 0, w, 5);
}, true);
roadTex.repeat.set(1, 240 / TILE);
const road = new THREE.Mesh(new THREE.PlaneGeometry(15, 240), new THREE.MeshLambertMaterial({ map: roadTex })); road.rotation.x = -Math.PI / 2; road.position.z = -100; road.receiveShadow = true; scene.add(road);
const land = new THREE.Mesh(new THREE.PlaneGeometry(900, 900), new THREE.MeshLambertMaterial({ color: 0x57584f })); land.rotation.x = -Math.PI / 2; land.position.y = -9; scene.add(land);
// Concrete barriers: the sides roll with the road; the one between the lanes stops short of the squad.
const barrierTex = canvasTexture(512, 128, (g, w, h) => { g.fillStyle = "#a3a29b"; g.fillRect(0, 0, w, h); for (let i = 0; i < 2600; i++) { const v = 120 + rand() * 70; g.fillStyle = `rgba(${v},${v},${v - 8},0.3)`; g.fillRect(rand() * w, rand() * h, 3, 3); } g.fillStyle = "rgba(40,36,30,0.35)"; for (let i = 0; i < 14; i++) g.fillRect(rand() * w, 0, 2 + rand() * 9, 30 + rand() * 98); g.fillStyle = "#55544f"; g.fillRect(0, 0, 6, h); }, true);
function barrier(x, z0, z1, width) {
  const s = new THREE.Shape(); s.moveTo(-width, 0); s.lineTo(width, 0); s.lineTo(width * 0.55, 0.35); s.lineTo(width * 0.4, 1); s.lineTo(-width * 0.4, 1); s.lineTo(-width * 0.55, 0.35);
  const g = new THREE.ExtrudeGeometry(s, { depth: z1 - z0, bevelEnabled: false }), p = g.attributes.position, uv = g.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, p.getZ(i) / 6, p.getY(i));
  const m = new THREE.Mesh(g, new THREE.MeshLambertMaterial({ map: barrierTex })); m.position.set(x, 0, z0); m.castShadow = m.receiveShadow = true; scene.add(m); return m;
}
barrier(-7.75, -215, 20, 0.36); barrier(7.75, -215, 20, 0.36); barrier(0, -215, SPLIT, 0.32);
{ const k = new Kit(); k.box(0.7, 0.75, 0.12, 0xd9a21b, 0, 0.75, SPLIT + 0.1).box(0.16, 0.75, 0.14, 0x222226, -0.16, 0.75, SPLIT + 0.11, 0, 0, 0.5).box(0.16, 0.75, 0.14, 0x222226, 0.2, 0.75, SPLIT + 0.11, 0, 0, 0.5); k.put(new THREE.SphereGeometry(0.13, 10, 8), 0xff9a2a, 0, 1.25, SPLIT + 0.1); const m = new THREE.Mesh(k.build(), painted); m.castShadow = true; scene.add(m); }

// The city either side: blocks of tanks, chimneys, halls and gantries that roll past and come round again.
const SIGNS = ["ROUTE 9 ↑", "TURN BACK", "NO FUEL", "EXIT 0", "KEEP MOVING", "SAFE ZONE 1 MI", "QUARANTINE", "THEY HEAR YOU"], BLOCK = 46, BLOCKS = 5, blocks = [];
const signTex = SIGNS.map((t) => canvasTexture(512, 192, (g, w, h) => { const hot = /TURN|QUAR|HEAR/.test(t); g.fillStyle = hot ? "#c8a02a" : "#1f5a41"; g.fillRect(0, 0, w, h); g.strokeStyle = g.fillStyle = hot ? "#1d1c18" : "#eef2ea"; g.lineWidth = 8; g.strokeRect(12, 12, w - 24, h - 24); g.font = `900 ${t.length > 11 ? 54 : 70}px "Segoe UI", sans-serif`; g.textAlign = "center"; g.textBaseline = "middle"; g.fillText(t, w / 2, h / 2 + 4, w - 50); g.fillStyle = "rgba(60,35,20,0.35)"; for (let i = 0; i < 24; i++) g.fillRect(rand() * w, rand() * h, 2 + rand() * 14, 6 + rand() * 60); }));
const puffTex = canvasTexture(128, 128, (g) => { const r = g.createRadialGradient(64, 64, 4, 64, 64, 62); r.addColorStop(0, "rgba(255,255,255,0.75)"); r.addColorStop(0.5, "rgba(255,255,255,0.3)"); r.addColorStop(1, "rgba(255,255,255,0)"); g.fillStyle = r; g.fillRect(0, 0, 128, 128); });
function makeBlock(i) {
  const k = new Kit(), group = new THREE.Group(), rust = () => any([0x7a5136, 0x6a6d6b, 0x84785f, 0x5c6a70, 0x8b5a3c, 0x73766f]), lit = () => any([0xffd98a, 0x9fb7bf, 0x2a3036, 0x2a3036]);
  for (const s of [-1, 1]) {
    for (let z = -BLOCK / 2 + 4; z < BLOCK / 2; z += 11.5) { k.box(1.2, 9, 1.2, 0x77756d, s * 6.6, -4.9, z); } // the highway's legs
    k.box(0.5, 0.8, BLOCK, 0x6b6a63, s * 8.1, -0.5, 0);
    k.tube(0.09, 7.5, 0x4b4e52, s * 8.15, 3.7, -8).box(2, 0.1, 0.16, 0x4b4e52, s * 7.2, 7.4, -8).box(0.7, 0.12, 0.3, 0xfff2c4, s * 6.4, 7.32, -8);
    let z = -BLOCK / 2; while (z < BLOCK / 2 - 6) {
      const kind = rand(), x = s * span(19, 27), c = rust();
      if (kind < 0.34) { const r = span(3.4, 5), h = span(9, 17); k.tube(r, h, c, x, h / 2 - 9, z + r, 0, 0, 0, r, 20).put(new THREE.SphereGeometry(r, 20, 6, 0, 7, 0, 1.3), c, x, h - 9 - 0.2 * r, z + r).tube(r + 0.08, 0.5, 0xc99a1e, x, h * 0.62 - 9, z + r, 0, 0, 0, r + 0.08, 20); for (let q = 0; q < 3; q++) k.tube(r + 0.1, 0.18, 0x3b3c3d, x, h * (0.25 + q * 0.28) - 9, z + r, 0, 0, 0, r + 0.1, 20); z += r * 2 + span(1, 3); }
      else if (kind < 0.56) { const h = span(22, 38); k.tube(1.7, h, 0x8a5b45, x, h / 2 - 9, z + 2, 0, 0, 0, 1.05, 14).tube(1.32, 1.6, 0xd8d3c6, x, h * 0.86 - 9, z + 2).tube(1.4, 1.6, 0xb3372a, x, h * 0.78 - 9, z + 2);
        const p = new THREE.Sprite(new THREE.SpriteMaterial({ map: puffTex, color: 0x9a968c, transparent: true, opacity: 0.55, depthWrite: false })); p.position.set(x - 3, h - 5, z); p.scale.set(17, 10, 1); group.add(p); z += span(4, 7); }
      else if (kind < 0.85) { const w = span(9, 14), h = span(11, 27), d = span(8, 13), bx = s * (17 + w / 2); k.box(w, h, d, c, bx, h / 2 - 9, z + d / 2).box(w + 0.5, 0.5, d + 0.5, 0x3a3b3c, bx, h - 9, z + d / 2);
        for (let y = 2; y < h - 2; y += 2.6) for (let q = 1; q < d - 1; q += 1.9) if (rand() < 0.7) k.box(0.12, 1.3, 1.1, lit(), bx - s * (w / 2 + 0.02), y - 9, z + q); z += d + span(1.5, 4); }
      else { const h = span(13, 19); for (const q of [0, 6]) k.box(0.5, h, 0.5, 0xb08a24, x, h / 2 - 9, z + q).box(0.4, h * 1.08, 0.4, 0x8d6f20, x, h / 2 - 9, z + 3, q ? 0.42 : -0.42); k.box(16, 0.8, 0.9, 0xb08a24, x - s * 2, h - 9, z + 3).tube(0.05, 6, 0x222222, x - s * 8, h - 12.4, z + 3).box(1.6, 1, 1.6, 0x5a3b2c, x - s * 8, h - 15.6, z + 3); z += span(8, 11); }
    }
    for (let q = 0; q < 2; q++) k.box(span(8, 16), span(30, 62), span(8, 16), new THREE.Color(0x6d7478).multiplyScalar(span(0.7, 1)), s * span(48, 85), span(6, 16), span(-BLOCK / 2, BLOCK / 2)); // skyline
    if (rand() < 0.75) { const p = new THREE.Sprite(new THREE.SpriteMaterial({ map: puffTex, color: 0x8fd04a, transparent: true, opacity: 0.5, depthWrite: false })); p.position.set(s * 15, -5.5, span(-15, 15)); p.scale.set(20, 9, 1); group.add(p); }
    const c = any([0x8c2f25, 0x33526b, 0x6b6e70, 0x9a7a2f]), zc = span(-18, 18), xc = s * 9.9; // wrecks on the ledge
    k.box(3, 0.4, 5, 0x5e5d57, xc, -0.6, zc).box(1.7, 0.6, 4, c, xc, 0.15, zc, 0, 0.2 * s, 0.06).box(1.5, 0.55, 2, 0x23272b, xc, 0.65, zc - 0.1, 0, 0.2 * s, 0.06);
  }
  if (i % 2 === 0) { // a sign gantry over the road
    // Fades as it nears the camera, which would otherwise look at the back of the sign instead of the road.
    const over = new THREE.Group(), clear = { transparent: true }; group.add(over); k.tube(0.16, 8.5, 0x565a5e, -8.2, 4.2, 10).tube(0.16, 8.5, 0x565a5e, 8.2, 4.2, 10); group.userData.over = over;
    over.add(new THREE.Mesh(new Kit().box(16.6, 0.3, 0.3, 0x565a5e, 0, 8.2, 10).box(16.6, 0.2, 0.2, 0x565a5e, 0, 7.2, 10).build(), new THREE.MeshLambertMaterial({ vertexColors: true, ...clear })));
    [-3.7, 3.7].forEach((x, q) => { const m = new THREE.Mesh(new THREE.PlaneGeometry(5.4, 2), new THREE.MeshLambertMaterial({ map: signTex[(i + q * 3) % SIGNS.length], ...clear })); m.position.set(x, 7.8, 10.2); over.add(m); });
  }
  const m = new THREE.Mesh(k.build(), painted); group.add(m); group.position.z = 10 - i * BLOCK; scene.add(group); blocks.push(group);
}
for (let i = 0; i < BLOCKS; i++) makeBlock(i);

// ---- Guns, bullets, sparks -----------------------------------------------------------------------------------------
const GUN_GEO = GUNS.map((g, i) => { // held at the grip, pointing +z like the people who carry them
  const k = new Kit(), dark = 0x25272b, L = g.len;
  k.box(0.07, 0.13, L * 0.55, dark, 0, 0.06, L * 0.16).tube(i === 3 ? 0.075 : i === 4 ? 0.1 : 0.028, L * 0.65, i === 4 ? 0x4d5a3c : 0x4a4d52, 0, 0.09, L * 0.62, Math.PI / 2).box(0.05, 0.16, 0.06, dark, 0, -0.05, 0).box(0.06, 0.12, 0.2, i === 2 ? 0x6b4226 : dark, 0, 0.03, -0.2);
  if (i === 1) k.box(0.04, 0.24, 0.07, dark, 0, -0.09, 0.22); if (i === 3) { k.box(0.17, 0.2, 0.24, 0x5c4a1e, 0.1, -0.02, 0.1); for (let q = 0; q < 6; q++) k.tube(0.016, L * 0.7, 0x8b8f96, Math.cos(q) * 0.055, 0.09 + Math.sin(q) * 0.055, L * 0.7, Math.PI / 2); }
  if (i === 4) k.tube(0.13, 0.12, 0x2f3626, 0, 0.09, L * 0.95, Math.PI / 2); if (i === 5) k.box(0.035, 0.05, L * 0.6, 0x9fe8ff, 0.05, 0.12, L * 0.6).box(0.035, 0.05, L * 0.6, 0x9fe8ff, -0.05, 0.12, L * 0.6);
  return k.build();
});
const SHOWN = 56, gunMesh = new THREE.InstancedMesh(GUN_GEO[0], painted, SHOWN + 8); gunMesh.frustumCulled = false; gunMesh.castShadow = true; scene.add(gunMesh);
const BULLETS = 420, bulletMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(0.075, 0.075, 1), new THREE.MeshBasicMaterial({ fog: false }), BULLETS); bulletMesh.setColorAt(0, new THREE.Color()); bulletMesh.frustumCulled = false; bulletMesh.count = 0; scene.add(bulletMesh);
class Specks { // points of light (glowing) or puffs of dust and goo (not)
  constructor(max, glow) {
    this.max = max; this.i = 0; this.v = new Float32Array(max * 3); this.life = new Float32Array(max); this.full = new Float32Array(max); this.grav = new Float32Array(max); this.grow = new Float32Array(max);
    const g = this.g = new THREE.BufferGeometry(), at = (n, s) => { const a = new THREE.BufferAttribute(new Float32Array(max * s), s).setUsage(THREE.DynamicDrawUsage); g.setAttribute(n, a); return a.array; };
    this.p = at("position", 3); this.c = at("color", 3); this.s = at("size", 1); this.a = at("alpha", 1);
    this.mat = new THREE.ShaderMaterial({ transparent: true, depthWrite: false, blending: glow ? THREE.AdditiveBlending : THREE.NormalBlending, uniforms: { scale: { value: 500 } },
      vertexShader: "attribute float size, alpha; attribute vec3 color; uniform float scale; varying vec3 vC; varying float vA; void main(){ vC = color; vA = alpha; vec4 m = modelViewMatrix * vec4(position, 1.0); gl_PointSize = size * scale / -m.z; gl_Position = projectionMatrix * m; }",
      fragmentShader: `varying vec3 vC; varying float vA; void main(){ if (vA <= 0.0) discard; float a = smoothstep(0.5, ${glow ? "0.0" : "0.25"}, length(gl_PointCoord - 0.5)); gl_FragColor = ${glow ? "vec4(vC * vA * 1.7, a)" : "vec4(vC, a * vA)"}; }` });
    const m = new THREE.Points(g, this.mat); m.frustumCulled = false; scene.add(m);
  }
  add(x, y, z, vx, vy, vz, c, life, size, grav = -9, grow = 0) { const i = this.i; this.i = (i + 1) % this.max; this.p[i * 3] = x; this.p[i * 3 + 1] = y; this.p[i * 3 + 2] = z; this.v[i * 3] = vx; this.v[i * 3 + 1] = vy; this.v[i * 3 + 2] = vz; this.c[i * 3] = c.r; this.c[i * 3 + 1] = c.g; this.c[i * 3 + 2] = c.b; this.life[i] = this.full[i] = life; this.s[i] = size; this.grav[i] = grav; this.grow[i] = grow; }
  burst(x, y, z, c, n, speed, size, life, up = 2, grav = -9, grow = 0) { for (let k = 0; k < n; k++) { const a = rand() * 6.283, q = speed * (0.3 + rand() * 0.7); this.add(x, y, z, Math.cos(a) * q, rand() * speed * 0.7 + up * rand(), Math.sin(a) * q, c, life * (0.5 + rand() * 0.6), size * (0.6 + rand() * 0.8), grav, grow); } }
  update(dt, scroll) {
    for (let i = 0; i < this.max; i++) { if (this.life[i] <= 0) { this.a[i] = 0; continue; } this.life[i] -= dt; const j = i * 3; this.v[j + 1] += this.grav[i] * dt; this.p[j] += this.v[j] * dt; this.p[j + 1] = Math.max(0.04, this.p[j + 1] + this.v[j + 1] * dt); this.p[j + 2] += this.v[j + 2] * dt + scroll; this.s[i] += this.grow[i] * dt; this.a[i] = clamp(this.life[i] / this.full[i], 0, 1); }
    for (const n of ["position", "color", "size", "alpha"]) this.g.attributes[n].needsUpdate = true;
  }
}
const sparks = new Specks(1800, true), puffs = new Specks(1500, false);
const C = Object.fromEntries(Object.entries({ goo: 0x55702a, blood: 0x6e1d16, dust: 0x9b9184, smoke: 0x3a3733, fire: 0xff8a2a, hot: 0xffd27a, wood: 0x8a5a2e, blue: 0x5cb8ff, green: 0x9fe07a, gold: 0xffc53d, rock: 0x6f6a62, white: 0xffffff, toxic: 0xa6e34a, rain: 0x8fb4c8 }).map(([k, v]) => [k, new THREE.Color(v)]));
const rings = [], ringGeo = new THREE.RingGeometry(0.84, 1, 48).rotateX(-Math.PI / 2);
function ring(x, z, colour, size, life = 0.5) { let r = rings.find((q) => q.t >= q.life); if (!r) { r = { mesh: new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, fog: false })) }; scene.add(r.mesh); rings.push(r); } r.mesh.position.set(x, 0.06, z); r.mesh.material.color.set(colour); Object.assign(r, { t: 0, life, size }); }
function explode(x, z, size, colour = C.fire) { sparks.burst(x, 0.8, z, colour, Math.round(16 * size), 5 * size, 0.5 * size, 0.5, 3); puffs.burst(x, 0.8, z, C.smoke, Math.round(6 * size), 2.2 * size, 1.1 * size, 0.9, 2, 1, 1.4); ring(x, z, colour, 2.6 * size); flash.position.set(x, 2.5, z); flash.color.copy(colour); flash.intensity = 60 * size; shake = Math.max(shake, 0.16 * size); sfx.boom(size); }
let shake = 0;

// ---- Gates and crates -------------------------------------------------------------------------------------------------
const GATE = { add: 0x2f9dff, more: 0xb45cff, times: 0xffb21a, horde: 0xff3b2f, minus: 0xff3b2f, plus: 0x35d07f }, gateMats = {}, labels = {};
const label = (text) => labels[text] ??= new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, fog: false, map: canvasTexture(256, 128, (g, w, h) => { g.font = "900 100px \"Segoe UI\", sans-serif"; g.textAlign = "center"; g.textBaseline = "middle"; g.lineJoin = "round"; g.lineWidth = 14; g.strokeStyle = "rgba(10,12,18,0.85)"; g.strokeText(text, w / 2, h / 2 + 4, w - 20); g.fillStyle = "#fff"; g.fillText(text, w / 2, h / 2 + 4, w - 20); }) });
const paneTex = canvasTexture(64, 128, (g, w, h) => { const l = g.createLinearGradient(0, 0, 0, h); l.addColorStop(0, "rgba(255,255,255,0.75)"); l.addColorStop(0.35, "rgba(255,255,255,0.35)"); l.addColorStop(1, "rgba(255,255,255,0.55)"); g.fillStyle = l; g.fillRect(0, 0, w, h); g.fillStyle = "rgba(255,255,255,0.9)"; g.fillRect(0, 0, w, 5); });
const pane = new THREE.PlaneGeometry(1, 1), post = new THREE.BoxGeometry(0.16, 2.5, 0.16);
const gateMat = (kind) => gateMats[kind] ??= { pane: new THREE.MeshBasicMaterial({ color: GATE[kind], map: paneTex, transparent: true, opacity: 0.62, depthWrite: false, side: THREE.DoubleSide }), post: new THREE.MeshLambertMaterial({ color: GATE[kind], emissive: GATE[kind], emissiveIntensity: 0.55 }) };
function gateView(o) {
  const m = gateMat(o.kind);
  const g = new THREE.Group(), p = new THREE.Mesh(pane, m.pane); p.scale.set(o.w - 0.2, 2, 1); p.position.y = 1.25; g.add(p);
  for (const s of [-1, 1]) { const q = new THREE.Mesh(post, m.post); q.position.set(s * o.w / 2, 1.25, 0); g.add(q); }
  o.text = new THREE.Mesh(pane, label(o.label)); o.text.scale.set(2.9, 1.45, 1); o.text.position.set(0, 1.35, 0.05); o.text.renderOrder = 3; g.add(o.text); scene.add(g); o.view = g;
}
const woodTex = canvasTexture(256, 256, (g, w) => { for (let i = 0; i < 5; i++) { const v = rand() * 22; g.fillStyle = `rgb(${142 + v},${96 + v},${50 + v})`; g.fillRect(0, i * 51.2, w, 50); g.fillStyle = "rgba(60,34,14,0.25)"; for (let k = 0; k < 12; k++) g.fillRect(rand() * w, i * 51.2 + rand() * 48, 30 + rand() * 90, 1.5); g.fillStyle = "#3b2412"; g.fillRect(0, i * 51.2 + 49, w, 3); } g.strokeStyle = "#6d4420"; g.lineWidth = 26; g.strokeRect(10, 10, w - 20, w - 20); g.fillStyle = "#2b2b2b"; for (const x of [16, w - 16]) for (const y of [16, w - 16]) { g.beginPath(); g.arc(x, y, 5, 0, 7); g.fill(); } });
const crateMat = new THREE.MeshLambertMaterial({ map: woodTex }), prizeRing = new THREE.TorusGeometry(1, 0.05, 8, 36).rotateX(Math.PI / 2);
const PRIZES = { troops: ["☷", "#9fe07a"], strike: ["✈", "#ffc53d"], scrap: ["⚙", "#d7dce4"] };
function crateView(o) {
  const g = new THREE.Group(), b = new THREE.Mesh(new THREE.BoxGeometry(3, 1.7, 1.9), crateMat.clone()); b.position.y = 0.85; b.castShadow = b.receiveShadow = true; g.add(b); o.box = b;
  const c = document.createElement("canvas"); c.width = 256; c.height = 128; const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; o.num = { c, t, shown: null };
  const n = new THREE.Mesh(pane, new THREE.MeshBasicMaterial({ map: t, transparent: true, depthWrite: false, fog: false })); n.scale.set(2.8, 1.4, 1); n.position.set(0, 0.9, 0.98); n.renderOrder = 3; g.add(n);
  const colour = o.prize === "gun" ? "#ffd27a" : PRIZES[o.prize][1]; let top;
  if (o.prize === "gun") { top = new THREE.Mesh(GUN_GEO[o.gun], new THREE.MeshLambertMaterial({ vertexColors: true, emissive: 0x554422 })); top.scale.setScalar(2.4); } else { top = new THREE.Sprite(label(PRIZES[o.prize][0])); const m = top.material; top = new THREE.Sprite(new THREE.SpriteMaterial({ map: m.map, color: colour, fog: false })); top.scale.set(2.8, 1.4, 1); }
  top.position.y = 2.5; g.add(top); o.top = top; const r = new THREE.Mesh(prizeRing, new THREE.MeshBasicMaterial({ color: colour })); r.position.y = 1.85; g.add(r); scene.add(g); o.view = g;
}
function crateNumber(o) { const v = Math.ceil(o.hp); if (v === o.num.shown) return; o.num.shown = v; const g = o.num.c.getContext("2d"); g.clearRect(0, 0, 256, 128); g.font = "900 96px \"Segoe UI\", sans-serif"; g.textAlign = "center"; g.textBaseline = "middle"; g.lineJoin = "round"; g.lineWidth = 14; g.strokeStyle = "rgba(20,10,4,0.9)"; const t = fmt(v); g.strokeText(t, 128, 68, 240); g.fillStyle = "#fff"; g.fillText(t, 128, 68, 240); o.num.t.needsUpdate = true; }
// A locked gate counts up as it is shot, and turns from red to green once it is worth having.
function hitGate(o, amount) {
  o.hits += amount; const add = Math.floor(o.hits / o.each); if (!add) return; o.hits -= add * o.each; o.value = Math.min(o.top, o.value + add); const kind = o.value > 0 ? "plus" : "minus"; o.text.material = label(o.value > 0 ? "+" + o.value : "−" + -o.value); sfx.crack();
  if (kind !== o.kind) { o.kind = kind; const m = gateMat(kind); o.view.children[0].material = m.pane; o.view.children[1].material = o.view.children[2].material = m.post; sfx.pick(); }
}
// Things in the road: wrecks and barrels, acid, and the truck.
const wreckGeo = [0x8c2f25, 0x33526b, 0x9a7a2f, 0x6b6e70].map((c) => new Kit().box(1.95, 0.62, 4.3, c, 0, 0.62, 0, 0, 0, 0.05).box(1.6, 0.6, 2.1, 0x1f2327, 0, 1.18, -0.15, 0, 0, 0.05).box(2, 0.16, 0.2, 0xb8b4a6, 0, 0.5, 2.15).tube(0.36, 0.26, 0x17181a, -0.95, 0.36, 1.35, 0, 0, Math.PI / 2).tube(0.36, 0.26, 0x17181a, 0.95, 0.36, 1.35, 0, 0, Math.PI / 2).tube(0.36, 0.26, 0x17181a, 0.95, 0.36, -1.35, 0, 0, Math.PI / 2).build());
const barrelGeo = new Kit().tube(0.42, 1.15, 0xc8321f, 0, 0.58, 0).tube(0.44, 0.1, 0x7a1a10, 0, 0.35, 0).tube(0.44, 0.1, 0x7a1a10, 0, 0.85, 0).box(0.5, 0.3, 0.05, 0xffd23a, 0, 0.6, 0.42).build();
const truckGeo = new Kit().box(2.7, 2.5, 5.4, 0xd8d2c2, 0, 1.95, 0.6).box(2.74, 0.5, 5.44, 0xc8461f, 0, 1.6, 0.6).box(2.4, 1.9, 1.7, 0xc8461f, 0, 1.45, -3).box(2.3, 2, 0.1, 0x8d8877, 0, 1.95, 3.32).box(0.08, 2, 0.12, 0x3a3832, 0, 1.95, 3.36).tube(0.5, 0.4, 0x17181a, -1.2, 0.5, 2.2, 0, 0, Math.PI / 2).tube(0.5, 0.4, 0x17181a, 1.2, 0.5, 2.2, 0, 0, Math.PI / 2).tube(0.5, 0.4, 0x17181a, -1.2, 0.5, -2.8, 0, 0, Math.PI / 2).tube(0.5, 0.4, 0x17181a, 1.2, 0.5, -2.8, 0, 0, Math.PI / 2).build();
const acidGeo = new THREE.CircleGeometry(1, 32).rotateX(-Math.PI / 2), acidMat = new THREE.MeshBasicMaterial({ color: 0x8fe02a, transparent: true, opacity: 0.62, depthWrite: false, map: canvasTexture(128, 128, (g) => { const r = g.createRadialGradient(64, 64, 8, 64, 64, 64); r.addColorStop(0, "#fff"); r.addColorStop(0.75, "#cfe8b0"); r.addColorStop(1, "#6a9a30"); g.fillStyle = r; g.fillRect(0, 0, 128, 128); g.fillStyle = "rgba(240,255,190,0.8)"; for (let i = 0; i < 22; i++) { g.beginPath(); g.arc(rand() * 128, rand() * 128, 1 + rand() * 5, 0, 7); g.fill(); } }) });
function thing(type, x, z, more = {}) {
  const o = { type, x, z, ...more }, geo = type === "wreck" ? any(wreckGeo) : type === "barrel" ? barrelGeo : type === "truck" ? truckGeo : acidGeo; o.view = new THREE.Mesh(geo, type === "acid" ? acidMat : painted); o.view.castShadow = type !== "acid"; o.lift = type === "acid" ? 0.045 + rand() * 0.01 : 0;
  if (type === "acid") o.view.scale.set(o.r, 1, o.r * 1.15); if (type === "wreck") o.view.rotation.y = span(-0.35, 0.35) + (rand() < 0.5 ? Math.PI : 0); scene.add(o.view); S.items.push(o); return o;
}
function drop(o) { if (!o.view) return; scene.remove(o.view); if (o.type === "crate") o.view.traverse((m) => { if (m.material && m.material !== crateMat) { if (m.material.map === o.num.t) o.num.t.dispose(); m.material.dispose(); } if (m === o.box) m.geometry.dispose(); }); o.view = null; }

// ---- Marks: the squad's count and floating words ----------------------------------------------------------------------------
const marks = $("marks"), v3 = new THREE.Vector3(), badge = document.createElement("div"); badge.className = "badge"; marks.append(badge); const pops = [];
const onScreen = (x, y, z) => { v3.set(x, y, z).project(camera); return [(v3.x + 1) / 2 * innerWidth, (1 - v3.y) / 2 * innerHeight, v3.z < 1]; };
function pop(text, x, z, colour, size = 26, y = 2.4) { let p = pops.find((q) => q.t <= 0); if (!p) { if (pops.length > 26) return; p = { el: document.createElement("div") }; p.el.className = "pop"; marks.append(p.el); pops.push(p); } Object.assign(p, { t: 0.9, x, y, z }); p.el.textContent = text; p.el.style.color = colour; p.el.style.fontSize = size + "px"; p.el.hidden = false; }

// ---- State --------------------------------------------------------------------------------------------------------------------
const S = { phase: "loading", x: 0, tx: 0, n: 5, mile: 1, score: 0, gun: 0, time: 0, dist: 0, zombies: [], items: [], bullets: [], fallen: [], rocks: [], men: [], crew: {}, boss: null, charge: 0, slow: 0, hurt: 0, streak: 0 };
const keys = {}, turns = { two: false, turn: 0, scores: [0, 0], waiting: false }; let pointerX = null, padX = 0, padPush = false, bannerFor = 0, assets = null;
const milesLong = () => 380 + 45 * Math.min(S.mile, 8), tough = () => 2.15 ** (S.mile - 1), biteOf = (z) => Math.round(KINDS[z.kind].bite * (1 + 0.6 * (S.mile - 1) + S.n * 0.012)), level = (id) => S.crew[id] ?? 0;
const damageOf = () => GUNS[S.gun].dmg * (1 + 0.1 * shop.power) * 1.25 ** level("damage"), rateOf = () => GUNS[S.gun].rate * 1.2 ** level("rate");
const spot = (i) => { const n = Math.min(S.n, SHOWN), r = 0.52 * Math.sqrt(i + 0.4), a = i * 2.39996, R = 0.52 * Math.sqrt(n), k = Math.min(1, 2.7 / R); return [Math.cos(a) * r * k, Math.sin(a) * r * Math.min(1.25, 1 / k)]; };
const firepower = () => S.n * damageOf() * rateOf() * (GUNS[S.gun].pellets ?? 1);
const halfWidth = () => Math.min(2.7, 0.52 * Math.sqrt(Math.min(S.n, SHOWN))) + 0.3, front = () => -halfWidth();

function clearRoad() { S.items.forEach(drop); S.items = []; S.zombies = []; S.bullets = []; S.rocks.forEach((r) => { scene.remove(r.mesh, r.mark); }); S.rocks = []; S.fallen = []; S.boss = null; S.flip = 1; S.hold = 0; S.truck = null; S.road = "open"; stripe.visible = false; if (assets) assets.colossus.view.visible = false; }
function newRun() {
  sfx.ensure(); clearRoad(); if (turns.two && turns.waiting) { turns.turn = 1; turns.waiting = false; } else if (turns.two) { turns.turn = 0; turns.scores = [0, 0]; }
  Object.assign(S, { n: 5 + shop.crew * 2, mile: 1, score: 0, gun: 0, crew: {}, charge: 0, x: 0, tx: 0, men: [], kills: 0, newBest: false, scrap: 0 }); startMile(true);
}
function planMile() {
  if (PLANS[S.mile - 1]) return PLANS[S.mile - 1]; const pool = Object.keys(ROADS).filter((r) => r !== "open").sort(() => rand() - 0.5); return pool.slice(0, S.mile > 6 ? 4 : 3);
}
function startMile(now) {
  clearRoad(); Object.assign(S, { phase: "playing", dist: 0, bossDone: false, clearFor: 0, nextPack: 14, nextCrate: 34, nextGate: 0, nextBrute: S.mile > 1 ? 150 : 1e9, fire: 0, timers: {}, slow: 0, streak: 0, gunsGiven: 0, stretch: -1, plan: planMile(), nextWreck: 0 }); setZone(ZONES[(S.mile - 1) % ZONES.length], now);
  $("card").hidden = $("chooser").hidden = true; $("hud").hidden = $("strike").hidden = false; canvas.focus(); banner(`Mile ${S.mile}`, ZONES[(S.mile - 1) % ZONES.length].name, false, 2); crewChips();
  for (let z = -26; z > FAR; z -= 11) nextGates(0, 0, z); pack(4, -6, -1.4, -48, 8); // something in reach from the first second
}
function banner(title, line, danger, time) { const b = $("banner"); b.children[0].textContent = title; b.children[1].textContent = line; b.classList.toggle("danger", !!danger); b.hidden = false; bannerFor = time; }
function crewChips() { $("crew").replaceChildren(...Object.entries(S.crew).map(([id, l]) => { const d = document.createElement("div"); d.className = "chip"; d.style.color = byId[id].c; d.textContent = byId[id].name + (l > 1 ? ` ×${l}` : ""); return d; })); }

// ---- What comes down the road -----------------------------------------------------------------------------------------------------
function zombie(kind, x, z) { const k = KINDS[kind], hp = k.hp * tough(); S.zombies.push({ kind, x: x * S.flip, z, hp, max: hp, scale: k.scale * span(0.93, 1.08), r: k.r, pace: k.speed * span(0.8, 1.2) * (1 + 0.09 * Math.min(S.mile - 1, 9)), phase: rand() * 9, shade: span(0.75, 1.15), look: kind === "bloater" || kind === "riot" ? 1 : kind === "screamer" ? 0 : kind === "brute" ? 0 : rand() < 0.72 ? 0 : 1, flash: 0, sway: rand() * 6 }); }
function pack(n, x0, x1, z, deep, mix = {}) { for (let i = 0; i < n; i++) { const r = rand(); let kind = "walker", sum = 0; for (const k in mix) if (r < (sum += mix[k])) { kind = k; break; } zombie(kind, span(x0, x1), z - rand() * deep); } }
function gate(x, w, kind, value, z = FAR) { const o = { type: "gate", x: x * S.flip, w, z, kind, value }; o.label = kind === "times" ? `×${value}` : kind === "horde" ? `☠ +${value}` : value < 0 ? "−" + -value : `+${value}`; gateView(o); S.items.push(o); return o; }
function crate(z = FAR) {
  const guns = S.gun < Math.min(GUNS.length - 1, 1 + S.mile) && (S.gunsGiven === 0 || rand() < 0.45), o = { type: "crate", x: span(-4.4, -2.8) * S.flip, z, prize: "troops" };
  if (guns) { o.prize = "gun"; o.gun = S.gun + 1; S.gunsGiven++; } else { const r = rand(); o.prize = r < 0.5 ? "troops" : r < 0.75 ? "strike" : "scrap"; }
  o.hp = o.max = Math.round((26 + S.dist * 0.42) * tough() * (guns ? 1.35 : 0.85)); crateView(o); S.items.push(o); return o;
}
function nextGates(d, at, z) {
  const r = rand(), more = Math.floor((S.mile - 1) / 3);
  if (r < 0.14 && at > 0.12) { const left = rand() < 0.5, x = left ? 2.1 : 5.1; gate(x, 2.8, "horde", 6 + 3 * S.mile, z); gate(7.2 - x, 2.8, "add", 1 + more, z); return 20; }
  if (r < 0.19 && at > 0.3 && S.lastTimes !== S.mile) { S.lastTimes = S.mile; gate(span(2.2, 5), 2.4, "times", 2, z); }
  else if (S.road === "slide" && z === FAR) { const good = rand() < 0.5, o = gate(3.6, 2.6, good ? "more" : "add", (good ? 4 : 2) + more, z); o.home = o.x; o.slide = 1 + rand() * 6; }
  else if (r < 0.4) gate(rand() < 0.5 ? 2.1 : 5.1, 2.8, "more", 3 + more, z); else gate(3.6, 5.8, "add", (rand() < 0.3 ? 2 : 1) + more, z);
  return 11;
}
function mixNow(at) { const m = S.mile; return { runner: m > 1 || at > 0.5 ? 0.14 + 0.03 * Math.min(m, 6) : 0, bloater: m > 1 || at > 0.6 ? 0.07 : 0, riot: m > 2 ? 0.1 : 0, screamer: m > 3 ? 0.035 : 0 }; }
function beginStretch(road) {
  S.road = road; S.flip = road === "swap" ? -1 : 1; S.nextWreck = S.dist; const r = ROADS[road]; if (r.name) { banner(r.name, r.line, true, 2.4); sfx.warn(); }
  if (road === "hold") { S.hold = 22; S.holdPack = 0; S.drops = 2; } if (road === "truck") S.truck = thing("truck", -LANE, FAR, { t: 0, hp: firepower() * 5.5, max: 1, drop: 2 });
}
/** What a stretch adds to the usual road. Returns true if it replaces the usual zombies and gates. */
function roadwork(d, at) {
  const m = S.mile, road = S.road;
  if (road === "wrecks" && d > S.nextWreck) { S.nextWreck = d + 19; const row = any([[-5.2], [5.2], [-5.2, 5.2], [-5.2, -1.9], [1.9, 5.2], [-1.9], [1.9]]); for (const x of row) thing("wreck", x + span(-0.2, 0.2), FAR); const free = [-5.2, -1.9, 1.9, 5.2].filter((x) => !row.includes(x)); if (rand() < 0.75) thing("barrel", any(free), FAR - 8, { hp: 5 * tough() }); }
  if (road === "acid" && d > S.nextWreck) { S.nextWreck = d + 12; const x = span(-5.4, 5.4); thing("acid", x, FAR, { r: span(1.4, 2.1) }); if (rand() < 0.5) thing("acid", x > 0 ? x - 7 : x + 7, FAR - 4, { r: span(1, 1.6) }); }
  if (road === "stampede") { if (d > S.nextPack && S.zombies.length < 150) { S.nextPack = d + 13; pack(5 + Math.min(12, m * 2), -6.2, -1.1, FAR, 9, { runner: 0.85 }); pack(2 + Math.min(7, m), 1.2, 6.2, FAR, 9, { runner: 0.85 }); } if (d > S.nextGate) { S.nextGate = d + 24; gate(rand() < 0.5 ? 2.1 : 5.1, 2.8, "more", 5 + Math.floor(m / 2)); } return true; }
  if (road === "charge" && d > S.nextGate) { S.nextGate = d + 23; const o = gate(3.6, 5.8, "minus", -(4 + m)); o.hits = 0; o.each = firepower() * 0.13; o.top = 7 + 2 * Math.min(m, 8); }
  return false;
}
function spawn() {
  const L = milesLong(), at = S.dist / L, d = S.dist, busy = S.zombies.length, part = Math.floor(S.dist / (L - 95) * S.plan.length); if (part !== S.stretch && part < S.plan.length && !S.boss && !S.bossDone) { S.stretch = part; beginStretch(S.plan[part]); }
  if (S.boss || S.bossDone) { if (S.boss && d > S.nextPack && busy < 60) { S.nextPack = d + 24; pack(6 + S.mile * 2, -6.2, -1.1, FAR, 10, { runner: 0.25 }); } if (S.boss && d > S.nextGate) { S.nextGate = d + 26; gate(-3.6, 5.6, "add", 2 + Math.floor(S.mile / 2)); } return; }
  if (S.hold > 0) return; if (roadwork(d, at)) return;
  if (d > S.nextPack && busy < 170) { S.nextPack = d + span(20, 27); pack(Math.round((5 + at * 25) * (1 + 0.16 * Math.min(S.mile - 1, 9))), -6.3, -1.1, FAR, 17, mixNow(at)); }
  if (d > S.nextCrate) { S.nextCrate = d + span(58, 78); crate(); }
  if (d > S.nextGate) S.nextGate = d + nextGates(d, at, FAR);
  if (d > S.nextBrute && S.mile > 1) { S.nextBrute = d + span(90, 140) / (1 + 0.25 * (S.mile - 2)); zombie("brute", rand() < 0.6 ? span(2, 5.2) : span(-5.2, -2), FAR); }
  if (d > L - 95 && !S.boss) callBoss();
}
/** The squad stands still while they come from both lanes, with a crate or two dropped in front. */
function holdOut(dt) {
  if (!(S.hold > 0)) return; S.hold -= dt; S.holdPack -= dt; const m = S.mile;
  if (S.holdPack <= 0 && S.hold > 5) { S.holdPack = 2.3; const left = rand() < 0.55, n = 6 + Math.min(16, m * 2); pack(n, left ? -6.2 : 1.1, left ? -1.1 : 6.2, -66, 8, { ...mixNow(1), runner: 0.3 }); }
  if (S.drops && S.hold < 7 * S.drops) { S.drops--; const o = crate(-22); o.x = rand() < 0.5 ? -LANE : LANE; o.hp = o.max = Math.round(firepower() * 1.1); o.fall = 1; sfx.jet(); }
  if (S.hold <= 0) { const n = 6 + 2 * m; gain(n, S.x, "#9fe07a"); S.charge = Math.min(1, S.charge + 0.3); S.score += 300 * m; banner("The road is clear", `+${n} soldiers for holding it`, false, 2); sfx.big(); S.dist = Math.max(S.dist, (S.stretch + 1) / S.plan.length * (milesLong() - 95)); S.nextPack = S.nextGate = S.dist; }
}
function callBoss() { // its strength follows the squad's, so it is always a fight
  const kind = BOSSES[S.mile - 1] ?? any(BOSSES.filter((b) => b.id !== S.lastBoss)); S.lastBoss = kind.id; S.flip = 1; S.road = "open";
  const hp = Math.round((500 * 2.15 ** (S.mile - 1) + 11 * firepower()) * kind.hp); $("bossname").textContent = kind.name.toUpperCase(); assets.colossus.dress(kind); S.boss = { kind: kind.id, name: kind.name, y: 0, hp, max: hp, x: LANE, z: FAR - 4, act: "walk", t: 0, next: 5, flash: 0 }; assets.colossus.view.visible = true; assets.colossus.play("walk", 0.9); banner(kind.name.toUpperCase(), kind.line, true, 2.6); sfx.roar();
}

// ---- Rules, one step ------------------------------------------------------------------------------------------------------------------
function lose(n, x, z, why) {
  if (S.phase !== "playing" || S.n <= 0) return; n = Math.min(S.n, Math.max(1, Math.round(n))); S.n -= n; S.lost = (S.lost ?? 0) + n; S.hurt = Math.min(1, S.hurt + 0.25 + n * 0.03); S.streak = 0; sfx.bite(); pop("−" + n, x, z, "#ff5a4a", 24 + Math.min(16, n));
  for (let i = 0; i < Math.min(n, 8); i++) { const m = S.men.pop(); if (m && S.men.length >= Math.min(S.n, SHOWN)) S.fallen.push({ x: S.x + m.x, z: m.z, t: 0, spin: span(-0.6, 0.6) }); else if (m) { S.men.push(m); break; } } puffs.burst(x, 1, z, C.blood, 7, 2.4, 0.3, 0.5);
  if (S.n <= 0) over(why);
}
function gain(n, x = S.x, colour = "#8ed0ff") { S.n = Math.min(999, S.n + n); pop("+" + n, x, -1, colour, 28); ring(S.x, 0, C.blue, halfWidth() + 1.4); }
function hurt(z, amount, through) {
  if (z.kind === "riot" && !through) amount *= 0.5; z.hp -= amount; z.flash = 0.5; if (z.hp > 0) return false; z.dead = true; const k = KINDS[z.kind]; S.kills++; S.score += k.score * (S.push ? 1.5 : 1); S.charge = Math.min(1, S.charge + (z.kind === "brute" ? 6 : 1) * (1 + 0.15 * shop.radio) / STRIKE_KILLS);
  puffs.burst(z.x, 1 * z.scale, z.z, C.goo, z.kind === "brute" ? 18 : 5, 2.2, 0.26 * z.scale, 0.5); S.fallen.push({ zombie: z, x: z.x, z: z.z, t: 0, spin: span(-0.5, 0.5) }); if (S.fallen.length > 70) S.fallen.shift(); sfx.splat();
  if (z.kind === "bloater") { explode(z.x, z.z, 0.8, C.toxic); for (const o of S.zombies) if (!o.dead && Math.hypot(o.x - z.x, o.z - z.z) < 2.6) hurt(o, 9 * tough()); } if (z.kind === "brute") { S.scrap += 3; pop("+3 scrap", z.x, z.z, "#ffd27a", 22); } return true;
}
function blast(x, z, r, amount) { for (const o of S.zombies) if (!o.dead && Math.hypot(o.x - x, o.z - z) < r + o.r) hurt(o, amount, true); for (const o of S.items) if (o.type === "barrel" && !o.gone && Math.hypot(o.x - x, o.z - z) < r + 0.5) hitThing(o, amount); else if (o.type === "truck" && Math.abs(o.x - x) < r + 1.4 && Math.abs(o.z - z) < r + 3) hitThing(o, amount); else if (o.each && Math.abs(o.x - x) < r + 2.8 && Math.abs(o.z - z) < r) hitGate(o, amount); for (const o of S.items) if (o.type === "crate" && !o.gone && Math.abs(o.x - x) < r + 1.5 && Math.abs(o.z - z) < r + 0.9) hitCrate(o, amount); if (S.boss && Math.hypot(S.boss.x - x, S.boss.z - z) < r + 1.8) hitBoss(amount); }
function hitCrate(o, amount) {
  o.hp -= amount; o.shake = 0.12; sfx.crack(); if (o.hp > 0 || o.gone) return; o.gone = true; puffs.burst(o.x, 1, o.z, C.wood, 22, 4.5, 0.3, 0.7, 4); ring(o.x, o.z, C.gold, 3); S.score += 100;
  if (o.prize === "gun") { if (o.gun > S.gun) { S.gun = o.gun; gunMesh.geometry = GUN_GEO[S.gun]; pop(GUNS[S.gun].name + "!", o.x, o.z, "#ffd27a", 34); sfx.weapon(); } } else if (o.prize === "troops") { gain(5 + S.mile, o.x, "#9fe07a"); sfx.big(); } else if (o.prize === "strike") { S.charge = Math.min(1, S.charge + 0.5); pop("Airstrike charge", o.x, o.z, "#ffc53d", 26); sfx.pick(); } else { const k = 5 + 2 * S.mile; S.scrap += k; pop(`+${k} scrap`, o.x, o.z, "#d7dce4", 26); sfx.pick(); }
}
function hitThing(o, amount) {
  if (o.gone) return; o.hp -= amount; if (o.type === "truck") sfx.crack(); if (o.hp > 0) return; o.gone = true;
  if (o.type === "barrel") { explode(o.x, o.z, 1.2); blast(o.x, o.z, 3.4, 16 * tough()); return; }
  explode(o.x, o.z, 1.8); S.truck = null; S.score += 500 * S.mile; const n = 8 + 3 * S.mile; gain(n, o.x, "#9fe07a"); S.scrap += 5 + S.mile; banner("Truck stopped", `+${n} soldiers · +${5 + S.mile} scrap`, false, 2); sfx.big(); if (S.gun < GUNS.length - 1) { S.gun++; gunMesh.geometry = GUN_GEO[S.gun]; pop(GUNS[S.gun].name + "!", S.x, -4, "#ffd27a", 34); sfx.weapon(); }
}
function hitBoss(amount) {
  const b = S.boss; if (!b || b.act === "die" || b.under) return; b.hp -= amount; b.flash = 0.12; if (b.hp > 0) return; b.act = "die"; b.t = 0; S.bossDone = true; S.score += 1500 * S.mile; S.scrap += 12 + 8 * S.mile; S.slow = 1.3; S.clearFor = 3.2; explode(b.x, b.z, 2.2); sfx.win(); assets.colossus.play("die", 1, false); b.y = 0; stripe.visible = false;
  for (const z of S.zombies) if (!z.dead) hurt(z, 1e9); for (const r of S.rocks) r.dud = true; banner(`Mile ${S.mile} cleared`, `+${fmt(1500 * S.mile)} points · +${12 + 8 * S.mile} scrap`, false, 3);
}
function airstrike() {
  if (S.phase !== "playing" || S.charge < 1 || S.bossDone) { return; } S.charge = 0; sfx.jet(); banner("Airstrike", "Heads down", false, 1.1);
  for (let i = 0; i < 12; i++) S.rocks.push({ bomb: true, x: (i % 2 ? 1 : -1) * span(1.6, 5.6), z: -9 - i * 4.6, t: -0.5 - i * 0.09, time: 0.35 });
}
function fire(dt) {
  const g = GUNS[S.gun], shooters = Math.min(S.men.length, 20); if (!shooters) return; S.fire += dt * rateOf() * shooters; let shots = Math.min(24, Math.floor(S.fire)); S.fire -= Math.floor(S.fire); if (!shots) return; sfx.shot(S.gun);
  const power = damageOf() * S.n / shooters;
  while (shots-- > 0) { const m = S.men[S.shooter = ((S.shooter ?? 0) + 1) % shooters]; m.kick = 1; for (let p = 0; p < (g.pellets ?? 1); p++) if (S.bullets.length < BULLETS) S.bullets.push({ x: S.x + m.x, z: m.z - 1, y: 1.35, vx: g.pellets ? (p - 1) * 3.4 : span(-0.5, 0.5), left: power, gun: S.gun, from: m.z }); if (rand() < 0.5) sparks.add(S.x + m.x + 0.1, 1.4, m.z - 1.15, 0, 0, -2, C.hot, 0.06, 0.34, 0); }
}
function moveBullets(dt) {
  for (const b of S.bullets) {
    const g = GUNS[b.gun] , z0 = b.z; b.z -= g.speed * dt; b.x += b.vx * dt; if (b.z < -64 || Math.abs(b.x) > 7.4) { b.gone = true; continue; }
    if (z0 < SPLIT && Math.abs(b.x) < 0.25) { b.gone = true; continue; }
    const targets = []; for (const z of S.zombies) if (!z.dead && z.z < z0 + 0.5 && z.z > b.z - 0.4 && Math.abs(z.x - b.x) < z.r + 0.1) targets.push(z);
    for (const o of S.items) { if (o.gone) continue; const reach = o.type === "crate" ? 1 : o.type === "truck" ? 3.3 : 0, wide = o.type === "crate" ? 1.55 : o.type === "truck" ? 1.4 : o.type === "barrel" ? 0.6 : o.each && o.value < o.top ? 2.9 : 0; if (wide && o.z + reach < z0 + 0.4 && o.z + reach > b.z && Math.abs(o.x - b.x) < wide) targets.push(o); }
    const boss = S.boss; if (boss && boss.act !== "die" && !boss.under && boss.z + 0.6 < z0 && boss.z + 0.6 > b.z && Math.abs(boss.x - b.x) < 1.7) targets.push(boss); if (!targets.length) continue; targets.sort((p, q) => q.z - p.z);
    for (const t of targets) {
      if (g.splash) { explode(t.x, t.z, 0.55); blast(b.x, t.z, g.splash, b.left); b.gone = true; break; }
      const full = b.left; if (!g.pierce) b.left -= Math.max(0, t.hp); if (t === boss) hitBoss(full); else if (t.type === "gate") { hitGate(t, full); b.left = 0; } else if (t.type) (t.type === "crate" ? hitCrate : hitThing)(t, full); else hurt(t, full); if (rand() < 0.4) sparks.burst(b.x, 1.2, t.z + 0.4, t.type ? C.hot : C.fire, 2, 2.5, 0.16, 0.2); if (g.pierce ? t.type || t === boss : b.left <= 0) { b.gone = true; break; }
    }
  }
  S.bullets = S.bullets.filter((b) => !b.gone);
}
const every = (id, time, dt) => { const t = S.timers; t[id] = (t[id] ?? time * 0.5) + dt; if (t[id] < time) return false; t[id] = 0; return true; };
function specialists(dt) {
  const near = (ok) => { let bestZ = null; for (const z of S.zombies) if (!z.dead && z.z > -60 && ok(z) && (!bestZ || z.z > bestZ.z)) bestZ = z; return bestZ; };
  if (level("medic") && S.lost > 0 && every("medic", medicTime(level("medic")), dt)) { S.lost--; gain(1, S.x, "#f2f5f7"); }
  if (level("flamer")) { const reach = flameReach(level("flamer")), w = halfWidth() + 0.6; S.flaming = false; for (const z of S.zombies) if (!z.dead && z.z > front() - reach && z.z < 1 && Math.abs(z.x - S.x) < w + (front() - z.z) * 0.12) { S.flaming = true; hurt(z, 5.5 * level("flamer") * tough() * dt, true); } if (S.boss && S.boss.z > front() - reach - 1 && Math.abs(S.boss.x - S.x) < w + 2) { S.flaming = true; hitBoss(14 * level("flamer") * tough() * dt); }
    if (S.flaming) for (let i = 0; i < 3; i++) sparks.add(S.x + span(-0.4, 0.4), 1.2, front(), span(-1.5, 1.5), span(-0.6, 0.8), -reach * 1.9, rand() < 0.5 ? C.fire : C.hot, 0.5, span(0.5, 1), 1.5, 1.6); }
  if (level("sniper") && every("sniper", sniperTime(level("sniper")), dt)) { let t = S.boss && S.boss.act !== "die" && S.boss.z > -70 ? S.boss : null; if (!t) for (const z of S.zombies) if (!z.dead && z.z > -60 && (!t || z.hp > t.hp)) t = z; if (t) { const d = 24 * tough() * level("sniper"); S.beam = { x: t.x, z: t.z, t: 0.16 }; sfx.shot(5); if (t === S.boss) hitBoss(d); else hurt(t, d, true); } }
  if (level("bomber") && every("bomber", bomberTime(level("bomber")), dt)) { let bestAt = null, most = 0; for (const z of S.zombies) if (!z.dead && z.z > -40 && z.z < -4) { let c = 0; for (const o of S.zombies) if (Math.hypot(o.x - z.x, o.z - z.z) < 2.6) c++; if (c > most) { most = c; bestAt = z; } } bestAt ??= S.boss && S.boss.z > -45 ? S.boss : null; if (bestAt) S.rocks.push({ nade: true, x: bestAt.x, z: bestAt.z + 3, x0: S.x, z0: front(), t: 0, time: 0.7 }); }
  if (level("drone")) { const side = S.x < 0 ? 1 : -1; S.droneX = lerp(S.droneX ?? 0, side * LANE, 1 - Math.exp(-3 * dt)); if (every("drone", 0.16, dt)) { const t = near((z) => z.x * side > 0) ?? near(() => true); const d = 1.9 * tough() * level("drone") * (1 + S.mile * 0.1); if (t) { sparks.add(t.x, 1.2, t.z, 0, 1, 0, C.hot, 0.12, 0.7, 0); S.droneShot = { x: t.x, z: t.z, t: 0.07 }; hurt(t, d); } else if (S.boss && S.boss.z > -60) { S.droneShot = { x: S.boss.x, z: S.boss.z, t: 0.07 }; hitBoss(d); } } }
}
const act = (b, name, clip, speed = 1, loop = false) => { b.act = name; b.t = 0; b.done = false; if (clip) assets.colossus.play(clip, speed, loop); };
const heavyHit = (share) => (3 + S.n * share) * (1 - guardChance(level("guard")) * 0.6);
// The Ram: picks your place on the road, paints it red, then runs it.
function ram(b, dt, rage) {
  if (b.act === "walk") { b.z += (b.z < -44 ? 9 : 1.2) * dt; b.x += clamp(S.x - b.x, -1, 1) * 2 * dt; b.next -= dt; if (b.z > -46 && b.next <= 0) { act(b, "aim", "slam", 1.3); b.x0 = b.x; b.to = clamp(S.x, -5.2, 5.2); sfx.warn(); } }
  else if (b.act === "aim") { b.x = lerp(b.x0, b.to, Math.min(1, b.t * 2.5)); if (b.t > (rage ? 0.85 : 1.15)) { act(b, "charge", "walk", 3.2, true); sfx.roar(); } }
  else if (b.act === "charge") { b.z += (rage ? 46 : 38) * dt; puffs.burst(b.x, 0.3, b.z - 1, C.dust, 1, 3, 0.6, 0.5); if (!b.done && b.z > -1.5) { b.done = true; shake = 0.45; if (Math.abs(b.x - S.x) < 1.5 + halfWidth() * 0.65) lose(heavyHit(0.2), S.x, 0, "Run down by the Ram"); } if (b.z > 7) act(b, "leap", "slam", 1.2); }
  else if (b.act === "leap") { const k = Math.min(1, b.t / 1.3); b.z = lerp(7, -40, k); b.y = Math.sin(k * Math.PI) * 11; if (k === 1) { b.y = 0; shake = 0.4; ring(b.x, b.z, C.rock, 5); sfx.boom(1.2); act(b, "walk", "walk", 0.9, true); b.next = rage ? 1.6 : 2.6; } }
  stripe.visible = b.act === "aim" || b.act === "charge"; if (stripe.visible) { stripe.position.x = b.act === "aim" ? b.to : b.x; stripe.material.opacity = b.act === "aim" ? 0.25 + 0.2 * Math.sin(b.t * 18) : 0.3; }
}
// The Spitter: keeps its distance, weaving, and covers the road in acid.
function spitter(b, dt, rage) {
  b.z += (b.z < -40 ? 7 : 0.8) * dt; b.weave = (b.weave ?? 0) + dt * (rage ? 0.95 : 0.65); if (b.z > -46) b.x += (Math.sin(b.weave) * 4.6 - b.x) * Math.min(1, 2 * dt); b.next -= dt; b.call = (b.call ?? 7) - dt;
  if (b.z > -52 && b.next <= 0) { b.next = rage ? 1.7 : 2.5; sfx.splat(); assets.colossus.play("slam", 1.5, false); b.again = 1; const n = rage ? 3 : 2; for (let i = 0; i < n; i++) S.rocks.push({ acid: true, x: clamp(S.x + (i ? (i === 1 ? -1 : 1) * span(2.8, 4.6) : 0), -5.8, 5.8), z: 0, x0: b.x, z0: b.z, t: 0, time: 1.45, r: 1.8 }); }
  if (b.again > 0 && (b.again -= dt) <= 0) assets.colossus.play("walk", 0.9);
  if (b.call <= 0 && b.z > -52) { b.call = 7.5; sfx.roar(); pack(5 + Math.min(10, S.mile), -6, 6, b.z - 8, 6, { runner: 0.8 }); }
}
// The Digger: under the road it can't be hurt; it comes up where the ground was shaking.
function digger(b, dt, rage) {
  if (b.act === "walk") { b.z += (b.z < -34 ? 9 : 1.6) * dt; b.next -= dt; if (b.z > -36 && b.next <= 0) act(b, "dive", "slam", 1.2); }
  else if (b.act === "dive") { b.y = -Math.max(0, b.t - 0.5) * 9; puffs.burst(b.x, 0.2, b.z, C.dust, 1, 4, 0.7, 0.6); if (b.t > 1.2) { act(b, "under"); b.under = true; b.x = S.x; } }
  else if (b.act === "under") { const lock = rage ? 1.1 : 1.4; if (b.t < lock) b.x += clamp((S.x - b.x) * 6, -9, 9) * dt; b.z = -1; b.y = -8; shake = Math.max(shake, 0.12); puffs.burst(b.x, 0.1, 0, C.dust, 1, 2.5, 0.5, 0.5); if (!S.rocks.some((r) => r.dig)) S.rocks.push({ dig: true, x: b.x, z: 0, x0: b.x, z0: 0, t: 0, time: lock + 0.65, r: 2.6 }); for (const r of S.rocks) if (r.dig) r.x = b.x;
    if (b.t > lock + 0.65) { b.under = false; b.z = -4.5; act(b, "rise", "punch", 1); explode(b.x, 0, 1.6, C.rock); if (Math.abs(b.x - S.x) < 2.2 + halfWidth() * 0.6) lose(heavyHit(0.2), S.x, 0, "The Digger came up underneath"); } }
  else if (b.act === "rise") { b.y = Math.min(0, -4 + b.t * 14); if (b.t > (rage ? 1.7 : 2.4)) { act(b, "retreat", "slam", 1.2); b.z0 = b.z; } }
  else if (b.act === "retreat") { const k = Math.min(1, b.t / 1.1); b.z = lerp(b.z0, -33, k); b.y = Math.sin(k * Math.PI) * 9; if (k === 1) { b.y = 0; b.next = rage ? 1.6 : 2.8; act(b, "walk", "walk", 0.9, true); ring(b.x, b.z, C.rock, 4); sfx.boom(1); } }
}
function boss(dt, v) {
  const b = S.boss; if (!b) return; b.t += dt; b.flash = Math.max(0, b.flash - dt * 3); if (b.act === "die") { b.z += v * dt * 0.4; return; } const rage = b.hp < b.max * 0.4, stop = front() - 3.4;
  if (b.kind === "ram") return ram(b, dt, rage); if (b.kind === "digger") return digger(b, dt, rage); if (b.kind === "spitter" && b.z < stop) return spitter(b, dt, rage);
  if (b.act === "walk") { b.z = Math.min(stop, b.z + (b.z < -46 ? 7 : rage ? 2.5 : 1.75) * dt); b.next -= dt; if (b.z >= stop - 0.1) { b.act = "punch"; b.t = 0; b.done = false; assets.colossus.play("punch", 1.1, false); } else if (b.next <= 0 && b.z > -56) { b.act = "throw"; b.t = 0; b.done = false; assets.colossus.play("slam", 1.15, false); } }
  else if (b.act === "throw") { if (!b.done && b.t > 0.9) { b.done = true; sfx.warn(); const n = rage ? 3 : S.mile > 2 ? 2 : 1; for (let i = 0; i < n; i++) S.rocks.push({ x: clamp(S.x + (i === 0 ? 0 : (i === 1 ? -1 : 1) * span(3, 4.5)), -5.8, 5.8), z: 0, x0: b.x, z0: b.z, t: 0, time: 1.35, r: 2 }); } if (b.t > 1.7) { b.act = "walk"; b.next = (rage ? 2.6 : 4.2) / (1 + 0.08 * Math.min(S.mile - 1, 8)); assets.colossus.play("walk", rage ? 1.35 : 0.9); } }
  else if (b.act === "punch") { if (!b.done && b.t > 0.5) { b.done = true; const hit = Math.abs(b.x - S.x) < 3 + halfWidth(); shake = 0.5; ring(b.x, b.z + 2.6, C.rock, 5); puffs.burst(b.x, 0.3, b.z + 2.6, C.dust, 16, 5, 0.7, 0.7); sfx.boom(1.3); if (hit) lose(heavyHit(0.22), S.x, -1, b.name + " broke the squad"); } if (b.t > 1.35) { b.act = "walk"; b.next = 3; assets.colossus.play("walk", 1); } }
  if (b.z > -16) b.x += clamp(S.x - b.x, -1, 1) * 2.1 * dt; // past the barrier it comes for you
}
function step(dt) {
  S.time += dt; const alive = S.phase === "playing";
  S.push = alive && !S.boss && !S.bossDone && (keys.up || padPush); const want = !alive || S.hold > 0 ? 0 : S.bossDone ? 5 : S.boss ? 4.2 : S.push ? 10.5 : 7; S.v = lerp(S.v ?? 7, want, 1 - Math.exp(-4 * dt)); const v = S.v; S.dist += v * dt; S.scroll = v * dt;
  if (alive) {
    const steer = padX || (keys.right ? 1 : 0) - (keys.left ? 1 : 0), room = EDGE - halfWidth() * 0.8; if (steer) { S.tx = clamp(S.x + steer * 2.4, -room, room); pointerX = null; } else if (pointerX !== null) S.tx = clamp(pointerX, -room, room); else S.tx = S.x;
    S.x += clamp((S.tx - S.x) * 9, -11.5, 11.5) * dt; S.x = clamp(S.x, -room, room);
    if (S.score > 0 || S.dist > 0) S.score += v * dt * (S.push ? 1.5 : 1); spawn(); holdOut(dt);
  }
  // The squad finds its places, then fires.
  const show = Math.min(S.n, SHOWN); while (S.men.length < show) S.men.push({ x: span(-1, 1), z: 3.5, phase: rand() * 3, kick: 0 }); if (S.men.length > show) S.men.length = show;
  S.men.forEach((m, i) => { const [x, z] = spot(i); m.x += (x - m.x) * Math.min(1, 7 * dt); m.z += (z - m.z) * Math.min(1, 7 * dt); m.kick = Math.max(0, m.kick - dt * 9); });
  if (alive && !S.bossDone) { fire(dt); specialists(dt); } moveBullets(dt); boss(dt, v);
  // Zombies come on; past the barrier's end they turn for the squad.
  const R = halfWidth(), bite = 1 - (1 - guardChance(level("guard"))) * (1 - 0.05 * shop.armor);
  for (const z of S.zombies) {
    if (z.dead) continue; z.flash = Math.max(0, z.flash - dt * 5); if (z.kind === "screamer" && z.z > -55 && (z.cry = (z.cry ?? rand() * 3) + dt) > 3.4) { z.cry = 0; ring(z.x, z.z, 0xff4a5a, 6); if (z.z > -35) sfx.bad(); for (const o of S.zombies) if (Math.hypot(o.x - z.x, o.z - z.z) < 6.5) o.mad = 2.5; } if (z.mad > 0) z.mad -= dt;
    z.z += (v + z.pace * (z.mad > 0 ? 2.4 : 1) + (S.hold > 0 && z.z < -15 ? 5 : 0)) * dt; if (z.z > SPLIT && alive) z.x += clamp(S.x - z.x, -1, 1) * (z.kind === "runner" ? 5 : 3.6) * dt; else z.x = clamp(z.x + Math.sin(S.time * 0.9 + z.sway) * 0.25 * dt, z.x < 0 ? -6.6 : 0.9, z.x < 0 ? -0.9 : 6.6);
    if (alive && z.z > -R - 0.5 && z.z < R + 0.4 && Math.abs(z.x - S.x) < R + z.r) { z.dead = true; const n = biteOf(z); if (rand() < bite) { pop("blocked", z.x, z.z, "#8ed0ff", 18); puffs.burst(z.x, 1, z.z, C.goo, 5, 2, 0.3, 0.4); } else lose(n, z.x, z.z, "The horde got through"); if (z.kind === "bloater") explode(z.x, z.z, 0.8, C.toxic); } else if (z.z > 7) z.dead = true;
  }
  S.zombies = S.zombies.filter((z) => !z.dead);
  for (const o of S.items) {
    const z0 = o.z; if (o.type === "truck") { drive(o, dt); if (o.gone || o.z < FAR - 20) { o.out = true; drop(o); } continue; } o.z += v * dt; if (o.slide) o.x = o.home + Math.sin(S.time * 1.3 + o.slide) * 1.5; if (o.gone || o.z > 9) { o.out = true; drop(o); continue; } if (!alive) continue;
    if (o.type === "gate" && z0 < -0.4 && o.z >= -0.4 && Math.abs(S.x - o.x) < o.w / 2 + 0.25) {
      o.out = true; drop(o); S.score += 25; const more = o.kind === "times" ? 0 : level("gates");
      if (o.kind === "minus") { if (o.value < 0) lose(Math.min(S.n - 1, -o.value) || 1, S.x, -1, "Lost at a locked gate"); }
      else if (o.kind === "times") { gain(Math.min(S.n * (o.value - 1), 15 + 15 * S.mile), S.x, "#ffc53d"); sfx.big(); sparks.burst(S.x, 0.5, 0, C.gold, 50, 5, 0.4, 0.9, 6); }
      else if (o.kind === "horde") { gain(o.value + more, S.x, "#ff9d9d"); sfx.bad(); pack(12 + 4 * S.mile, 1.1, 6.3, -58, 12, { runner: 0.35 }); banner("Pack loose!", "Coming down the gate lane", true, 1.2); } else { gain(o.value + more, S.x, o.kind === "more" ? "#d9b3ff" : "#8ed0ff"); sfx.gate(S.streak++); }
    } else if (o.type === "crate" && o.z > -R - 1 && z0 <= -R - 1 + v * dt && Math.abs(S.x - o.x) < 1.5 + R * 0.8) { o.gone = true; puffs.burst(o.x, 1, o.z, C.wood, 18, 4, 0.3, 0.6, 3); lose(2 + S.n * 0.25 * clamp(o.hp / o.max, 0.25, 1), S.x, -1, "Crushed by a crate"); }
    else if (o.type === "wreck" && !o.hit && o.z > -R - 2 && o.z < R && Math.abs(S.x - o.x) < 1.1 + R * 0.72) { o.hit = true; shake = 0.35; puffs.burst(o.x, 0.8, o.z + 2, C.dust, 12, 4, 0.5, 0.6); sfx.boom(0.8); lose(2 + S.n * 0.12, S.x, -1, "Broken on the wrecks"); }
    else if (o.type === "barrel" && o.z > -R - 0.5 && o.z < R && Math.abs(S.x - o.x) < 0.5 + R * 0.8) { hitThing(o, 1e9); lose(2 + S.n * 0.08, S.x, -1, "Blown up"); }
    else if (o.type === "acid" && Math.hypot(S.x - o.x, o.z) < o.r + R * 0.55) { o.bite = (o.bite ?? 0.2) - dt; if (o.bite <= 0) { o.bite = 0.3; lose(1 + S.n * 0.03, S.x, 0, "Melted in the acid"); } }
  }
  S.items = S.items.filter((o) => !o.out);
  for (const r of S.rocks) { r.t += dt; if (r.t < r.time || r.gone) continue; r.gone = true; if (r.dud) continue; if (r.bomb) { explode(r.x, r.z, 1.5); blast(r.x, r.z, 4.4, S.boss && !S.zombies.length ? S.boss.max * 0.02 : 40 * tough()); if (S.boss && S.boss.act !== "die" && Math.abs(r.x - S.boss.x) < 4 && Math.abs(r.z - S.boss.z) < 5) hitBoss(S.boss.max * 0.035); } else if (r.dig) continue; else if (r.acid) { puffs.burst(r.x, 0.4, r.z, C.toxic, 14, 4, 0.5, 0.6); sfx.splat(); thing("acid", r.x, r.z, { r: 1.5 }); if (Math.abs(r.x - S.x) < r.r + halfWidth() * 0.5) lose(heavyHit(0.08), S.x, 0, "Melted in the acid"); } else if (r.nade) { explode(r.x, r.z, 0.8); blast(r.x, r.z, 2.6, 13 * tough() * level("bomber")); } else { explode(r.x, r.z, 1, C.rock); if (Math.abs(r.x - S.x) < r.r + halfWidth() * 0.55) lose((2 + S.n * 0.16) * (1 - guardChance(level("guard")) * 0.6), S.x, 0, "Flattened by a boulder"); } }
  for (const r of S.rocks) if (r.gone) { if (r.mesh) scene.remove(r.mesh); if (r.mark) scene.remove(r.mark); } S.rocks = S.rocks.filter((r) => !r.gone);
  for (const f of S.fallen) { f.t += dt; f.z += v * dt; } S.fallen = S.fallen.filter((f) => f.t < 2.2 && f.z < 9);
  weather(dt); if (alive && S.bossDone && (S.clearFor -= dt) <= 0) offer();
}

/** The truck: catches the horde lane ahead of you, throws barrels out of the back, and leaves after a while. */
function drive(o, dt) {
  o.t += dt; const want = o.t < 15 ? -30 : FAR - 40; o.z += clamp(want - o.z, -16, 18) * Math.min(1, dt * 1.4); o.x = -LANE * S.flip + Math.sin(o.t * 1.1) * 1.5; if (o.max === 1) o.max = o.hp; if (rand() < dt * 14) puffs.add(o.x + 0.9, 0.5, o.z + 3.4, 0, 1, 4, C.smoke, 0.7, 0.5, 1, 1.2);
  if ((o.drop -= dt) <= 0 && o.t < 15 && o.z > -45) { o.drop = 2.4; thing("barrel", o.x, o.z + 4, { hp: 5 * tough() }); } if (o.z < FAR - 15) { S.truck = null; pop("It got away", 0, -30, "#ff9d9d", 30); }
}
function weather(dt) {
  const kind = ZONES[(S.mile - 1) % ZONES.length].weather; if (!kind) return; S.fall = (S.fall ?? 0) + dt * (kind === "rain" ? 150 : 60);
  for (; S.fall > 1; S.fall--) { const x = span(-13, 13), z = span(-42, 4); if (kind === "rain") sparks.add(x, span(7, 11), z, 0.6, -22, 0, C.rain, 0.5, 0.09, 0); else if (kind === "snow") puffs.add(x, span(4, 9), z, span(-1.5, 0.5), -2.2, 1, C.white, 2.6, 0.13, 0); else sparks.add(x, span(0, 5), z, span(-1, 2), span(0.6, 2.2), 1, rand() < 0.5 ? C.fire : C.hot, 1.8, 0.14, 0.4); }
}

// ---- Between miles, upgrades, cards -------------------------------------------------------------------------------------------------------
const pick = { list: [], at: 0, act: null, back: null };
function choose(title, line, hint, list, act, back, at = 0) {
  Object.assign(pick, { list, act, back, at: Math.min(at, list.length - 1) }); $("chooser-title").textContent = title; $("chooser-line").textContent = line; $("chooser-hint").textContent = hint; $("chooser-back").hidden = !back;
  $("choices").replaceChildren(...list.map((c, i) => { const b = document.createElement("button"); b.type = "button"; b.style.setProperty("--c", c.c); b.disabled = !!c.off; for (const [tag, text, cls] of [["span", c.icon, "icon"], ["b", c.name], ["span", c.text], ["small", c.foot]]) { const e = document.createElement(tag); e.textContent = text ?? ""; if (cls) e.className = cls; b.append(e); } b.addEventListener("pointerenter", () => mark(i)); b.addEventListener("click", () => { mark(i); take(); }); return b; }));
  $("chooser").hidden = false; $("card").hidden = true; mark(pick.at);
}
function mark(i) { pick.at = (i + pick.list.length) % pick.list.length; [...$("choices").children].forEach((b, k) => b.classList.toggle("on", k === pick.at)); }
function take() { const c = pick.list[pick.at]; if (c && !c.off) { sfx.ensure(); sfx.pick(); pick.act(c); } else sfx.bad(); }
function offer() {
  S.phase = "choose"; S.push = false; bannerFor = 0; $("banner").hidden = true; const hired = CARDS.filter((c) => c.crew && S.crew[c.id]), pool = CARDS.filter((c) => !(c.crew && hired.length >= 4 && !S.crew[c.id])), three = []; while (three.length < 3) { const c = any(pool); if (!three.includes(c) && !(three.length === 2 && !three.some((q) => q.crew) && !c.crew)) three.push(c); }
  S.offeredAt = performance.now(); choose(`Mile ${S.mile} cleared`, `${S.n} soldiers standing · ${S.scrap} scrap collected · choose one to take with you`, TOUCH ? "Tap one to take it" : "← → to look, Enter or Ⓐ to take it", three.map((c) => ({ id: c.id, icon: c.icon, name: c.name, c: c.c, text: c.text(level(c.id) + 1), foot: c.crew ? (level(c.id) ? `Level ${level(c.id) + 1}` : "Joins the squad") : level(c.id) ? `Taken ${level(c.id)}×` : "" })), (c) => { if (performance.now() - S.offeredAt < 350) return; if (c.id === "troops") S.n += troopCard(); else S.crew[c.id] = level(c.id) + 1; S.mile++; startMile(false); }, null);
}
function openShop(at = 0) {
  if (!["ready", "over", "shop"].includes(S.phase)) return; if (S.phase !== "shop") S.shopFrom = S.phase; S.phase = "shop";
  choose("Upgrades", `${fmt(shop.scrap)} scrap · kept between runs`, "Scrap comes from crates, brutes and the Colossus", SHOP.map((u) => { const l = shop[u.id], full = l >= u.max; return { id: u.id, icon: u.icon, name: u.name, c: u.c, text: full ? u.text(l) : `${l ? `Now: ${u.text(l)}. ` : ""}Next: ${u.text(l + 1)}`, foot: full ? "Complete" : `${price(l)} scrap`, off: full || shop.scrap < price(l) }; }), (c) => { shop.scrap -= price(shop[c.id]); shop[c.id]++; store.set("shop", shop); openShop(pick.at); }, closeShop, at);
}
function closeShop() { S.phase = S.shopFrom; $("chooser").hidden = true; $("card").hidden = false; }
$("chooser-back").addEventListener("click", () => pick.back?.());
function setTwo(on) { if (turns.two === on || S.phase !== "ready") return; turns.two = on; sfx.ensure(); $("card-hint").textContent = on ? "2 players, taking turns: player 1 plays a run, then player 2 · Space or Ⓐ to start · 1 for one player" : "Press Space to start · 2 players: Ⓐ on a second controller, or press 2"; }
function card(title, line, hint, button) { const home = !title; $("logo").hidden = !home; $("card-title").hidden = home; $("card-title").textContent = title ?? ""; $("card-line").textContent = line; $("card-hint").textContent = hint; $("card-button").textContent = button; $("card-keys").hidden = S.phase === "over"; $("card-upgrades").hidden = S.phase === "paused"; $("card-buttons").hidden = false; $("loading").hidden = true; $("chooser").hidden = true; $("card").hidden = false; }
function pause() { if (S.phase !== "playing") return; S.phase = "paused"; keys.left = keys.right = keys.up = false; card("Paused", `Score ${fmt(S.score)} · Mile ${S.mile}`, "Press Space or P to carry on", "Resume"); }
function resume() { if (S.phase !== "paused") return; S.phase = "playing"; $("card").hidden = true; canvas.focus(); }
function over(why) {
  S.phase = "over"; S.push = false; bannerFor = 0; $("banner").hidden = true; sfx.over(); S.overAt = performance.now(); const score = Math.round(S.score); $("strike").hidden = true; shop.scrap += S.scrap; store.set("shop", shop); const got = S.scrap ? ` · ${S.scrap} scrap earned` : "";
  if (turns.two) { turns.scores[turns.turn] = score; if (turns.turn === 0) { turns.waiting = true; card("Player 2's turn", `Player 1 scored ${fmt(score)} · Mile ${S.mile}`, "Player 2: press Space or Ⓐ to play", "Play"); return; } const [a, b] = turns.scores; card(a === b ? "A tie" : a > b ? "Player 1 wins" : "Player 2 wins", `Player 1  ${fmt(a)} · Player 2  ${fmt(b)}`, "Press Space or Ⓐ to play again", "Play again"); return; }
  if (score > best) { best = score; S.newBest = true; store.set("best", best); } tell({ type: "score", score });
  card(why, `${S.newBest ? "New best! " : ""}Score ${fmt(score)} · Mile ${S.mile} · ${fmt(S.kills)} kills${got}`, `Best ${fmt(best)} · Press Space to play again, U for upgrades`, "Play again");
}

// ---- Drawing ------------------------------------------------------------------------------------------------------------------------------
const mat4 = new THREE.Matrix4(), local = new THREE.Matrix4(), pos = new THREE.Vector3(), rot = new THREE.Quaternion(), size = new THREE.Vector3(), euler = new THREE.Euler(), tint = new THREE.Color(), WHITE = new THREE.Color(1, 1, 1);
const place = (x, y, z, ry, s, rx = 0) => mat4.compose(pos.set(x, y, z), rot.setFromEuler(euler.set(rx, ry, 0, "YXZ")), size.setScalar(s));
const rockGeo = new THREE.DodecahedronGeometry(1, 0), bombGeo = new THREE.CapsuleGeometry(0.22, 0.9, 4, 8), rockMat = new THREE.MeshLambertMaterial({ color: 0x77716a, flatShading: true }), bombMat = new THREE.MeshLambertMaterial({ color: 0x3d4636 }), globMat = new THREE.MeshLambertMaterial({ color: 0x9be23a, emissive: 0x4a8a10 }), markMat = new THREE.MeshBasicMaterial({ color: 0xff3b2f, transparent: true, opacity: 0.6, depthWrite: false, fog: false }), markGeo = new THREE.CircleGeometry(1, 40).rotateX(-Math.PI / 2);
const stripe = new THREE.Mesh(new THREE.PlaneGeometry(3.4, 60).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0xff2a1f, transparent: true, opacity: 0.4, depthWrite: false, fog: false })); stripe.position.set(0, 0.055, -24); stripe.visible = false; scene.add(stripe);
const beamMesh = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.06, 1), new THREE.MeshBasicMaterial({ color: new THREE.Color(0xffd34d).multiplyScalar(2), fog: false })); beamMesh.visible = false; const droneBeam = beamMesh.clone(); droneBeam.material = new THREE.MeshBasicMaterial({ color: new THREE.Color(0x7ef0c8).multiplyScalar(1.6), fog: false }); scene.add(beamMesh, droneBeam);
const drone = new THREE.Group(); { const k = new Kit(); k.box(0.7, 0.18, 0.7, 0x2e3a38).box(1.5, 0.06, 0.1, 0x596b67).box(0.1, 0.06, 1.5, 0x596b67).tube(0.05, 0.5, 0x222222, 0, -0.1, -0.4, Math.PI / 2).put(new THREE.SphereGeometry(0.12, 8, 6), 0x7ef0c8, 0, -0.05, -0.32); drone.add(new THREE.Mesh(k.build(), painted)); const r = new THREE.MeshBasicMaterial({ color: 0xcfe3dd, transparent: true, opacity: 0.3, depthWrite: false }); for (const [x, z] of [[0.75, 0], [-0.75, 0], [0, 0.75], [0, -0.75]]) { const d = new THREE.Mesh(new THREE.CircleGeometry(0.36, 16).rotateX(-Math.PI / 2), r); d.position.set(x, 0.08, z); drone.add(d); } drone.visible = false; scene.add(drone); }
const plane = new THREE.Mesh(new Kit().tube(0.5, 7, 0x4d5560, 0, 0, 0, Math.PI / 2, 0, 0, 0.25).box(8, 0.12, 1.8, 0x4d5560, 0, 0, 0.4).box(3, 0.1, 1, 0x4d5560, 0, 0, 3).box(0.12, 1.4, 1.1, 0x3d444d, 0, 0.7, 3).build(), painted); plane.visible = false; scene.add(plane);
function stretch(m, x0, y0, z0, x1, y1, z1) { m.position.set((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2); m.lookAt(x1, y1, z1); m.scale.z = Math.hypot(x1 - x0, y1 - y0, z1 - z0); m.visible = true; }

function sync(dt, real) {
  const A = assets, scroll = S.scroll ?? 0; if (dt === 0) S.scroll = 0;
  skyU.time.value += real; blendZone(1 - Math.exp(-0.9 * real)); if (dt > 0) { roadTex.offset.y = (roadTex.offset.y + scroll / TILE) % 1; barrierTex.offset.x = (barrierTex.offset.x - scroll / 6) % 1; for (const b of blocks) { b.position.z += scroll; if (b.position.z > 34) b.position.z -= BLOCK * BLOCKS; const o = b.userData.over; if (o) { const a = clamp((-24 - b.position.z - 10) / 14, 0, 1); o.visible = a > 0; for (const m of o.children) m.material.opacity = a; } } }
  sparks.update(dt, scroll); puffs.update(dt, scroll); flash.intensity *= Math.exp(-9 * real);
  for (const r of rings) { r.t += dt; const k = r.t / r.life; r.mesh.visible = k < 1; r.mesh.scale.setScalar(r.size * (0.25 + 0.75 * Math.sqrt(Math.min(1, k)))); r.mesh.material.opacity = Math.max(0, 1 - k); r.mesh.position.z += scroll; }
  if (A) {
    // Squad: the soldiers, their guns, and the specialists marked by colour.
    const run = S.v > 0.8 || S.phase === "ready" ? S.time * (S.push ? 1.35 : 1.05) : null; A.squad.begin(); A.dead.forEach((c) => c.begin()); let g = 0; const crew = Object.keys(S.crew).filter((id) => byId[id].crew && id !== "drone");
    S.men.forEach((m, i) => { const lean = clamp((S.tx - S.x) * 0.16, -0.5, 0.5), sp = crew[i - 1], s = sp ? 1.08 : 1; place(S.x + m.x, 0, m.z, Math.PI - lean, s); if (sp) tint.set(byId[sp].c).multiplyScalar(1.7); else tint.setRGB(1.35, 1.3, 1.25); const f = A.squad.add(mat4, "run", run === null ? 0.12 : run + m.phase, tint); const h = A.troop.hand[f]; local.makeTranslation(h.x - 0.02, h.y + 0.02, h.z + 0.08 - m.kick * 0.07); local.premultiply(mat4); if (g < SHOWN + 8) gunMesh.setMatrixAt(g++, local); });
    for (const f of S.fallen) if (!f.zombie) { place(f.x, -Math.max(0, f.t - 1.5) * 1.4, f.z, Math.PI + f.spin, 1); A.squad.add(mat4, "death", f.t * 1.5, tint.setRGB(1, 0.85, 0.8)); }
    A.squad.end(); gunMesh.count = g; gunMesh.instanceMatrix.needsUpdate = true;
    A.horde.forEach((c) => c.begin());
    for (const z of S.zombies) { if (z.z < FAR - 25) continue; const t = KINDS[z.kind].tint, face = z.z > SPLIT ? Math.atan2(S.x - z.x, Math.max(1, -z.z)) : Math.sin(S.time + z.sway) * 0.15; place(z.x, 0, z.z, face, z.scale); tint.setRGB(t[0], t[1], t[2]).multiplyScalar(z.shade * 1.5); A.horde[z.look].add(mat4, z.kind === "runner" || z.mad > 0 ? "rush" : "walk", S.time * (z.kind === "brute" ? 0.75 : 1) + z.phase, tint, z.flash); }
    for (const f of S.fallen) if (f.zombie) { const z = f.zombie, t = KINDS[z.kind].tint; place(f.x, -Math.max(0, f.t - 1.3) * 1.2, f.z, f.spin, z.scale); A.horde[z.look].add(mat4, "death", f.t * 1.7, tint.setRGB(t[0], t[1], t[2]).multiplyScalar(z.shade * 1.2)); }
    A.horde.forEach((c) => c.end()); const b = S.boss; if (b) { A.colossus.view.position.set(b.x, b.act === "die" ? -Math.max(0, b.t - 2) * 1.5 : b.y, b.z); A.colossus.view.rotation.y = b.z > -16 && b.z < 2 && b.act !== "charge" ? Math.atan2(S.x - b.x, -b.z) : 0; A.colossus.glow(b.flash); A.colossus.mixer.update(dt); }
  }
  S.bullets.forEach((b, i) => { const gun = GUNS[b.gun], long = b.gun === 4 ? 0.7 : b.gun === 5 ? 3.4 : 1.5, wide = b.gun === 4 ? 2.6 : 1; pos.set(b.x, b.y, b.z); rot.setFromEuler(euler.set(0, -b.vx / gun.speed, 0)); size.set(wide, wide, long); bulletMesh.setMatrixAt(i, mat4.compose(pos, rot, size)); bulletMesh.setColorAt(i, tint.set(gun.c).multiplyScalar(2.2)); }); bulletMesh.count = S.bullets.length; bulletMesh.instanceMatrix.needsUpdate = bulletMesh.instanceColor.needsUpdate = true;
  for (const o of S.items) if (o.view) { if (o.fall > 0) o.fall = Math.max(0, o.fall - dt * 1.1); o.view.position.set(o.x + (o.shake > 0 ? span(-0.06, 0.06) : 0), (o.lift ?? 0) + (o.fall ?? 0) ** 2 * 16, o.z); if (o.type === "crate") { o.shake -= dt; crateNumber(o); o.box.material.color.setRGB(1, 1, 1).lerp(C.fire, 0.55 * (1 - o.hp / o.max)); if (o.prize === "gun") o.top.rotation.y = S.time * 1.6; o.top.position.y = 2.55 + Math.sin(S.time * 3) * 0.12; } }
  let jet = false; for (const r of S.rocks) { const k = clamp(r.t / r.time, 0, 1); if (!r.mesh) { r.mesh = new THREE.Mesh(r.bomb || r.nade ? bombGeo : rockGeo, r.bomb || r.nade ? bombMat : r.acid ? globMat : rockMat); r.mesh.scale.setScalar(r.nade ? 0.5 : r.bomb ? 1.3 : 1.15); r.mesh.castShadow = true; scene.add(r.mesh); if (!r.bomb && !r.nade) { r.mark = new THREE.Mesh(markGeo, markMat); r.mark.position.set(r.x, 0.05, r.z); scene.add(r.mark); } } r.mesh.visible = r.t >= 0 && !r.dig; if (r.dig) r.mark.position.x = r.x; if (r.bomb) { jet = true; r.mesh.position.set(r.x, 16 * (1 - k * k), r.z); } else { r.mesh.position.set(lerp(r.x0, r.x, k), (r.nade ? 1.3 : 4) * (1 - k) + Math.sin(k * Math.PI) * (r.nade ? 3 : 6) + 0.4, lerp(r.z0, r.z, k)); r.mesh.rotation.set(r.t * 5, r.t * 3, 0); } if (r.mark) r.mark.scale.setScalar(r.r * (0.35 + 0.65 * k)); }
  if (jet && !plane.visible) { plane.visible = true; plane.position.set(0, 15, 14); } if (plane.visible) { plane.position.z -= 75 * dt; if (plane.position.z < -150) plane.visible = false; }
  drone.visible = !!level("drone") && S.phase !== "ready"; if (drone.visible) { drone.position.set(S.droneX ?? 0, 4 + Math.sin(S.time * 2.4) * 0.2, -4.5); drone.rotation.z = Math.sin(S.time * 1.7) * 0.08; }
  const ray = (m, s, x, y, z) => { if (s && (s.t -= dt) > 0) stretch(m, x, y, z, s.x, 1.2, s.z); else m.visible = false; }; ray(beamMesh, S.beam, S.x, 1.6, -1); ray(droneBeam, S.droneShot, drone.position.x, 3.85, -4.9);
  // Camera: behind and above the squad; wide windows see the city, tall ones step back to keep both lanes in view.
  shake = Math.max(0, shake - real * 1.1); S.back = lerp(S.back ?? 0, Math.max(0, halfWidth() - 1.6), 1 - Math.exp(-2 * real)); const tall = clamp(1.25 / camera.aspect, 1, 2.4) + S.back * 0.13, cx = S.x * 0.42, q = shake * shake * 3; camera.position.set(cx + span(-q, q), 8.4 * tall + span(-q, q), 10.6 * tall); camera.lookAt(cx * 0.8, 0.5, -12 + S.back * 1.4);
}
function syncHud(real) {
  $("score").textContent = fmt(S.score) + (S.push ? "  ×1.5" : ""); $("stage").textContent = `Mile ${S.mile} · ${ZONES[(S.mile - 1) % ZONES.length].name}${turns.two ? ` · Player ${turns.turn + 1}` : ""}`; $("gun").textContent = GUNS[S.gun].name;
  $("track").hidden = !!S.boss; $("track").firstElementChild.style.width = clamp(S.hold > 0 ? (22 - S.hold) / 22 * 100 : S.dist / (milesLong() - 95) * 100, 0, 100) + "%"; $("bossbar").hidden = !S.boss; if (S.boss) $("bossbar").querySelector("i").style.width = clamp(S.boss.hp / S.boss.max * 100, 0, 100) + "%";
  const ready = S.charge >= 1; $("strike").classList.toggle("ready", ready); $("strike").firstElementChild.textContent = ready ? TOUCH ? "Airstrike ready" : "Airstrike ready · Space or Ⓧ" : "Airstrike"; $("strike").querySelector("i").style.width = S.charge * 100 + "%";
  S.hurt = Math.max(0, S.hurt - real * 1.6); $("hurt").style.opacity = S.hurt; const show = S.n > 0 && ["playing", "paused"].includes(S.phase); badge.hidden = !show; if (show) { const [x, y] = onScreen(S.x, 2.5, front()); badge.style.left = x + "px"; badge.style.top = y + "px"; badge.textContent = fmt(S.n); }
  for (const p of pops) { if (p.t <= 0) continue; p.t -= real; p.y += real * 1.6; const [x, y, ok] = onScreen(p.x, p.y, p.z); p.el.hidden = p.t <= 0 || !ok; p.el.style.left = x + "px"; p.el.style.top = y + "px"; p.el.style.opacity = Math.min(1, p.t * 2.5); }
  if (bannerFor > 0 && (bannerFor -= real) <= 0) $("banner").hidden = true;
}

// ---- Characters -----------------------------------------------------------------------------------------------------------------------------
async function loadAssets(progress) {
  const L = new FBXLoader(), still = "../still-life/models/", show = "../showdown/models/", files = { trooper: still + "player", heavy: still + "enemy", ragged: show + "grin", colossus: show + "goliath", run: still + "run", rush: still + "rush", death: still + "death", walk: show + "walk", punch: show + "mutant-punch", slam: show + "mutant-jump" };
  const got = {}; let done = 0; const count = Object.keys(files).length + 3;
  await Promise.all(Object.entries(files).map(async ([k, f]) => { const x = await L.loadAsync(f + ".fbx"); if (x.animations.length && !["trooper", "heavy", "ragged", "colossus"].includes(k)) { got[k] = x.animations[0]; got[k].name = k; } else got[k] = tidy(x); progress(++done / count); }));
  const rest = () => new Promise((r) => setTimeout(r)), clip = (k, m) => fitClip(got[k], m);
  // Zombie arms: held out ahead, one a little lower than the other.
  const reach = (low) => (root) => { aim(root, "LeftArm", "LeftForeArm", new THREE.Vector3(0.12, -0.12 - low, 1)); aim(root, "LeftForeArm", "LeftHand", new THREE.Vector3(-0.1, 0.12, 1)); aim(root, "RightArm", "RightForeArm", new THREE.Vector3(-0.15, -0.38 + low, 1)); aim(root, "RightForeArm", "RightHand", new THREE.Vector3(0.1, 0.2, 1)); };
  const troop = bake(got.trooper, 1.85, 3400, { run: { clip: clip("run", got.trooper), frames: 18 }, death: { clip: clip("death", got.trooper), frames: 16, loop: false } }); progress(++done / count); await rest();
  const sick = (c, h, v) => { const grey = (c.r + c.g + c.b) / 3, stain = Math.sin(v.x * 23 + v.y * 17) * Math.sin(v.y * 29 + v.z * 19) > 0.45 ? 0.45 : 1; return c.setRGB((c.r * 0.45 + grey * 0.5 + 0.05) * (stain < 1 ? 0.7 : 1), (c.g * 0.45 + grey * 0.5 + 0.055) * stain, (c.b * 0.4 + grey * 0.4 + 0.035) * stain); };
  const undead = (m, tris, low) => bake(m, 1.82, tris, { walk: { clip: clip("walk", m), frames: 20, pose: reach(low) }, rush: { clip: clip("rush", m), frames: 16, pose: reach(low) }, death: { clip: clip("death", m), frames: 14, loop: false } }, sick);
  const ragged = undead(got.ragged, 1700, 0.1); progress(++done / count); await rest(); const heavy = undead(got.heavy, 1700, 0.25); progress(++done / count);
  // The Colossus is one person, drawn whole.
  const big = got.colossus, box = new THREE.Box3().setFromObject(big), h = box.max.y - box.min.y, mixer = new THREE.AnimationMixer(big), mats = []; big.scale.multiplyScalar(5.6 / h); big.visible = false; big.traverse((o) => { if (o.isMesh) { o.castShadow = true; for (const m of [].concat(o.material)) { m.transparent = false; m.emissive = new THREE.Color(0xff5522); m.emissiveMap = null; m.emissiveIntensity = 0; mats.push(m); } } }); scene.add(big);
  const clips = { walk: clip("walk", big), punch: clip("punch", big), slam: clip("slam", big), die: clip("death", big) }; const full = big.scale.clone(); let now = null;
  const colossus = { view: big, mixer, glow(f) { for (const m of mats) m.emissiveIntensity = f; }, dress(kind) { big.scale.copy(full).multiplyScalar(kind.scale); for (const m of mats) m.color.set(kind.tint); }, play(name, speed = 1, loop = true) { const a = mixer.clipAction(clips[name]); a.reset(); a.timeScale = speed; a.setLoop(loop ? THREE.LoopRepeat : THREE.LoopOnce); a.clampWhenFinished = true; a.play(); if (now && now !== a) now.crossFadeTo(a, 0.22, false); now = a; } };
  assets = { troop, squad: new Crowd(troop, SHOWN + 30, scene), horde: [new Crowd(ragged, 230, scene), new Crowd(heavy, 160, scene)], dead: [], colossus, triangles: [troop.triangles, ragged.triangles, heavy.triangles] };
}

// ---- Input ------------------------------------------------------------------------------------------------------------------------------------
const go = () => { if (S.phase === "paused") resume(); else if (S.phase === "ready" || (S.phase === "over" && performance.now() - S.overAt > 500)) newRun(); };
$("card-button").addEventListener("click", go); $("card-upgrades").addEventListener("click", () => openShop());
addEventListener("keydown", (e) => {
  const key = e.key.length === 1 ? e.key.toLowerCase() : e.key; if (["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", " "].includes(e.key)) e.preventDefault();
  if (key === "Escape") { if (S.phase === "shop") closeShop(); else tell({ type: "back" }); return; } if (key === "m") { sfx.ensure(); sfx.toggle(); syncSound(); return; }
  if (S.phase === "choose" || S.phase === "shop") { if (key === "ArrowLeft" || key === "a") mark(pick.at - 1); else if (key === "ArrowRight" || key === "d") mark(pick.at + 1); else if ((key === "Enter" || key === " ") && !e.repeat) { e.preventDefault(); take(); } else if (/^[1-4]$/.test(key) && pick.list[key - 1]) { mark(key - 1); take(); } else if (key === "u" && S.phase === "shop") closeShop(); return; }
  if (S.phase === "ready" && (key === "1" || key === "2")) { setTwo(key === "2"); return; } if (key === "u" && (S.phase === "ready" || S.phase === "over")) { openShop(); return; }
  if (S.phase === "ready" || S.phase === "over") { if ((key === " " || key === "Enter") && !e.repeat) { e.preventDefault(); go(); } return; }
  if (key === "p" || (S.phase === "paused" && (key === " " || key === "Enter"))) { e.preventDefault(); if (S.phase === "paused") resume(); else pause(); return; } if (key === " ") airstrike();
  if (key === "ArrowLeft" || key === "a") { keys.left = true; pointerX = null; } if (key === "ArrowRight" || key === "d") { keys.right = true; pointerX = null; } if (key === "ArrowUp" || key === "w") keys.up = true;
});
addEventListener("keyup", (e) => { const key = e.key.length === 1 ? e.key.toLowerCase() : e.key; if (key === "ArrowLeft" || key === "a") keys.left = false; if (key === "ArrowRight" || key === "d") keys.right = false; if (key === "ArrowUp" || key === "w") keys.up = false; });
const caster = new THREE.Raycaster(), ground = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), aimed = new THREE.Vector3();
function aimAt(e) { const x = e.clientX / innerWidth * 2 - 1, [, y] = onScreen(S.x, 0, 0); caster.setFromCamera(new THREE.Vector2(x, 1 - y / innerHeight * 2), camera); if (caster.ray.intersectPlane(ground, aimed)) pointerX = clamp(aimed.x, -EDGE, EDGE); }
// A finger drags the squad along from wherever it lands, so it never has to cover it.
let finger = null; const dragTo = (e) => { pointerX = clamp(finger.x + (e.clientX - finger.from) / Math.min(innerWidth, 620) * 17, -EDGE, EDGE); };
canvas.addEventListener("pointermove", (e) => { if (e.pointerType === "mouse") aimAt(e); else if (finger?.id === e.pointerId) dragTo(e); });
canvas.addEventListener("pointerdown", (e) => { canvas.focus(); sfx.ensure(); if (e.pointerType !== "mouse") { finger = { id: e.pointerId, from: e.clientX, x: S.x }; try { canvas.setPointerCapture(e.pointerId); } catch { /* gone already */ } } else if (e.button === 2) airstrike(); else aimAt(e); });
for (const name of ["pointerup", "pointercancel"]) canvas.addEventListener(name, (e) => { if (finger?.id === e.pointerId) finger = null; });
touchControls({
  phase: () => S.phase === "playing" ? "play" : S.phase === "ready" ? "ready" : "", pause, back: () => tell({ type: "back" }), two: { on: () => turns.two, set: setTwo },
  help: [["Drag anywhere", "Steer the squad. It fires by itself"], ["Left lane", "The horde, and crates with bigger guns"], ["Right lane", "Gates that add soldiers"], ["Push", "Hold to go faster for more points"], ["Strike", "Airstrike, once it's charged"]],
  buttons: [{ label: "Push", at: [16, 96], size: 72, down: () => { keys.up = true; }, up: () => { keys.up = false; } }, { label: "Strike", at: [16, 16], size: 72, down: airstrike, hot: () => S.charge >= 1 && !S.bossDone, fill: () => S.charge }],
}); canvas.addEventListener("contextmenu", (e) => e.preventDefault());
$("strike").style.pointerEvents = "auto"; $("strike").addEventListener("pointerdown", airstrike);
const pads = createPads(2); let padWas = 0;
function pollPads() {
  const all = pads(); if (S.phase === "ready") { if (all[1].pressed("a") || all[1].pressed("start")) { setTwo(true); return; } if (all[1].pressed("b")) { setTwo(false); return; } }
  const mine = turns.two && (turns.turn === 1 || turns.waiting) && all[1].connected ? 1 : 0, s = all[mine], p = s.pressed, h = s.held, play = S.phase === "playing"; padX = play ? clamp((h.lx || 0) + (h.padright ? 1 : 0) - (h.padleft ? 1 : 0), -1, 1) : 0; padPush = play && !!(h.up || h.a); if (padX) pointerX = null;
  if (S.phase === "choose" || S.phase === "shop") { const d = (h.right ? 1 : 0) - (h.left ? 1 : 0); if (d && d !== padWas) mark(pick.at + d); padWas = d; if (p("a") || p("start")) take(); else if ((p("b") || p("y")) && S.phase === "shop") closeShop(); return; } padWas = 0;
  if (S.phase === "ready" || S.phase === "over") { if (p("a") || p("start")) go(); else if (p("y")) openShop(); else if (p("b")) tell({ type: "back" }); return; } if (S.phase === "paused") { if (p("a") || p("start")) resume(); else if (p("b")) tell({ type: "back" }); return; }
  if (play) { if (p("start")) pause(); else if (p("x")) airstrike(); }
}
addEventListener("blur", pause); document.addEventListener("visibilitychange", () => { if (document.hidden) pause(); });
function resize() { const w = innerWidth, h = innerHeight; renderer.setPixelRatio(sharp); renderer.setSize(w, h, false); composer.setPixelRatio(sharp); composer.setSize(w, h); bloom.resolution.set(w / 2, h / 2); camera.aspect = w / h; camera.updateProjectionMatrix(); for (const s of [sparks, puffs]) s.mat.uniforms.scale.value = h * sharp / (2 * Math.tan(THREE.MathUtils.degToRad(46) / 2)); }
addEventListener("resize", resize); resize();
function syncSound() { $("sound").textContent = sfx.muted ? "Sound off · M" : "Sound on · M"; }

// ---- The loop ------------------------------------------------------------------------------------------------------------------------------------
let last = performance.now(), slowFrames = 0, watched = 0;
function frame(now) {
  requestAnimationFrame(frame); const gap = now - last, real = Math.min(0.05, gap / 1000); last = now; pollPads(); let dt = real; if (S.slow > 0) { S.slow -= real; dt *= 0.35; }
  if (S.phase === "playing") { step(dt); sfx.pulse(!!S.boss && !S.bossDone); } else if (S.phase === "over") step(dt * 0.6); else if (S.phase === "ready" || (S.phase === "shop" && S.shopFrom === "ready")) { S.time += dt; S.scroll = 5 * dt; } else dt = 0;
  sync(dt, real); syncHud(real); composer.render();
  // A PC that can't keep up gets a softer picture rather than a slow game.
  if (S.phase === "playing" && gap < 250) { watched++; if (gap > 24) slowFrames++; if (watched >= 90) { if (slowFrames > 40 && sharp > 0.6) { sharp = Math.max(0.6, sharp - 0.15); resize(); } watched = slowFrames = 0; } }
}
// Shows one of everything for a frame behind the loading card, so nothing stutters the first time it appears.
function warm() {
  S.n = 6; S.gun = 0; S.men = [{ x: 0, z: 0, phase: 0, kick: 0 }]; for (const k in KINDS) zombie(k, -3, -20); S.flip = 1; for (const k in GATE) gate(3, 3, k, 2, -20); for (const k of ["wreck", "barrel", "acid", "truck"]) thing(k, 0, -22, { r: 1, t: 0, hp: 1, max: 1, drop: 9 }); for (const p of ["gun", "troops"]) { const o = { type: "crate", x: -3, z: -25, prize: p, gun: 1, hp: 9, max: 9 }; crateView(o); S.items.push(o); }
  S.boss = { act: "walk", x: 3, z: -30, t: 0, flash: 0, hp: 1, max: 1 }; assets.colossus.view.visible = true; assets.colossus.play("walk"); S.rocks = [{ x: 0, z: -9, x0: 0, z0: -9, t: 0.1, time: 1, r: 2 }, { bomb: true, x: 0, z: -9, t: 0.1, time: 1 }]; S.crew = { drone: 1 }; S.beam = S.droneShot = { x: 0, z: -20, t: 9 };
  S.bullets = [{ x: 0, y: 1, z: -9, vx: 0, gun: 0 }]; explode(0, -20, 1); shake = 0; sync(0.001, 0.001); composer.render(); pops.forEach((p) => (p.t = 0)); clearRoad(); S.crew = {}; S.beam = S.droneShot = null; plane.visible = false;
}
setZone(ZONES[0], true); syncSound(); S.men = [];
loadAssets((f) => { $("loading").firstElementChild.style.width = f * 100 + "%"; }).then(() => {
  warm(); const show = 9; S.n = show; for (let i = 0; i < show; i++) { const [x, z] = spot(i); S.men.push({ x, z, phase: rand() * 3, kick: 0 }); } S.phase = "ready"; card(null, $("card-line").textContent, "Press Space to start · 2 players: Ⓐ on a second controller, or press 2", "Play");
}).catch((e) => { console.error(e); $("loading").hidden = true; $("card-hint").textContent = "The game's characters couldn't be loaded. Go back and open it again."; });
requestAnimationFrame(frame);
// For automated play-testing.
window.__deadmile = { S, renderer, ROADS, BOSSES, startMile, stretch: beginStretch, callBoss, firepower, composer, bloom, sun, scene, setSharp: (v) => { sharp = v; resize(); }, shop, step, newRun, airstrike, offer, take, turns, GUNS, steer: (x) => { pointerX = x; }, push: (on) => { keys.up = on; }, assets: () => assets, info: () => ({ ...renderer.info.render, sharp }) };
