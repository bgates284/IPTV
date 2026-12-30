// Headcount (3D): lead a squad of gunners down a neon city road at night. Gates grow or shrink the squad, crates
// upgrade its gun, enemy squads trade soldiers one for one, and the Warden waits at the end of every road.
// Game logic works in "road units": x across the road (-HALF..HALF), z along it (distance travelled). The world
// maps road z to -z, so the squad runs toward -z.
import * as THREE from "three";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { cleanPass } from "../shared/clean-pass.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";
import { Reflector } from "three/addons/objects/Reflector.js";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { createPads } from "../shared/pads.js";
import { tallFov, touchControls } from "../shared/touch.js";

const $ = (id) => document.getElementById(id);
const rand = Math.random, clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v)), lerp = (a, b, t) => a + (b - a) * t;
const ri = (a, b) => Math.floor(a + rand() * (b - a + 1));
const fmt = (n) => Math.round(n).toLocaleString("en-US");

// ---- Host ------------------------------------------------------------------------------------------------
const params = new URLSearchParams(location.search);
const hex = (params.get("accent") || "").replace("#", "");
const ACCENT = new THREE.Color(/^[0-9a-f]{6}$/i.test(hex) ? "#" + hex : "#00f2fe");
document.documentElement.style.setProperty("--accent", "#" + ACCENT.getHexString());
const store = {
  get(k, d) { try { const v = localStorage.getItem("headcount3d." + k); return v === null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem("headcount3d." + k, JSON.stringify(v)); } catch { /* storage unavailable */ } },
};
let best = Math.max(parseInt(params.get("best") || "0", 10) || 0, store.get("best", 0));
function tell(msg) {
  try {
    if (window.chrome?.webview) window.chrome.webview.postMessage(msg);
    else if (window.parent !== window) window.parent.postMessage({ source: "headcount", ...msg }, location.origin);
  } catch { /* no host */ }
}

// ---- Rules -----------------------------------------------------------------------------------------------
const HALF = 220;
const GUNS = [
  { name: "Pistol", rate: 0.34, dps: 1.2, c: 0xdfe6ff },
  { name: "Rifle", rate: 0.22, dps: 2.1, c: 0xffb84d },
  { name: "SMG", rate: 0.11, dps: 3, c: 0x5dffc0 },
  { name: "Minigun", rate: 0.06, dps: 4.2, c: 0xff7a4a },
];
const POWERS = {
  frenzy: { name: "FRENZY", c: 0xffcf4d, time: 7 },
  shield: { name: "SHIELD", c: 0x58c8ff, time: 8 },
  strike: { name: "AIRSTRIKE", c: 0xff4dd2, time: 0 },
};
const spot = (i) => { const r = 4.6 * Math.sqrt(i), a = i * 2.39996; return [Math.cos(a) * r, Math.sin(a) * r * 0.8]; };
const radius = (n) => 6 + Math.sqrt(Math.min(n, 120)) * 4.6;
const SHOWN = 120;

// ---- Sound: small synthesized effects (Web Audio), M turns them off -----------------------------------------
const sfx = (() => {
  let ctx = null, master = null, noiseBuf = null, lastShot = 0, lastClash = 0, muted = !!store.get("muted", false);
  const VOL = 0.3;
  function ensure() {
    if (!ctx) {
      try {
        ctx = new AudioContext(); master = ctx.createGain(); master.gain.value = muted ? 0 : VOL;
        const comp = ctx.createDynamicsCompressor(); master.connect(comp); comp.connect(ctx.destination);
        noiseBuf = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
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
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g); g.connect(master); o.start(t); o.stop(t + dur + 0.03);
  }
  function noise(dur, vol, freq, q = 1, delay = 0) {
    if (!live()) return;
    const t = ctx.currentTime + delay, s = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain();
    s.buffer = noiseBuf; f.type = "lowpass"; f.Q.value = q;
    f.frequency.setValueAtTime(freq, t); f.frequency.exponentialRampToValueAtTime(Math.max(60, freq * 0.15), t + dur);
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    s.connect(f); f.connect(g); g.connect(master); s.start(t, Math.random() * 0.5); s.stop(t + dur + 0.03);
  }
  const notes = (base, steps, len, type, vol, gap) => steps.forEach((s, i) => tone(base * 2 ** (s / 12), len, type, vol, 1, i * gap));
  return {
    ensure,
    get muted() { return muted; },
    toggle() { muted = !muted; store.set("muted", muted); if (master) master.gain.value = muted ? 0 : VOL; return muted; },
    shot(gun) { if (!live() || ctx.currentTime - lastShot < 0.07) return; lastShot = ctx.currentTime; noise(0.05, 0.05 + gun * 0.012, 2600 + gun * 900, 0.7); },
    good(big) { notes(big ? 660 : 440, [0, 4, 7, 12], 0.16, "triangle", 0.16, 0.05); },
    bad() { tone(330, 0.4, "sawtooth", 0.09, 0.4); },
    boom(size = 1) { noise(0.35 + 0.35 * size, 0.45 * Math.min(1.4, size), 1000, 1); tone(95, 0.45, "sine", 0.32 * Math.min(1.4, size), 0.4); },
    power() { notes(660, [0, 7, 12, 19, 24], 0.12, "square", 0.06, 0.045); },
    upgrade() { notes(220, [0, 4, 7], 0.5, "sawtooth", 0.06, 0); notes(880, [0, 12], 0.25, "triangle", 0.12, 0.12); },
    gem(k) { tone(880 * 2 ** (Math.min(k, 14) / 12), 0.12, "sine", 0.13); },
    recruit() { tone(520, 0.08, "square", 0.07); tone(780, 0.14, "square", 0.07, 1, 0.07); },
    reveal(good) { good ? notes(520, [0, 7, 12, 16], 0.14, "triangle", 0.14, 0.06) : tone(260, 0.5, "sawtooth", 0.1, 0.35); },
    hurt() { noise(0.14, 0.14, 700, 2); },
    warn() { tone(220, 0.16, "square", 0.08); tone(220, 0.16, "square", 0.08, 1, 0.24); },
    slam() { tone(55, 0.8, "sine", 0.5, 0.5); noise(0.6, 0.4, 420, 1); },
    clash() { if (!live() || ctx.currentTime - lastClash < 0.06) return; lastClash = ctx.currentTime; noise(0.05, 0.05, 3200, 3); },
    win() { notes(392, [0, 4, 7, 12, 16, 19, 24], 0.26, "triangle", 0.14, 0.08); },
    over() { notes(330, [0, -3, -7, -12], 0.32, "sawtooth", 0.07, 0.13); },
  };
})();

// ---- Renderer, scene, post-processing ---------------------------------------------------------------------
const canvas = $("gl");
const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: "high-performance" });
renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 0.95;
renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap; renderer.shadowMap.autoUpdate = false;
const scene = new THREE.Scene();
const FOG = new THREE.Color(0x1a0d30);
scene.fog = new THREE.FogExp2(FOG, 0.00046);
scene.background = FOG;
const camera = new THREE.PerspectiveCamera(55, 16 / 9, 2, 12000);
const target = new THREE.WebGLRenderTarget(16, 16, { type: THREE.HalfFloatType, samples: 4 });
const composer = new EffectComposer(renderer, target);
composer.addPass(new RenderPass(scene, camera));
composer.addPass(cleanPass()); // keeps a stray invalid pixel from flashing black blocks through the glow
const bloom = new UnrealBloomPass(new THREE.Vector2(16, 16), 0.55, 0.45, 0.92);
composer.addPass(bloom);
composer.addPass(new OutputPass());

// Sky: a deep violet gradient with a striped synthwave sun low over the end of the road, and stars.
const SUN_DIR = new THREE.Vector3(0, 0.1, -1).normalize();
const sky = new THREE.Mesh(new THREE.SphereGeometry(10000, 48, 24), new THREE.ShaderMaterial({
  side: THREE.BackSide, depthWrite: false, fog: false,
  uniforms: { fogc: { value: FOG }, sun: { value: SUN_DIR }, time: { value: 0 } },
  vertexShader: "varying vec3 vP; void main(){ vP = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
  fragmentShader: `uniform vec3 fogc; uniform vec3 sun; uniform float time; varying vec3 vP;
    void main(){
      float h = vP.y;
      vec3 hor = vec3(0.42, 0.09, 0.26), mid = vec3(0.13, 0.04, 0.25), top = vec3(0.01, 0.01, 0.05);
      vec3 c = mix(fogc, hor, smoothstep(-0.01, 0.04, h));
      c = mix(c, mid, smoothstep(0.04, 0.2, h));
      c = mix(c, top, smoothstep(0.2, 0.65, h));
      float a = acos(clamp(dot(vP, sun), -1.0, 1.0));
      vec3 sc = mix(vec3(0.85, 0.12, 0.42), vec3(0.95, 0.5, 0.2), clamp((h - 0.0) / 0.2, 0.0, 1.0));
      float disc = smoothstep(0.215, 0.205, a);
      float below = sun.y - h;
      if (below > 0.0) disc *= step(0.28 + below * 5.0, fract(h * 60.0 - time * 0.4));
      c += sc * disc * 0.45;
      c += sc * exp(-a * 8.0) * 0.05;
      gl_FragColor = vec4(c, 1.0);
    }`,
}));
scene.add(sky);
{
  const n = 1800, pos = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const u = rand() * Math.PI * 2, v = 0.12 + rand() * 0.88, r = 9000, s = Math.sqrt(1 - v * v);
    pos.set([Math.cos(u) * s * r, v * r, Math.sin(u) * s * r], i * 3);
  }
  const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  sky.add(new THREE.Points(g, new THREE.PointsMaterial({ color: 0xc9d2ff, size: 1.6, sizeAttenuation: false, fog: false, transparent: true, opacity: 0.8, depthWrite: false })));
}

// Light: violet ambience, a cool moon that casts the shadows, and a glow that travels with the squad.
scene.add(new THREE.HemisphereLight(0x7a6cff, 0x1a0c24, 1.1));
const moon = new THREE.DirectionalLight(0xb7c4ff, 1.5);
moon.castShadow = true; moon.shadow.mapSize.set(2048, 2048);
Object.assign(moon.shadow.camera, { left: -300, right: 300, top: 300, bottom: -300, near: 10, far: 1600 });
moon.shadow.bias = -0.0008; moon.shadow.normalBias = 0.6;
scene.add(moon, moon.target);
const squadLight = new THREE.PointLight(ACCENT, 3, 300, 0);
scene.add(squadLight);
const flashes = [];
for (let i = 0; i < 4; i++) { const l = new THREE.PointLight(0xff9a4a, 0, 420, 0); scene.add(l); flashes.push(l); }
let flashIndex = 0;
function flash(x, y, z, color, power) { const l = flashes[flashIndex++ % flashes.length]; l.position.set(x, y, z); l.color.set(color); l.intensity = power; }

// ---- Textures ---------------------------------------------------------------------------------------------
function canvasTexture(w, h, draw, repeat = false) {
  const c = document.createElement("canvas"); c.width = w; c.height = h;
  const g = c.getContext("2d"); draw(g, w, h);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.userData = { canvas: c, g };
  return t;
}
function seeded(seed) { let s = seed >>> 0 || 1; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }
const TILE = 440;
const asphalt = canvasTexture(512, 512, (g, w, h) => {
  g.fillStyle = "#17161f"; g.fillRect(0, 0, w, h);
  const r = seeded(7);
  for (let i = 0; i < 9000; i++) { const v = 18 + r() * 26; g.fillStyle = `rgb(${v},${v - 2},${v + 6})`; g.fillRect(r() * w, r() * h, 1.5, 1.5); }
  g.strokeStyle = "rgba(0,0,0,0.35)"; g.lineWidth = 1.5;
  for (let i = 0; i < 6; i++) { g.beginPath(); let x = r() * w, y = r() * h; g.moveTo(x, y); for (let k = 0; k < 6; k++) { x += (r() - 0.5) * 60; y += r() * 40; g.lineTo(x, y); } g.stroke(); }
  g.fillStyle = "rgba(255,255,255,0.05)"; g.fillRect(w * 0.25 - 2, 0, 4, h); g.fillRect(w * 0.75 - 2, 0, 4, h);
}, true);
asphalt.repeat.set(1, 10);
const roadGlow = canvasTexture(256, 512, (g, w, h) => {
  g.fillStyle = "#000"; g.fillRect(0, 0, w, h);
  g.fillStyle = "#fff"; for (let i = 0; i < 4; i++) g.fillRect(w / 2 - 4, i * h / 4 + 20, 8, h / 4 - 60);
}, true);
roadGlow.repeat.set(1, 10);
const WIN = 256;
function windowsTexture(seed, lit) {
  return canvasTexture(512, 512, (g, w, h) => {
    const r = seeded(seed), colours = ["#ffd59a", "#ffe9c4", "#ffc070", "#8ff0ff", "#ff8fc8", "#b9a8ff"];
    g.fillStyle = lit ? "#000" : "#242638"; g.fillRect(0, 0, w, h);
    for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) {
      const on = r() < 0.32, c = colours[r() < 0.7 ? Math.floor(r() * 3) : 3 + Math.floor(r() * 3)];
      if (lit) { if (!on) continue; g.fillStyle = c; g.globalAlpha = 0.55 + r() * 0.45; }
      else g.fillStyle = on ? "#7d7a88" : "#30344a";
      g.fillRect(x * 32 + 8, y * 32 + 6, 16, 20); g.globalAlpha = 1;
    }
    if (!lit) { g.fillStyle = "#1c1e2c"; g.fillRect(0, 0, 6, 6); }
  }, true);
}
const facadeMats = [0, 1, 2, 3].map((i) => new THREE.MeshStandardMaterial({
  map: windowsTexture(11 + i * 7, false), emissiveMap: windowsTexture(11 + i * 7, true), emissive: 0xffffff, emissiveIntensity: 0.85,
  color: [0x9aa0c8, 0x8a86b0, 0xa49ab8, 0x8796b8][i], roughness: 0.75, metalness: 0.15,
}));
const SIGN_WORDS = ["OPEN", "HOTEL", "ARCADE", "NOODLES", "24H", "RADIO", "CINEMA", "BAR", "DINER", "TAXI"];
const SIGN_COLOURS = ["#ff4d8d", "#00f2fe", "#ffcf4d", "#9d7bff", "#5dffc0", "#ff7a4a"];
const signMats = SIGN_WORDS.map((word, i) => {
  const vertical = i % 2 === 0, w = vertical ? 128 : 512, h = vertical ? 512 : 128, colour = SIGN_COLOURS[i % SIGN_COLOURS.length];
  const tex = canvasTexture(w, h, (g) => {
    g.strokeStyle = colour; g.lineWidth = 6; g.shadowColor = colour; g.shadowBlur = 18; g.strokeRect(8, 8, w - 16, h - 16);
    g.fillStyle = "#fff"; g.shadowBlur = 24; g.textAlign = "center"; g.textBaseline = "middle";
    if (vertical) { g.font = "900 82px Segoe UI, sans-serif"; const letters = word.split(""), step = (h - 60) / letters.length; letters.forEach((ch, k) => g.fillText(ch, w / 2, 40 + step * (k + 0.5))); }
    else { g.font = "900 86px Segoe UI, sans-serif"; g.fillText(word, w / 2, h / 2 + 4); }
    g.globalCompositeOperation = "source-atop"; g.fillStyle = colour; g.globalAlpha = 0.55; g.fillRect(0, 0, w, h);
  });
  return { mat: new THREE.MeshBasicMaterial({ map: tex, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, color: new THREE.Color(2.2, 2.2, 2.2), side: THREE.DoubleSide }), vertical };
});
const glowSpot = canvasTexture(128, 128, (g, w) => {
  const gr = g.createRadialGradient(w / 2, w / 2, 0, w / 2, w / 2, w / 2);
  gr.addColorStop(0, "rgba(255,255,255,0.9)"); gr.addColorStop(0.4, "rgba(255,255,255,0.3)"); gr.addColorStop(1, "rgba(255,255,255,0)");
  g.fillStyle = gr; g.fillRect(0, 0, w, w);
});
const hazard = canvasTexture(256, 64, (g, w, h) => {
  g.fillStyle = "#2a1208"; g.fillRect(0, 0, w, h);
  g.fillStyle = "#ff8a2a"; for (let x = -h; x < w + h; x += 40) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x + 20, 0); g.lineTo(x + 20 - h, h); g.lineTo(x - h, h); g.fill(); }
}, true);
const crateTex = canvasTexture(256, 256, (g, w, h) => {
  g.fillStyle = "#2a2c38"; g.fillRect(0, 0, w, h);
  g.strokeStyle = "#ffb84d"; g.lineWidth = 10; g.strokeRect(14, 14, w - 28, h - 28);
  g.lineWidth = 8; g.beginPath(); g.moveTo(30, 30); g.lineTo(w - 30, h - 30); g.moveTo(w - 30, 30); g.lineTo(30, h - 30); g.stroke();
  g.fillStyle = "#ffb84d"; g.font = "900 54px Segoe UI, sans-serif"; g.textAlign = "center"; g.textBaseline = "middle"; g.fillText("ARMS", w / 2, h / 2);
});
const crateGlow = canvasTexture(256, 256, (g, w, h) => {
  g.fillStyle = "#000"; g.fillRect(0, 0, w, h);
  g.strokeStyle = "#ffb84d"; g.lineWidth = 6; g.strokeRect(14, 14, w - 28, h - 28);
  g.fillStyle = "#ffb84d"; g.font = "900 54px Segoe UI, sans-serif"; g.textAlign = "center"; g.textBaseline = "middle"; g.fillText("ARMS", w / 2, h / 2);
});
function labelTexture(text, colour) {
  return canvasTexture(512, 128, (g, w, h) => {
    g.font = "900 72px Segoe UI, sans-serif"; g.textAlign = "center"; g.textBaseline = "middle";
    g.shadowColor = colour; g.shadowBlur = 22; g.fillStyle = "#fff"; g.fillText(text, w / 2, h / 2 + 4);
  });
}

// ---- World: wet neon road, sidewalks, city blocks, street lights, traffic, arches --------------------------------------
const world = new THREE.Group(); scene.add(world);
const ROAD_LEN = TILE * 12;
const mirror = new Reflector(new THREE.PlaneGeometry(HALF * 2 + 200, ROAD_LEN), { textureWidth: 512, textureHeight: 512, color: 0x2c3044, clipBias: 0.003 });
mirror.rotation.x = -Math.PI / 2; mirror.position.y = -0.4;
world.add(mirror);
const followers = [mirror];
const road = new THREE.Mesh(new THREE.PlaneGeometry(HALF * 2, ROAD_LEN), new THREE.MeshStandardMaterial({
  map: asphalt, emissiveMap: roadGlow, emissive: 0xffffff, emissiveIntensity: 0.5, roughness: 0.35, metalness: 0.2, transparent: true, opacity: 0.86,
}));
road.rotation.x = -Math.PI / 2; road.receiveShadow = true;
world.add(road); followers.push(road);
const walkMat = new THREE.MeshStandardMaterial({ color: 0x2a2838, roughness: 0.6, metalness: 0.1 });
const groundMat = new THREE.MeshStandardMaterial({ color: 0x0e0c16, roughness: 0.9 });
const edgeMat = new THREE.MeshBasicMaterial({ color: ACCENT.clone().multiplyScalar(2.6) });
for (const side of [-1, 1]) {
  const walk = new THREE.Mesh(new THREE.BoxGeometry(96, 5, ROAD_LEN), walkMat);
  walk.position.set(side * (HALF + 52), 2.5, 0); walk.receiveShadow = true; world.add(walk); followers.push(walk);
  const edge = new THREE.Mesh(new THREE.BoxGeometry(3, 3, ROAD_LEN), edgeMat);
  edge.position.set(side * (HALF + 3), 5.5, 0); world.add(edge); followers.push(edge);
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(3000, ROAD_LEN), groundMat);
  ground.rotation.x = -Math.PI / 2; ground.position.set(side * (HALF + 100 + 1500), 0.5, 0); world.add(ground); followers.push(ground);
}

const SLOT = 250, BLOCKS = 20, SPAN = SLOT * BLOCKS;
const beaconMat = new THREE.MeshBasicMaterial({ color: 0xff2040 });
const blocks = [];
for (const side of [-1, 1]) for (let i = 0; i < BLOCKS; i++) {
  const b = { side, z: i * SLOT - 400, mesh: new THREE.Mesh(new THREE.BufferGeometry(), facadeMats[0]), sign: new THREE.Mesh(new THREE.PlaneGeometry(1, 1), signMats[0].mat), beacon: new THREE.Mesh(new THREE.SphereGeometry(4, 8, 6), beaconMat) };
  b.mesh.castShadow = false; b.mesh.receiveShadow = true;
  world.add(b.mesh, b.sign, b.beacon); blocks.push(b); dressBlock(b);
}
function buildingGeometry(w, h, d) {
  const g = new THREE.BoxGeometry(w, h, d), uv = g.attributes.uv, sizes = [[d, h], [d, h], [w, d], [w, d], [w, h], [w, h]];
  for (let f = 0; f < 6; f++) for (let k = 0; k < 4; k++) {
    const i = f * 4 + k;
    if (f === 2 || f === 3) uv.setXY(i, 0.005, 0.995);
    else uv.setXY(i, uv.getX(i) * sizes[f][0] / WIN, uv.getY(i) * sizes[f][1] / WIN);
  }
  g.translate(0, h / 2, 0);
  return g;
}
function dressBlock(b) {
  const w = 110 + rand() * 170, h = rand() < 0.2 ? 520 + rand() * 520 : 130 + rand() * 360, d = SLOT - 20 - rand() * 60;
  b.mesh.geometry.dispose(); b.mesh.geometry = buildingGeometry(w, h, d);
  b.mesh.material = facadeMats[Math.floor(rand() * facadeMats.length)];
  const inner = HALF + 112, x = b.side * (inner + w / 2 + rand() * 40);
  b.x = x; b.w = w; b.h = h; b.d = d;
  b.mesh.position.set(x, 0, -b.z);
  const s = signMats[Math.floor(rand() * signMats.length)];
  b.sign.visible = rand() < 0.6;
  b.sign.material = s.mat;
  b.sign.scale.set(s.vertical ? 34 : 120, s.vertical ? 136 : 30, 1);
  b.sign.rotation.y = -b.side * Math.PI / 2;
  b.signY = s.vertical ? 70 + rand() * Math.max(10, Math.min(h - 160, 120)) : 40 + rand() * 50;
  b.signZ = (rand() - 0.5) * (d - 60);
  b.sign.position.set(x - b.side * (w / 2 + 1.5), b.signY, -b.z + b.signZ);
  b.beacon.visible = h > 480;
  b.beacon.position.set(x, h + 4, -b.z);
}

const LAMP_GAP = 200, LAMPS = 26;
const poleMat = new THREE.MeshStandardMaterial({ color: 0x24242f, roughness: 0.5, metalness: 0.6 });
const lampMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0xffd9a0).multiplyScalar(1.6) });
const poolMat = new THREE.MeshBasicMaterial({ map: glowSpot, color: 0xffc98a, transparent: true, opacity: 0.2, blending: THREE.AdditiveBlending, depthWrite: false });
const lamps = [];
{
  const pole = new THREE.CylinderGeometry(1.6, 2.2, 120, 8); pole.translate(0, 60, 0);
  const arm = new THREE.BoxGeometry(34, 2.5, 2.5); arm.translate(-16, 118, 0);
  const poleGeo = mergeGeometries([pole, arm]);
  const head = new THREE.BoxGeometry(14, 2.5, 6); head.translate(-30, 116, 0);
  for (const side of [-1, 1]) for (let i = 0; i < LAMPS; i++) {
    const g = new THREE.Group(), p = new THREE.Mesh(poleGeo, poleMat), h = new THREE.Mesh(head, lampMat), pool = new THREE.Mesh(new THREE.PlaneGeometry(130, 130), poolMat);
    p.castShadow = true;
    pool.rotation.x = -Math.PI / 2; pool.position.set(-30, 0.8, 0); pool.renderOrder = 2;
    g.add(p, h, pool); g.scale.x = side; g.position.x = side * (HALF + 24);
    world.add(g); lamps.push({ g, z: i * LAMP_GAP - 400 + (side > 0 ? LAMP_GAP / 2 : 0) });
  }
}

// Flying traffic: lanes of hover cars between the towers, red tail lights going away and warm headlights coming back.
const CARS = 70, carMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(10, 4, 22), new THREE.MeshBasicMaterial(), CARS), cars = [];
for (let i = 0; i < CARS; i++) {
  const away = rand() < 0.5, side = rand() < 0.5 ? -1 : 1;
  cars.push({ x: side * (HALF + 150 + rand() * 520), y: 170 + rand() * 320, z: -rand() * 3200 + 300, v: (away ? -1 : 1) * (180 + rand() * 260) });
  carMesh.setColorAt(i, new THREE.Color(away ? 0xff3048 : rand() < 0.5 ? 0xffe0b0 : 0x9fe8ff).multiplyScalar(away ? 2.2 : 1.8));
}
carMesh.frustumCulled = false; scene.add(carMesh);

// Neon arches over the road, alternating the theme colour and pink, for a sense of speed.
const ARCH_GAP = 760, ARCHES = 7, arches = [];
{
  const geo = new THREE.TorusGeometry(HALF + 46, 2.6, 8, 72, Math.PI);
  for (let i = 0; i < ARCHES; i++) {
    const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: (i % 2 ? new THREE.Color(0xff4d8d) : ACCENT.clone()).multiplyScalar(1.5) }));
    scene.add(m); arches.push({ m, z: 300 + i * ARCH_GAP });
  }
}

// Gems, laid in trails along the road.
const gemMesh = new THREE.InstancedMesh(new THREE.OctahedronGeometry(5.5, 0), new THREE.MeshBasicMaterial({ color: new THREE.Color(0x7dffcf).multiplyScalar(2) }), 220);
gemMesh.frustumCulled = false; gemMesh.count = 0; scene.add(gemMesh);


// ---- Soldiers: one instanced crowd for the squad, enemy squads and soldiers flung by blasts --------------------
const dummy = new THREE.Object3D(); dummy.rotation.order = "YXZ";
const legLocal = new THREE.Matrix4(), legWorld = new THREE.Matrix4();
class Crowd {
  constructor(max) {
    this.max = max; this.n = 0;
    const torso = new THREE.CapsuleGeometry(2.7, 4.4, 4, 10); torso.translate(0, 9.6, 0);
    const head = new THREE.SphereGeometry(2.45, 14, 10); head.translate(0, 15.9, 0);
    const pack = new THREE.BoxGeometry(3.8, 4.6, 2); pack.translate(0, 10.4, 2.6);
    const visor = new THREE.BoxGeometry(3.9, 1.1, 1.4); visor.translate(0, 16.2, -1.9);
    const gun = new THREE.BoxGeometry(1.3, 1.7, 8.5); gun.translate(2.9, 10.6, -4.6);
    const leg = new THREE.BoxGeometry(1.9, 6.6, 2.1); leg.translate(0, -3.3, 0);
    this.body = new THREE.InstancedMesh(mergeGeometries([torso, head, pack]), new THREE.MeshStandardMaterial({ roughness: 0.35, metalness: 0.3 }), max);
    this.glow = new THREE.InstancedMesh(mergeGeometries([visor, gun]), new THREE.MeshBasicMaterial(), max);
    this.legs = new THREE.InstancedMesh(leg, new THREE.MeshStandardMaterial({ color: 0x1b1d2c, roughness: 0.6 }), max * 2);
    const white = new THREE.Color(1, 1, 1);
    for (let i = 0; i < max; i++) { this.body.setColorAt(i, white); this.glow.setColorAt(i, white); }
    for (const m of [this.body, this.glow, this.legs]) { m.frustumCulled = false; m.instanceMatrix.setUsage(THREE.DynamicDrawUsage); m.count = 0; scene.add(m); }
    this.body.castShadow = this.legs.castShadow = true;
  }
  begin() { this.n = 0; }
  // phase drives the run cycle; swing is how far the legs move (0 standing); tilt (x, z) tumbles a flung soldier.
  add(x, y, z, yaw, phase, swing, body, glow, tiltX = -0.14, tiltZ = 0) {
    if (this.n >= this.max) return;
    const i = this.n++;
    dummy.position.set(x, y + (swing > 0 ? Math.abs(Math.sin(phase)) * 1.2 * swing : 0), z);
    dummy.rotation.set(tiltX * (swing > 0 || tiltZ !== 0 ? 1 : 0.3), yaw, tiltZ);
    dummy.updateMatrix();
    this.body.setMatrixAt(i, dummy.matrix); this.glow.setMatrixAt(i, dummy.matrix);
    this.body.setColorAt(i, body); this.glow.setColorAt(i, glow);
    for (let s = 0; s < 2; s++) {
      legLocal.makeRotationX(Math.sin(phase + s * Math.PI) * 0.75 * swing); legLocal.setPosition(s ? 1.35 : -1.35, 6.6, 0);
      legWorld.multiplyMatrices(dummy.matrix, legLocal); this.legs.setMatrixAt(i * 2 + s, legWorld);
    }
  }
  end() {
    this.body.count = this.glow.count = this.n; this.legs.count = this.n * 2;
    for (const m of [this.body, this.glow, this.legs]) m.instanceMatrix.needsUpdate = true;
    this.body.instanceColor.needsUpdate = this.glow.instanceColor.needsUpdate = true;
  }
}
const crowd = new Crowd(760);

// Tracers: the squad's rounds, glowing in the gun's colour.
const bulletMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1.1, 1.1, 18), new THREE.MeshBasicMaterial({ color: 0xffffff }), 360);
bulletMesh.frustumCulled = false; bulletMesh.count = 0; scene.add(bulletMesh);

// Sparks: one additive point cloud for every burst, ember and trail.
class Sparks {
  constructor(max) {
    this.max = max; this.i = 0;
    this.pos = new Float32Array(max * 3); this.col = new Float32Array(max * 3); this.size = new Float32Array(max); this.alpha = new Float32Array(max);
    this.vel = new Float32Array(max * 3); this.life = new Float32Array(max); this.full = new Float32Array(max); this.drag = new Float32Array(max); this.grav = new Float32Array(max);
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute("color", new THREE.BufferAttribute(this.col, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute("size", new THREE.BufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute("alpha", new THREE.BufferAttribute(this.alpha, 1).setUsage(THREE.DynamicDrawUsage));
    this.mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: { scale: { value: 500 } },
      vertexShader: `attribute float size; attribute float alpha; attribute vec3 color; uniform float scale; varying vec3 vC; varying float vA;
        void main(){ vC = color; vA = alpha; vec4 mv = modelViewMatrix * vec4(position, 1.0); gl_PointSize = size * scale / -mv.z; gl_Position = projectionMatrix * mv; }`,
      fragmentShader: `varying vec3 vC; varying float vA; void main(){ float d = length(gl_PointCoord - 0.5); float a = smoothstep(0.5, 0.0, d); if (vA <= 0.0) discard; gl_FragColor = vec4(vC * vA * 1.8, a); }`,
    });
    this.points = new THREE.Points(g, this.mat); this.points.frustumCulled = false; scene.add(this.points);
  }
  spawn(x, y, z, vx, vy, vz, color, life, size, drag = 2, grav = -260) {
    const i = this.i; this.i = (this.i + 1) % this.max;
    this.pos.set([x, y, z], i * 3); this.vel.set([vx, vy, vz], i * 3);
    this.col[i * 3] = color.r; this.col[i * 3 + 1] = color.g; this.col[i * 3 + 2] = color.b;
    this.life[i] = this.full[i] = life; this.size[i] = size; this.drag[i] = drag; this.grav[i] = grav; this.alpha[i] = 1;
  }
  burst(x, y, z, color, n, speed = 160, size = 5, life = 0.7, up = 120) {
    const c = color instanceof THREE.Color ? color : new THREE.Color(color);
    for (let k = 0; k < n; k++) {
      const a = rand() * Math.PI * 2, e = rand() * 2 - 1, v = speed * (0.35 + rand() * 0.65), s = Math.sqrt(1 - e * e);
      this.spawn(x, y, z, Math.cos(a) * s * v, Math.abs(e) * v + up * rand(), Math.sin(a) * s * v, c, life * (0.5 + rand() * 0.7), size * (0.6 + rand() * 0.8));
    }
  }
  update(dt) {
    for (let i = 0; i < this.max; i++) {
      if (this.life[i] <= 0) { this.alpha[i] = 0; continue; }
      this.life[i] -= dt;
      const k = Math.exp(-this.drag[i] * dt);
      this.vel[i * 3] *= k; this.vel[i * 3 + 1] = this.vel[i * 3 + 1] * k + this.grav[i] * dt; this.vel[i * 3 + 2] *= k;
      this.pos[i * 3] += this.vel[i * 3] * dt; this.pos[i * 3 + 1] = Math.max(0.5, this.pos[i * 3 + 1] + this.vel[i * 3 + 1] * dt); this.pos[i * 3 + 2] += this.vel[i * 3 + 2] * dt;
      this.alpha[i] = clamp(this.life[i] / this.full[i], 0, 1);
    }
    const a = this.points.geometry.attributes;
    a.position.needsUpdate = a.alpha.needsUpdate = a.color.needsUpdate = a.size.needsUpdate = true;
  }
}
const sparks = new Sparks(6000);

// Shock rings on the ground.
const rings = [];
const ringGeo = new THREE.RingGeometry(0.82, 1, 64); ringGeo.rotateX(-Math.PI / 2);
function ring(x, z, color, size, life = 0.6) {
  let r = rings.find((q) => q.t >= q.life);
  if (!r) { r = { mesh: new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ transparent: true, blending: THREE.AdditiveBlending, depthWrite: false })) }; scene.add(r.mesh); rings.push(r); }
  r.mesh.position.set(x, 1.2, z); r.mesh.material.color.set(color).multiplyScalar(2.5); r.t = 0; r.life = life; r.size = size; r.mesh.visible = true;
}

// ---- HUD marks (count badges and floating text) -------------------------------------------------------------
const marks = $("marks"), v3 = new THREE.Vector3();
function toScreen(x, y, z) {
  v3.set(x, y, z).project(camera);
  return v3.z < 1 ? [(v3.x + 1) / 2 * innerWidth, (1 - v3.y) / 2 * innerHeight] : null;
}
const badgePool = [];
function badge(i, x, y, z, text, colour) {
  let b = badgePool[i];
  if (!b) { b = document.createElement("div"); b.className = "badge"; marks.append(b); badgePool[i] = b; }
  const p = toScreen(x, y, z);
  if (!p) { b.hidden = true; return; }
  b.hidden = false; b.style.left = p[0] + "px"; b.style.top = p[1] + "px";
  if (b.textContent !== text) b.textContent = text;
  if (b.dataset.c !== colour) { b.dataset.c = colour; b.style.background = colour; b.style.boxShadow = `0 0 16px ${colour}`; }
}
const pops = [];
function pop(text, x, z, colour, size = 26, y = 40) {
  const el = document.createElement("div"); el.className = "pop"; el.textContent = text; el.style.color = colour; el.style.fontSize = size + "px";
  marks.append(el); pops.push({ el, x, y, z, life: 1.1 });
}
const css = (hexColour) => "#" + new THREE.Color(hexColour).getHexString();

// ---- Level objects -------------------------------------------------------------------------------------------
const S = {
  phase: "ready", score: 0, level: 1, gun: 0, count: 8, dist: 0, x: 0, vx: 0, length: 3000, mode: "run",
  objs: [], bullets: [], orbs: [], rocks: [], missiles: [], debris: [], fireT: 0, foe: null, tick: 0, banner: 0,
  streak: 0, frenzy: 0, shield: 0, time: 0, slow: 0, shake: 0, punch: 0, hurt: 0, boss: null, newBest: false, muzzle: 0,
};
const mult = () => 1 + Math.min(S.streak, 20) * 0.1;
const realLabel = (s) => s.op === "add" ? (s.v >= 0 ? "+" : "−") + Math.abs(s.v) : (s.op === "mul" ? "×" : "÷") + s.v;
const gateLabel = (s) => s.mystery ? "?" : realLabel(s);
const gateGood = (s) => s.op === "mul" || (s.op === "add" && s.v >= 0);
function drawGate(p, s) {
  const { g, canvas: c } = p.tex.userData, w = c.width, h = c.height, good = gateGood(s), col = s.mystery ? "170,90,255" : good ? "70,170,255" : "255,60,110";
  g.clearRect(0, 0, w, h);
  const gr = g.createLinearGradient(0, 0, 0, h); gr.addColorStop(0, `rgba(${col},0.12)`); gr.addColorStop(1, `rgba(${col},0.5)`);
  g.fillStyle = gr; g.fillRect(0, 0, w, h);
  g.fillStyle = `rgba(${col},0.14)`; for (let y = 0; y < h; y += 8) g.fillRect(0, y, w, 3);
  g.strokeStyle = `rgba(${col},1)`; g.lineWidth = 10; g.shadowColor = `rgb(${col})`; g.shadowBlur = 24; g.strokeRect(6, 6, w - 12, h - 12);
  g.font = "900 150px Segoe UI, sans-serif"; g.textAlign = "center"; g.textBaseline = "middle"; g.fillStyle = "#fff"; g.shadowBlur = 36;
  g.fillText(gateLabel(s), w / 2, h / 2 + 8); g.shadowBlur = 0;
  p.tex.needsUpdate = true; p.label = gateLabel(s);
  p.post.material.color.set(s.mystery ? 0xaa5aff : good ? 0x46aaff : 0xff3c6e).multiplyScalar(1.3);
}
const postGeo = new THREE.BoxGeometry(7, 100, 7); postGeo.translate(0, 50, 0);
const topGeo = new THREE.BoxGeometry(HALF * 2 + 8, 6, 7);
function makeGate(o) {
  const g = new THREE.Group();
  o.panels = o.sides.map((s, i) => {
    const tex = canvasTexture(512, 256, () => {});
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(HALF - 14, 84), new THREE.MeshBasicMaterial({ map: tex, transparent: true, side: THREE.DoubleSide, depthWrite: false, color: new THREE.Color(1.2, 1.2, 1.2) }));
    mesh.position.set((i ? 1 : -1) * HALF / 2, 50, 0);
    const post = new THREE.Mesh(postGeo, new THREE.MeshBasicMaterial());
    post.position.x = (i ? 1 : -1) * (HALF + 2);
    g.add(mesh, post);
    const p = { mesh, tex, post, label: "" }; drawGate(p, s); return p;
  });
  const mid = new THREE.Mesh(postGeo, new THREE.MeshBasicMaterial({ color: new THREE.Color(0.55, 0.58, 0.85) }));
  const top = new THREE.Mesh(topGeo, new THREE.MeshBasicMaterial({ color: new THREE.Color(0.38, 0.4, 0.7) })); top.position.y = 100;
  g.add(mid, top);
  return g;
}
const crateGeo = new RoundedBoxGeometry(64, 44, 44, 3, 5);
const crateMat = new THREE.MeshStandardMaterial({ map: crateTex, emissiveMap: crateGlow, emissive: 0xffb84d, emissiveIntensity: 0.7, roughness: 0.45, metalness: 0.5 });
function gunModel(colour) {
  const parts = [[0, 0, 0, 30, 7, 7], [12, -8, 0, 6, 12, 6], [-4, -7, 0, 5, 9, 5], [-17, 0, 0, 8, 5, 5]].map(([x, y, z, w, h, d]) => { const b = new THREE.BoxGeometry(w, h, d); b.translate(x, y, z); return b; });
  return new THREE.Mesh(mergeGeometries(parts), new THREE.MeshBasicMaterial({ color: new THREE.Color(colour).multiplyScalar(2.2), transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false }));
}
const barMat = new THREE.MeshBasicMaterial({ color: 0x1a1a26 });
function hpBar(colour, width = 60) {
  const g = new THREE.Group(), back = new THREE.Mesh(new THREE.PlaneGeometry(width, 4), barMat), fill = new THREE.Mesh(new THREE.PlaneGeometry(width, 4), new THREE.MeshBasicMaterial({ color: new THREE.Color(colour).multiplyScalar(2) }));
  fill.position.z = 0.2; g.add(back, fill); g.userData = { fill, width }; g.rotation.x = -0.45; return g;
}
function setBar(bar, f) { const { fill, width } = bar.userData; f = clamp(f, 0, 1); fill.scale.x = Math.max(0.001, f); fill.position.x = -width / 2 * (1 - f); }
function makeCrate(o) {
  const g = new THREE.Group(), box = new THREE.Mesh(crateGeo, crateMat.clone());
  box.position.y = 22; box.castShadow = true; g.add(box);
  const next = GUNS[Math.min(GUNS.length - 1, S.gun + 1 + S.objs.filter((q) => q.type === "crate" && q !== o).length)];
  o.holo = gunModel(next.c); o.holo.position.y = 72; g.add(o.holo);
  const label = new THREE.Sprite(new THREE.SpriteMaterial({ map: labelTexture(next.name.toUpperCase(), css(next.c)), color: new THREE.Color(1.6, 1.6, 1.6), depthWrite: false }));
  label.scale.set(64, 16, 1); label.position.y = 98; g.add(label);
  o.bar = hpBar(0xffb84d); o.bar.position.set(0, 52, 0); g.add(o.bar);
  o.box = box;
  return g;
}
const barrelGeo = new THREE.CylinderGeometry(11, 11, 28, 20);
const barrelMat = new THREE.MeshStandardMaterial({ map: hazard, emissiveMap: hazard, emissive: 0xff5a1a, emissiveIntensity: 0.55, roughness: 0.4, metalness: 0.5 });
const barrelTopMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0xff6a2a).multiplyScalar(2.5) });
function makeBarrel(o) {
  const g = new THREE.Group(), b = new THREE.Mesh(barrelGeo, barrelMat.clone()), top = new THREE.Mesh(new THREE.CylinderGeometry(4, 4, 3, 12), barrelTopMat);
  b.position.y = 14; b.castShadow = true; top.position.y = 29.5; g.add(b, top); o.body = b; return g;
}
const sawMetal = new THREE.MeshStandardMaterial({ color: 0xb8bcd0, roughness: 0.25, metalness: 0.95 });
const sawGlow = new THREE.MeshBasicMaterial({ color: new THREE.Color(0xff7a2a).multiplyScalar(2.8) });
const slotMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0xff5a1a).multiplyScalar(1.6), transparent: true, opacity: 0.7, depthWrite: false });
function makeSaw() {
  const g = new THREE.Group(), blade = new THREE.Group();
  const disc = new THREE.Mesh(new THREE.CylinderGeometry(28, 28, 3, 40), sawMetal); disc.rotation.x = Math.PI / 2;
  const teeth = []; for (let i = 0; i < 16; i++) { const t = new THREE.ConeGeometry(4, 9, 4); t.translate(0, 31, 0); t.rotateZ(i / 16 * Math.PI * 2); teeth.push(t); }
  const tooth = new THREE.Mesh(mergeGeometries(teeth), sawMetal);
  const rim = new THREE.Mesh(new THREE.TorusGeometry(20, 1.6, 8, 40), sawGlow);
  const hub = new THREE.Mesh(new THREE.CylinderGeometry(6, 6, 6, 16), sawGlow); hub.rotation.x = Math.PI / 2;
  blade.add(disc, tooth, rim, hub); blade.position.y = 24; disc.castShadow = true;
  const slot = new THREE.Mesh(new THREE.PlaneGeometry(HALF * 2, 6), slotMat); slot.rotation.x = -Math.PI / 2; slot.position.y = 0.9;
  g.add(blade, slot);
  return { g, blade, slot };
}
const turretBaseGeo = new THREE.CylinderGeometry(11, 14, 34, 16); turretBaseGeo.translate(0, 17, 0);
const turretMat = new THREE.MeshStandardMaterial({ color: 0x3a3048, roughness: 0.35, metalness: 0.7 });
const eyeMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0xff2d6f).multiplyScalar(3) });
function makeTurret(o) {
  const g = new THREE.Group(), base = new THREE.Mesh(turretBaseGeo, turretMat), head = new THREE.Group();
  const shell = new THREE.Mesh(new RoundedBoxGeometry(24, 15, 24, 2, 4), turretMat.clone()); shell.castShadow = base.castShadow = true;
  const eye = new THREE.Mesh(new THREE.BoxGeometry(14, 3.5, 2), eyeMat); eye.position.set(0, 2, -12);
  const barrel = new THREE.Mesh(new THREE.CylinderGeometry(2.2, 2.2, 18, 10), turretMat); barrel.rotation.x = Math.PI / 2; barrel.position.set(0, -3, -18);
  head.add(shell, eye, barrel); head.position.y = 42; g.add(base, head);
  o.head = head; o.shell = shell; o.bar = hpBar(0xff2d6f, 40); o.bar.position.y = 64; g.add(o.bar);
  return g;
}
const orbGeo = new THREE.IcosahedronGeometry(13, 0), coreGeo = new THREE.SphereGeometry(6.5, 16, 12), beamGeo = new THREE.CylinderGeometry(11, 11, 160, 20, 1, true);
function makePower(o) {
  const P = POWERS[o.kind], g = new THREE.Group(), c = new THREE.Color(P.c);
  const shell = new THREE.Mesh(orbGeo, new THREE.MeshBasicMaterial({ color: c.clone().multiplyScalar(2), wireframe: true }));
  const core = new THREE.Mesh(coreGeo, new THREE.MeshBasicMaterial({ color: c.clone().multiplyScalar(3.2) }));
  const beam = new THREE.Mesh(beamGeo, new THREE.MeshBasicMaterial({ color: c, transparent: true, opacity: 0.14, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
  beam.position.y = 80;
  const label = new THREE.Sprite(new THREE.SpriteMaterial({ map: labelTexture(P.name, css(P.c)), color: new THREE.Color(1.5, 1.5, 1.5), depthWrite: false }));
  label.scale.set(72, 18, 1); label.position.y = 52;
  shell.position.y = core.position.y = 24;
  g.add(shell, core, beam, label); o.shell = shell; o.core = core;
  return g;
}
function makeFinish() {
  const g = new THREE.Group();
  const checker = canvasTexture(512, 64, (q, w, h) => { for (let x = 0; x < 16; x++) for (let y = 0; y < 2; y++) { q.fillStyle = (x + y) % 2 ? "#ffffff" : "#15121f"; q.fillRect(x * 32, y * 32, 32, 32); } });
  const strip = new THREE.Mesh(new THREE.PlaneGeometry(HALF * 2, 28), new THREE.MeshStandardMaterial({ map: checker, emissiveMap: checker, emissive: 0xffffff, emissiveIntensity: 0.3, roughness: 0.4 }));
  strip.rotation.x = -Math.PI / 2; strip.position.y = 0.7;
  const banner = new THREE.Mesh(new THREE.BoxGeometry(HALF * 2 + 40, 26, 6), new THREE.MeshStandardMaterial({ map: checker, emissiveMap: checker, emissive: 0xffffff, emissiveIntensity: 0.45 })); banner.userData.arch = true;
  banner.position.y = 150;
  for (const s of [-1, 1]) { const p = new THREE.Mesh(new THREE.BoxGeometry(10, 160, 10), new THREE.MeshBasicMaterial({ color: new THREE.Color(ACCENT).multiplyScalar(2.5) })); p.position.set(s * (HALF + 20), 80, 0); p.userData.arch = true; g.add(p); }
  g.add(strip, banner);
  return g;
}

// The Warden: a walking siege robot that guards the end of every road.
const boss = (() => {
  const metal = new THREE.MeshStandardMaterial({ color: 0x6a6090, emissive: 0x2a0a1e, roughness: 0.3, metalness: 0.7 });
  const trim = new THREE.MeshStandardMaterial({ color: 0x1c1826, roughness: 0.5, metalness: 0.6 });
  const glowM = new THREE.MeshBasicMaterial({ color: new THREE.Color(0xff2d6f).multiplyScalar(3) });
  const part = (geo, mat, x, y, z, parent) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.castShadow = true; parent.add(m); return m; };
  const root = new THREE.Group(), body = new THREE.Group(); root.add(body);
  const hips = part(new RoundedBoxGeometry(80, 22, 50, 2, 6), trim, 0, 84, 0, body);
  const torso = part(new RoundedBoxGeometry(120, 80, 66, 3, 12), metal, 0, 136, 0, body);
  const core = part(new THREE.SphereGeometry(14, 24, 16), glowM.clone(), 0, 140, -30, body);
  part(new THREE.BoxGeometry(90, 6, 4), glowM, 0, 112, -34, body);
  const head = new THREE.Group(); head.position.set(0, 190, -6); body.add(head);
  part(new RoundedBoxGeometry(50, 34, 42, 2, 8), metal, 0, 0, 0, head);
  const visor = part(new THREE.BoxGeometry(40, 7, 4), glowM, 0, 3, -21.5, head);
  part(new THREE.ConeGeometry(4, 22, 6), trim, -16, 26, 0, head); part(new THREE.ConeGeometry(4, 22, 6), trim, 16, 26, 0, head);
  const limbs = (side, y, upper, lower, w) => {
    const pivot = new THREE.Group(); pivot.position.set(side, y, 0); body.add(pivot);
    part(new RoundedBoxGeometry(w, upper, w, 2, 5), metal, 0, -upper / 2, 0, pivot);
    const knee = new THREE.Group(); knee.position.y = -upper; pivot.add(knee);
    part(new RoundedBoxGeometry(w + 4, lower, w + 4, 2, 5), trim, 0, -lower / 2, 0, knee);
    return { pivot, knee };
  };
  const legL = limbs(-28, 82, 42, 42, 26), legR = limbs(28, 82, 42, 42, 26);
  const armL = limbs(-80, 166, 54, 54, 24), armR = limbs(80, 166, 54, 54, 24);
  for (const a of [armL, armR]) { part(new RoundedBoxGeometry(36, 30, 36, 2, 8), metal, 0, -58, 0, a.knee); part(new THREE.BoxGeometry(30, 4, 4), glowM, 0, -60, -18.5, a.knee); }
  for (const s of [-1, 1]) part(new RoundedBoxGeometry(44, 18, 56, 2, 6), trim, s * 80, 180, 0, body);
  root.scale.setScalar(1.55);
  scene.add(root);
  return { root, body, head, core, visor, legL, legR, armL, armR, torso };
})();
const zoneMat = new THREE.MeshBasicMaterial({ color: 0xff2040, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false });
const slamZone = new THREE.Mesh(new THREE.PlaneGeometry(HALF, 320), zoneMat); slamZone.rotation.x = -Math.PI / 2; slamZone.position.y = 1.4; slamZone.renderOrder = 3; scene.add(slamZone);
const rockGeo = new THREE.IcosahedronGeometry(11, 1), rockMat = new THREE.MeshStandardMaterial({ color: 0x3a2018, emissive: 0xff5a1a, emissiveIntensity: 1.6, roughness: 0.9, flatShading: true });
const orbShotGeo = new THREE.SphereGeometry(5.5, 14, 10), orbShotMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0xff2d6f).multiplyScalar(3) });
const missileGeo = new THREE.ConeGeometry(4, 22, 8), missileMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0xff4dd2).multiplyScalar(2.6) });
const markerMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0xff2d6f).multiplyScalar(2), transparent: true, opacity: 0.8, blending: THREE.AdditiveBlending, depthWrite: false });
const pools = { rock: [], orb: [], missile: [], marker: [] };
function pooled(kind, i) {
  let m = pools[kind][i];
  if (!m) {
    m = kind === "rock" ? new THREE.Mesh(rockGeo, rockMat) : kind === "orb" ? new THREE.Mesh(orbShotGeo, orbShotMat) : kind === "missile" ? new THREE.Mesh(missileGeo, missileMat) : new THREE.Mesh(ringGeo, markerMat);
    if (kind === "rock") m.castShadow = true;
    scene.add(m); pools[kind][i] = m;
  }
  m.visible = true; return m;
}
function hidePools(kind, from) { for (let i = from; i < pools[kind].length; i++) pools[kind][i].visible = false; }
const shield = new THREE.Mesh(new THREE.SphereGeometry(1, 40, 24), new THREE.ShaderMaterial({
  transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: { time: { value: 0 }, fade: { value: 1 } },
  vertexShader: "varying vec3 vN; varying vec3 vV; varying vec3 vP; void main(){ vec4 w = modelMatrix * vec4(position, 1.0); vP = position; vN = normalize(mat3(modelMatrix) * normal); vV = normalize(cameraPosition - w.xyz); gl_Position = projectionMatrix * viewMatrix * w; }",
  fragmentShader: "uniform float time; uniform float fade; varying vec3 vN; varying vec3 vV; varying vec3 vP; void main(){ float f = pow(clamp(1.0 - abs(dot(vN, vV)), 0.0, 1.0), 2.2); float band = 0.5 + 0.5 * sin(vP.y * 18.0 - time * 5.0); vec3 c = vec3(0.35, 0.8, 1.0) * (f * 0.6 + band * 0.03); gl_FragColor = vec4(c * fade, 1.0); }",
}));
shield.visible = false; scene.add(shield);

// ---- Building a level ------------------------------------------------------------------------------------
function addObj(o) {
  o.view = o.type === "gates" ? makeGate(o) : o.type === "crate" ? makeCrate(o) : o.type === "barrel" ? makeBarrel(o) : o.type === "saw" ? (o.saw = makeSaw()).g : o.type === "turret" ? makeTurret(o) : o.type === "power" ? makePower(o) : o.type === "finish" ? makeFinish() : null;
  if (o.view) { o.view.position.set(o.x || 0, 0, -o.z); scene.add(o.view); }
  S.objs.push(o);
}
function disposeView(o) {
  if (!o.view) return;
  scene.remove(o.view);
  o.view.traverse((m) => {
    if (o.type === "gates" && m.isMesh) { m.material.map?.dispose(); m.material.dispose(); m.geometry !== postGeo && m.geometry !== topGeo && m.geometry.dispose(); }
    if ((o.type === "crate" || o.type === "power") && m.isSprite) { m.material.map.dispose(); m.material.dispose(); }
  });
  o.view = null;
}
function clearLevel() {
  for (const o of S.objs) disposeView(o);
  for (const p of pops) p.el.remove();
  pops.length = 0;
  S.objs = []; S.bullets = []; S.orbs = []; S.rocks = []; S.missiles = []; S.debris = [];
}
// A trail of gems: a straight line, a diagonal or a weave across the road.
function gemTrail(z0) {
  const n = ri(7, 11), a = (rand() * 2 - 1) * 150, b = (rand() * 2 - 1) * 150, weave = rand() < 0.35;
  for (let i = 0; i < n; i++) {
    const t = i / (n - 1), x = weave ? Math.sin(t * Math.PI * 2) * 130 : lerp(a, b, t);
    addObj({ type: "gem", z: z0 + i * 24, x, spin: i * 0.4 });
  }
}
function build() {
  clearLevel();
  S.gemChain = 0; S.gemT = 0;
  const lv = S.level;
  Object.assign(S, { count: 8 + (lv - 1) * 3, length: 3400 + lv * 450, dist: 0, x: 0, mode: "run", fireT: 0, foe: null, tick: 0, banner: 0, frenzy: 0, shield: 0 });
  const hp = 220 + lv * 240;
  S.boss = { z: S.length + 380, x: 0, hp, max: hp, throwT: 2.2, slamT: 4.5, flash: 0, bite: 0, slam: null, throwAnim: 0, dead: false, fall: 0, walk: 0 };
  boss.root.visible = true; boss.root.rotation.set(0, Math.PI, 0); boss.body.position.y = 0;
  let crates = 0, powers = 0;
  for (let z = 560, k = 0; z < S.length - 300; z += ri(360, 440), k++) {
    if (k % 3 === 0) {
      const good = () => rand() < 0.25 ? { op: "mul", v: rand() < 0.8 ? 2 : 3 } : { op: "add", v: ri(4, 10 + lv * 4) };
      const bad = () => rand() < 0.3 ? { op: "div", v: 2 } : { op: "add", v: -ri(3, 8 + lv * 4) };
      const roll = rand(), pair = roll < 0.42 ? [good(), bad()] : roll < 0.84 ? [bad(), good()] : [good(), good()];
      // From level 2 one side may be a mystery: a big win or a big loss, until it's shot enough to show itself.
      if (lv >= 2 && rand() < 0.35) pair[rand() < 0.5 ? 0 : 1] = { ...(rand() < 0.55 ? { op: "mul", v: rand() < 0.6 ? 2 : 3 } : rand() < 0.5 ? { op: "div", v: 2 } : { op: "add", v: -ri(10, 14 + lv * 5) }), mystery: true };
      addObj({ type: "gates", z, sides: pair.map((s) => ({ ...s, acc: 0, flash: 0 })) });
      if (rand() < 0.45) gemTrail(z + 150);
      continue;
    }
    const r = rand();
    if (r < 0.28) addObj({ type: "enemy", z, x: (rand() * 2 - 1) * 110, n: null, acc: 0, flash: 0 });
    else if (r < 0.42 && S.gun + crates < GUNS.length - 1) { crates++; const chp = 30 + lv * 20; addObj({ type: "crate", z, x: (rand() < 0.5 ? -1 : 1) * 110, hp: chp, max: chp, flash: 0 }); }
    else if (r < 0.52 && lv >= 2) addObj({ type: "saw", z, x: 0, phase: rand() * 6, speed: 1.1 + rand() * 0.5 + lv * 0.06, hitT: 0 });
    else if (r < 0.61 && lv >= 2) { const thp = 24 + lv * 14; addObj({ type: "turret", z, x: (rand() < 0.5 ? -1 : 1) * (HALF - 34), hp: thp, max: thp, fireT: 0.8, flash: 0 }); }
    else if (r < 0.71 || (powers === 0 && z > S.length * 0.4)) { powers++; const kinds = ["frenzy", "frenzy", "shield", "shield", "strike"]; addObj({ type: "power", z, x: (rand() * 2 - 1) * 150, kind: kinds[Math.floor(rand() * kinds.length)] }); }
    else if (r < 0.83) addObj({ type: "recruits", z, x: (rand() * 2 - 1) * 140, n: ri(3, 6 + lv * 2), wave: rand() * 6 });
    else if (r < 0.92) gemTrail(z - 60);
    else for (let i = ri(2, 3); i > 0; i--) addObj({ type: "barrel", z: z + ri(-30, 30), x: -170 + rand() * 340, hp: 5 + lv * 2, flash: 0 });
  }
  addObj({ type: "finish", z: S.length, x: 0 });
  $("bossbar").style.display = "none";
}

// ---- Combat ------------------------------------------------------------------------------------------------
const PINK = new THREE.Color(0xff3d7a), ORANGE = new THREE.Color(0xff8a3a), WHITE = new THREE.Color(0xffffff);
function lose(k, cause) {
  const n = Math.min(S.count, k);
  if (n <= 0) return;
  if (cause !== "battle") sfx.hurt();
  S.count -= n; S.hurt = Math.min(1, S.hurt + 0.25 + n * 0.02); S.shake = Math.min(14, S.shake + 2 + n * 0.25);
  if (n >= 2) pop("−" + n, S.x, S.dist + 20, "#ff5a86", 28);
  fling(S.x, S.dist, Math.min(n, 14), ACCENT, cause);
  if (cause !== "battle") S.streak = 0;
}
function fling(x, z, n, colour, cause = "") {
  for (let i = 0; i < n; i++) {
    const a = rand() * Math.PI * 2, v = 60 + rand() * 140;
    S.debris.push({ x: x + (rand() - 0.5) * 30, y: 2, z: -z + (rand() - 0.5) * 30, vx: Math.cos(a) * v, vy: 140 + rand() * 160 + (cause === "boom" ? 120 : 0), vz: Math.sin(a) * v, rx: 0, rz: 0, wx: (rand() - 0.5) * 14, wz: (rand() - 0.5) * 14, life: 1.6, colour });
  }
}
function boom(x, z, size = 1, colour = ORANGE) {
  sparks.burst(x, 14, -z, colour, Math.round(70 * size), 260 * size, 7 * size, 0.9, 160);
  sparks.burst(x, 14, -z, new THREE.Color(0xffe2a0), Math.round(30 * size), 140 * size, 10 * size, 0.5, 60);
  ring(x, -z, colour, 120 * size, 0.55); ring(x, -z, 0xffffff, 70 * size, 0.35);
  flash(x, 40, -z, colour, 6 * size);
  S.shake = Math.min(16, S.shake + 5 * size);
  sfx.boom(size);
}
function killEnemies(o, k) {
  const n = Math.min(o.n, k); o.n -= n; S.score += n * mult();
  fling(o.x, o.z, Math.min(n, 10), PINK, "boom");
  if (o.n <= 0) { o.dead = true; S.streak++; }
}
function explode(o, onSquad) {
  o.dead = true; boom(o.x, o.z, 1.1);
  for (const e of S.objs) if (e.type === "enemy" && !e.dead && e.n !== null && Math.hypot(e.x - o.x, e.z - o.z) < 110) killEnemies(e, 8);
  if (onSquad) { if (S.shield > 0) shieldBlock(); else lose(5 + S.level, "boom"); }
}
function shieldBlock() { sparks.burst(S.x, 20, -S.dist, new THREE.Color(0x58c8ff), 40, 200, 6, 0.6); ring(S.x, -S.dist, 0x58c8ff, radius(S.count) + 40, 0.4); }
function upgrade(o) {
  o.dead = true; S.gun = Math.min(GUNS.length - 1, S.gun + 1); S.score += 25 * mult();
  sfx.upgrade();
  const G = GUNS[S.gun];
  pop(G.name.toUpperCase() + "!", o.x, o.z, css(G.c), 34, 70);
  sparks.burst(o.x, 30, -o.z, new THREE.Color(G.c), 80, 220, 7, 0.9);
  ring(o.x, -o.z, G.c, 130, 0.6); flash(o.x, 40, -o.z, G.c, 5); S.punch = 6;
}
function hit(b) {
  for (const orb of S.orbs) if (!orb.dead && Math.hypot(b.x - orb.x, b.z - orb.z) < 11) { orb.dead = true; b.dead = true; sparks.burst(orb.x, 12, -orb.z, PINK, 14, 120, 4, 0.4); return; }
  for (const o of S.objs) {
    if (o.dead) continue;
    if (o.type === "gates") {
      if (o.passed || Math.abs(b.z - o.z) > 12) continue;
      const s = o.sides[b.x < 0 ? 0 : 1]; s.flash = 0.1;
      if (s.mystery) { s.acc += b.dmg; if (s.acc >= (3 + S.level) * 4) { s.mystery = false; s.acc = 0; reveal(o, s, b.x < 0 ? 0 : 1); } }
      else if (s.op === "add") { s.acc += b.dmg; const cost = 3 + S.level; while (s.acc >= cost) { s.acc -= cost; s.v++; } }
      sparks.spawn(b.x, 30 + rand() * 40, -o.z + 1, (rand() - 0.5) * 80, 40, 60, s.mystery ? new THREE.Color(0xaa5aff) : gateGood(s) ? new THREE.Color(0x46aaff) : PINK, 0.35, 5);
      b.dead = true; return;
    }
    if (o.type === "enemy" && o.n !== null) {
      const r = radius(o.n); if (Math.hypot(b.x - o.x, b.z - o.z) > r + 4) continue;
      o.acc += b.dmg; o.flash = 0.08;
      while (o.acc >= 2 && o.n > 0) { o.acc -= 2; o.n--; S.score += mult(); sparks.burst(o.x + (rand() - 0.5) * r, 10, -(o.z + (rand() - 0.5) * r), PINK, 5, 90, 4, 0.4); if (rand() < 0.3) fling(o.x, o.z, 1, PINK); }
      if (o.n <= 0) { o.dead = true; S.streak++; pop("WIPED", o.x, o.z, "#ff7aa2", 24); }
      b.dead = true; return;
    }
    if (o.type === "crate") {
      if (Math.abs(b.x - o.x) > 34 || Math.abs(b.z - o.z) > 26) continue;
      o.hp -= b.dmg; o.flash = 0.08; sparks.spawn(b.x, 30, -o.z + 22, (rand() - 0.5) * 120, 80, 80, ORANGE, 0.3, 4);
      if (o.hp <= 0) upgrade(o);
      b.dead = true; return;
    }
    if (o.type === "barrel") {
      if (Math.hypot(b.x - o.x, b.z - o.z) > 14) continue;
      o.hp -= b.dmg; o.flash = 0.08; if (o.hp <= 0) explode(o, false);
      b.dead = true; return;
    }
    if (o.type === "turret") {
      if (Math.hypot(b.x - o.x, b.z - o.z) > 16) continue;
      o.hp -= b.dmg; o.flash = 0.08; sparks.spawn(b.x, 42, -o.z + 12, (rand() - 0.5) * 120, 80, 80, PINK, 0.3, 4);
      if (o.hp <= 0) { o.dead = true; boom(o.x, o.z, 0.8, PINK); S.score += 30 * mult(); S.streak++; pop("+" + fmt(30 * mult()), o.x, o.z, "#ff7aa2", 22); }
      b.dead = true; return;
    }
  }
  const B = S.boss;
  if (S.mode === "boss" && !B.dead && Math.abs(b.x - B.x) < 110 && b.z > B.z - 60) {
    B.hp -= b.dmg; B.flash = 0.06; b.dead = true;
    sparks.spawn(b.x, 90 + rand() * 120, -B.z + 50, (rand() - 0.5) * 160, rand() * 120, 120, rand() < 0.5 ? PINK : ORANGE, 0.4, 5);
  }
}
function reveal(o, s, side) {
  const good = gateGood(s), x = (side ? 1 : -1) * HALF / 2;
  pop(realLabel(s) + (good ? "  JACKPOT!" : "  TRAP!"), x, o.z, good ? "#6fe3ff" : "#ff5a86", 30, 110);
  sparks.burst(x, 50, -o.z, new THREE.Color(good ? 0x46aaff : 0xff3c6e), 50, 160, 6, 0.6, 40);
  sfx.reveal(good);
}
function collect(o) {
  sfx.power();
  o.dead = true; const P = POWERS[o.kind], c = new THREE.Color(P.c);
  sparks.burst(o.x, 24, -o.z, c, 60, 200, 7, 0.8); ring(o.x, -o.z, P.c, 110, 0.5); flash(o.x, 30, -o.z, P.c, 5);
  pop(P.name + "!", o.x, o.z, css(P.c), 32, 60); S.punch = 5; S.score += 15 * mult();
  if (o.kind === "frenzy") S.frenzy = P.time;
  else if (o.kind === "shield") S.shield = P.time;
  else {
    // Airstrike: a missile on every enemy squad, turret and barrel in the next stretch of road.
    let k = 0;
    for (const e of S.objs) {
      if (e.dead || e.z < S.dist || e.z > S.dist + 1400 || !["enemy", "turret", "barrel"].includes(e.type)) continue;
      if (e.type === "enemy" && e.n === null) sizeEnemy(e);
      S.missiles.push({ target: e, t: -k++ * 0.11, dur: 0.75, x: e.x + (rand() - 0.5) * 300 });
    }
  }
}
function sizeEnemy(o) { o.n = Math.max(3, Math.round(S.count * (0.45 + rand() * 0.6)) + Math.floor(rand() * (S.level * 2 + 3))); }

function step(dt) {
  const lv = S.level, G = GUNS[S.gun], R = radius(S.count), lim = Math.max(0, HALF - 6 - R);
  let want = S.x;
  if (keys.left || keys.right) want = S.x + ((keys.right ? 1 : 0) - (keys.left ? 1 : 0)) * 1000;
  else if (Math.abs(padX) > 0.2) want = S.x + padX * 1000; // a controller's stick or D-pad
  else if (pointerX !== null) want = pointerX;
  const before = S.x;
  S.x = clamp(S.x + clamp(want - S.x, -560 * dt, 560 * dt), -lim, lim);
  S.vx = lerp(S.vx, (S.x - before) / Math.max(dt, 1e-4), 0.2);
  if (S.mode === "run") S.dist += (260 + lv * 10) * dt;
  S.frenzy = Math.max(0, S.frenzy - dt); S.shield = Math.max(0, S.shield - dt);
  // The squad fires in volleys: a few visible rounds carry the whole squad's damage. Frenzy fires faster.
  S.fireT -= dt;
  if (S.fireT <= 0 && S.mode !== "won" && S.count > 0) {
    const rate = G.rate * (S.frenzy > 0 ? 0.45 : 1);
    S.fireT = Math.max(S.fireT + rate, 0);
    const shown = Math.min(S.count, SHOWN), shooters = Math.min(S.count, S.frenzy > 0 ? 8 : 6), dmg = S.count * G.dps * G.rate / shooters;
    for (let i = 0; i < shooters; i++) { const [ox, oy] = spot(Math.floor(rand() * shown)); S.bullets.push({ x: S.x + ox + 2.9, z: S.dist - oy + 9, dmg }); }
    S.muzzle = 1; sfx.shot(S.gun);
  }
  for (const b of S.bullets) { b.z += 1050 * dt; if (b.z > S.dist + 680) b.dead = true; else hit(b); }
  S.bullets = S.bullets.filter((b) => !b.dead);
  for (const o of S.objs) { if (o.sides) for (const s of o.sides) s.flash -= dt; else o.flash -= dt; }
  // Enemy squads are sized as they come into view, against the squad you have by then.
  for (const o of S.objs) if (o.type === "enemy" && o.n === null && o.z - S.dist < 660) sizeEnemy(o);
  if (S.mode === "run") {
    for (const o of S.objs) {
      if (o.dead) continue;
      const dz = o.z - S.dist;
      if (o.type === "gates" && !o.passed && o.z <= S.dist) {
        o.passed = true;
        const side = S.x < 0 ? 0 : 1, s = o.sides[side], other = o.sides[1 - side], was = S.count;
        if (s.mystery) { s.mystery = false; reveal(o, s, side); }
        const apply = (q, n) => q.op === "add" ? Math.max(0, n + q.v) : q.op === "mul" ? n * q.v : Math.ceil(n / q.v);
        S.count = apply(s, was);
        const d = S.count - was, smart = S.count > apply(other, was);
        pop(d >= 0 ? "+" + d : "−" + -d, S.x, S.dist + 30, d >= 0 ? "#6fe3ff" : "#ff5a86", 40, 50);
        const c = new THREE.Color(gateGood(s) ? 0x46aaff : 0xff3c6e);
        for (let k = 0; k < 90; k++) sparks.spawn((side ? 1 : -1) * (10 + rand() * (HALF - 20)), 8 + rand() * 90, -o.z, (rand() - 0.5) * 60, rand() * 60, -80 - rand() * 160, c, 0.7, 6);
        if (d > 0) sfx.good(s.op === "mul"); else sfx.bad();
        if (d > 0) { S.streak++; if (smart && o.sides.some((q) => !gateGood(q))) { const bonus = 25 * mult(); S.score += bonus; pop("SMART PICK +" + fmt(bonus), S.x, S.dist + 30, "#ffcf4d", 22, 90); } }
        else S.streak = 0;
        if (s.op === "mul") { S.punch = s.v === 3 ? 12 : 8; if (s.v === 3) S.slow = 0.6; flash(S.x, 40, -S.dist, 0x46aaff, 6); }
        disposeView(o);
      } else if (o.type === "recruits") {
        if (Math.abs(dz) < R + 10 && Math.abs(o.x - S.x) < R + radius(o.n)) {
          o.dead = true; S.count += o.n; S.score += o.n * 2 * mult(); sfx.recruit();
          pop("+" + o.n + " RECRUITS", o.x, o.z, "#6fffc8", 26, 50);
          sparks.burst(o.x, 14, -o.z, ACCENT, 40, 160, 5, 0.6);
        }
      } else if (o.type === "gem") {
        if (Math.abs(dz) < R * 0.7 + 8 && Math.abs(o.x - S.x) < R * 0.85 + 10) {
          o.dead = true; S.gemChain = S.time - S.gemT < 1.2 ? S.gemChain + 1 : 0; S.gemT = S.time;
          const v = 5 * (1 + S.gemChain) * mult(); S.score += v; sfx.gem(S.gemChain);
          sparks.burst(o.x, 16, -o.z, new THREE.Color(0x7dffcf), 12, 120, 4, 0.4, 60);
          if (S.gemChain >= 4 && S.gemChain % 2 === 0) pop("+" + fmt(v), o.x, o.z, "#7dffcf", 20, 40);
        }
      } else if (o.type === "enemy" && o.n !== null) {
        const r = radius(o.n);
        if (dz < R + r && dz > -r && Math.abs(o.x - S.x) < R + r) { S.mode = "battle"; S.foe = o; S.tick = 0; }
      } else if (o.type === "barrel") {
        if (dz < R * 0.8 && dz > -R && Math.abs(o.x - S.x) < R + 12) explode(o, true);
      } else if (o.type === "power") {
        if (Math.abs(dz) < R + 12 && Math.abs(o.x - S.x) < R + 16) collect(o);
      } else if (o.type === "saw") {
        o.x = Math.sin(S.time * o.speed + o.phase) * (HALF - 32); o.hitT -= dt;
        if (Math.abs(dz) < R * 0.8 + 6 && Math.abs(o.x - S.x) < R * 0.75 + 26 && o.hitT <= 0) {
          o.hitT = 0.12;
          if (S.shield > 0) shieldBlock(); else { lose(Math.max(1, Math.ceil(S.count * 0.05)), "saw"); sparks.burst(o.x, 20, -o.z, ORANGE, 20, 200, 4, 0.4); }
        }
      } else if (o.type === "turret" && dz > 90 && dz < 860) {
        if ((o.fireT -= dt) <= 0) {
          o.fireT = Math.max(1.0, 2.1 - lv * 0.1);
          const ax = S.x - o.x, az = S.dist - o.z, l = Math.hypot(ax, az) || 1;
          S.orbs.push({ x: o.x, z: o.z - 18, vx: ax / l * 300, vz: az / l * 300, life: 4 });
          sparks.burst(o.x, 40, -(o.z - 18), PINK, 10, 90, 5, 0.3, 0); o.flash = 0.1;
        }
      }
    }
    if (S.mode === "run" && S.dist >= S.length) {
      S.dist = S.length; S.mode = "boss"; const B = S.boss; B.hp = B.max = 100 + lv * 90 + S.count * G.dps * 4.5;
      showBanner("THE WARDEN", "Shoot it down. Dodge the rocks" + (lv >= 2 ? " and the slams." : "."), true, 2);
      $("bossbar").style.display = "block";
    }
  }
  for (const orb of S.orbs) {
    orb.x += orb.vx * dt; orb.z += orb.vz * dt; orb.life -= dt;
    if (orb.life <= 0) orb.dead = true;
    else if (Math.hypot(orb.x - S.x, orb.z - S.dist) < R * 0.85 + 6) { orb.dead = true; if (S.shield > 0) shieldBlock(); else { lose(2 + lv, "orb"); sparks.burst(orb.x, 12, -orb.z, PINK, 30, 160, 5, 0.5); } }
  }
  S.orbs = S.orbs.filter((o) => !o.dead);
  if (S.mode === "battle") {
    // Up close the two squads trade soldiers one for one until one side is gone.
    const o = S.foe; S.tick += dt;
    while (S.tick >= 0.03 && o.n > 0 && S.count > 0) {
      S.tick -= 0.03;
      const k = Math.min(o.n, S.count, Math.max(1, Math.ceil(Math.min(o.n, S.count) * 0.04)));
      o.n -= k; S.count -= k; S.score += k * mult();
      sparks.burst((o.x + S.x) / 2 + (rand() - 0.5) * 40, 12, -(S.dist + radius(S.count)), rand() < 0.5 ? PINK : ACCENT, 3, 120, 5, 0.4);
      if (rand() < 0.35) fling((o.x + S.x) / 2, S.dist + radius(S.count), 1, rand() < 0.5 ? PINK : ACCENT, "battle");
      S.shake = Math.min(6, S.shake + 0.4); sfx.clash();
    }
    if (o.n <= 0) { o.dead = true; S.mode = "run"; S.foe = null; S.streak++; pop("WIPED", o.x, o.z, "#ff7aa2", 26); }
  }
  if (S.mode === "boss") stepBoss(dt, R);
  for (const r of S.rocks) {
    r.t += dt;
    if (r.t >= r.dur) {
      r.dead = true; boom(r.x, S.dist, 0.7, ORANGE);
      if (Math.abs(r.x - S.x) < R * 0.8 + 20) { if (S.shield > 0) shieldBlock(); else lose(3 + lv, "rock"); }
    }
  }
  S.rocks = S.rocks.filter((r) => !r.dead);
  for (const m of S.missiles) {
    m.t += dt;
    if (m.t >= m.dur && !m.done) {
      m.done = true; const e = m.target;
      if (!e.dead) {
        boom(e.x, e.z, 1, new THREE.Color(0xff4dd2));
        if (e.type === "enemy") killEnemies(e, 25 + lv * 5);
        else if (e.type === "turret") { e.dead = true; S.score += 30 * mult(); }
        else if (e.type === "barrel") explode(e, false);
      }
    }
  }
  S.missiles = S.missiles.filter((m) => !m.done);
  for (const o of S.objs) if (o.dead || o.z < S.dist - 260) disposeView(o);
  S.objs = S.objs.filter((o) => !o.dead && o.z > S.dist - 260);
  if (S.mode === "won" && (S.banner -= dt) <= 0) { S.level++; build(); showBanner(`Level ${S.level}`, "A new road. Bigger squads, tougher Warden.", false, 1.6); }
  if (S.count <= 0 && S.mode !== "won") { S.count = 0; gameOver(); }
}
function stepBoss(dt, R) {
  const B = S.boss, lv = S.level, stop = S.dist + R + 70;
  if (B.dead) return;
  const moving = B.z > stop + 0.5;
  B.z = Math.max(stop, B.z - (28 + lv * 2) * dt); B.x += clamp(S.x - B.x, -70 * dt, 70 * dt); B.flash -= dt;
  if (moving) B.walk += dt * 3.2;
  if (!moving) { B.bite += dt * (4 + lv + S.count * 0.06); while (B.bite >= 1) { B.bite--; lose(1, "battle"); } if (rand() < dt * 6) sparks.burst(S.x, 20, -(S.dist + R), ORANGE, 6, 140, 5, 0.4); }
  B.throwAnim = Math.max(0, B.throwAnim - dt);
  if ((B.throwT -= dt) <= 0 && !B.slam) {
    B.throwT = Math.max(0.9, 2.1 - lv * 0.12); B.throwAnim = 0.5;
    S.rocks.push({ x: clamp(S.x + (rand() - 0.5) * 60, -190, 190), sx: B.x - 100, sz: B.z - 30, t: 0, dur: 1.15 });
  }
  if (lv >= 2 && !B.slam && (B.slamT -= dt) <= 0) { sfx.warn(); B.slam = { side: S.x < 0 ? -1 : 1, t: 0, dur: Math.max(0.8, 1.25 - lv * 0.04) }; B.slamT = Math.max(3.2, 6.2 - lv * 0.3); }
  if (B.slam) {
    const sl = B.slam; sl.t += dt;
    if (sl.t >= sl.dur && !sl.hit) {
      sl.hit = true; S.shake = 18; sfx.slam(); boom(sl.side * HALF / 2, S.dist + 60, 1.4, PINK);
      for (let k = 0; k < 8; k++) ring(sl.side * HALF / 2 + (rand() - 0.5) * 160, -(S.dist + 60 + (rand() - 0.5) * 200), 0xff2d6f, 60 + rand() * 60, 0.5);
      const inZone = sl.side < 0 ? S.x - R * 0.5 < 0 : S.x + R * 0.5 > 0;
      if (inZone) { if (S.shield > 0) shieldBlock(); else lose(Math.ceil(S.count * 0.22) + 3, "boom"); }
    }
    if (sl.t >= sl.dur + 0.45) B.slam = null;
  }
  if (B.hp <= 0) {
    B.dead = true; S.mode = "won"; S.banner = 3.2; S.slow = 1.1;
    sfx.win();
    const bonus = S.count * 10 * mult() + 200 * lv; S.score += bonus;
    for (let k = 0; k < 6; k++) setTimeout(() => boom(B.x + (rand() - 0.5) * 160, B.z + (rand() - 0.5) * 60, 1.2 + rand(), k % 2 ? PINK : ORANGE), k * 140);
    sparks.burst(B.x, 140, -B.z, new THREE.Color(0xffd0e0), 300, 420, 9, 1.4, 200);
    pop("+" + fmt(bonus), B.x, B.z, "#6fffc8", 40, 160);
    S.rocks = []; $("bossbar").style.display = "none";
    showBanner(`Level ${lv} cleared`, `Squad bonus +${fmt(bonus)}   ·   Next road in a moment`, false, 2.8);
  }
}

// ---- Drawing a frame --------------------------------------------------------------------------------------
const recruitBody = new THREE.Color(0xc9cde6), recruitGlow = new THREE.Color(0x6fffc8).multiplyScalar(2);
const tmpColor = new THREE.Color(), bodyCol = new THREE.Color(), glowCol = new THREE.Color(),enemyBody = new THREE.Color(0xff3d6e), enemyGlow = new THREE.Color(0xff5a3a).multiplyScalar(2.6);
const camPos = new THREE.Vector3(0, 220, 320), camLook = new THREE.Vector3();
let camX = 0, fov = 55;
function syncWorld(dt) {
  const t = S.time, R = radius(S.count), G = GUNS[S.gun], sz = -S.dist;
  // Squad, enemies and flung soldiers.
  crowd.begin();
  bodyCol.copy(ACCENT); glowCol.set(S.frenzy > 0 ? 0xffcf4d : G.c).multiplyScalar(2.6 + S.muzzle * 1.5);
  const running = S.phase !== "ready" && (S.mode === "run" || S.mode === "battle");
  const shown = Math.min(S.count, SHOWN);
  for (let i = 0; i < shown; i++) {
    const [dx, dy] = spot(i);
    crowd.add(S.x + dx, 0, sz + dy, 0, t * 14 + i * 1.7, running ? 1 : S.mode === "boss" ? 0.25 : 0, bodyCol, glowCol);
  }
  for (const o of S.objs) {
    if (o.type !== "enemy" || o.n === null || o.dead || o.z - S.dist > 1500) continue;
    tmpColor.copy(enemyBody); if (o.flash > 0) tmpColor.lerp(WHITE, 0.6);
    const charging = S.foe === o, n = Math.min(o.n, SHOWN);
    for (let i = 0; i < n; i++) { const [dx, dy] = spot(i); crowd.add(o.x + dx, 0, -(o.z + dy), Math.PI, t * 14 + i * 2.3, charging ? 1 : 0, tmpColor, enemyGlow); }
  }
  // Stray recruits wait in a loose group, waving the squad over.
  let gems = 0;
  for (const o of S.objs) {
    if (o.dead || o.z - S.dist > 1500) continue;
    if (o.type === "recruits") {
      for (let i = 0; i < o.n; i++) { const [dx, dy] = spot(i); crowd.add(o.x + dx * 1.3, Math.max(0, Math.sin(t * 6 + o.wave + i) * 3), -(o.z + dy * 1.3), Math.PI + Math.sin(t * 2 + i) * 0.6, 0, 0, recruitBody, recruitGlow, 0.05, Math.sin(t * 8 + i * 1.3) * 0.12); }
    } else if (o.type === "gem" && gems < 220) {
      dummy.position.set(o.x, 14 + Math.sin(t * 4 + o.spin) * 3, -o.z); dummy.rotation.set(0, t * 3 + o.spin, 0); dummy.updateMatrix(); gemMesh.setMatrixAt(gems++, dummy.matrix);
    }
  }
  gemMesh.count = gems; gemMesh.instanceMatrix.needsUpdate = true;
  for (const d of S.debris) {
    d.vy -= 520 * dt; d.x += d.vx * dt; d.y += d.vy * dt; d.z += d.vz * dt; d.rx += d.wx * dt; d.rz += d.wz * dt; d.life -= dt;
    if (d.y < 0) { d.y = 0; d.vy *= -0.3; d.vx *= 0.6; d.vz *= 0.6; d.wx *= 0.5; d.wz *= 0.5; }
    crowd.add(d.x, d.y, d.z, 0, 0, 0, d.colour, d.colour === ACCENT ? glowCol : enemyGlow, d.rx, d.rz + 0.0001);
  }
  S.debris = S.debris.filter((d) => d.life > 0);
  crowd.end();
  // Tracers.
  bulletMesh.material.color.set(S.frenzy > 0 ? 0xffcf4d : G.c).multiplyScalar(3.4);
  bulletMesh.count = Math.min(S.bullets.length, 360);
  for (let i = 0; i < bulletMesh.count; i++) { const b = S.bullets[i]; dummy.position.set(b.x, 10.6, -b.z); dummy.rotation.set(0, 0, 0); dummy.updateMatrix(); bulletMesh.setMatrixAt(i, dummy.matrix); }
  bulletMesh.instanceMatrix.needsUpdate = true;
  S.muzzle = Math.max(0, S.muzzle - dt * 10);
  // Level objects.
  for (const o of S.objs) {
    if (!o.view) continue;
    if (o.type === "gates") o.sides.forEach((s, i) => { const p = o.panels[i]; if (p.label !== gateLabel(s)) drawGate(p, s); p.mesh.material.color.setScalar(s.flash > 0 ? 1.38 : 1.2); });
    else if (o.type === "crate") { o.holo.rotation.y = t * 2; o.holo.position.y = 72 + Math.sin(t * 3) * 4; setBar(o.bar, o.hp / o.max); o.box.material.emissiveIntensity = o.flash > 0 ? 1.05 : 0.7; }
    else if (o.type === "barrel") { o.view.position.x = o.x; o.body.material.emissiveIntensity = o.flash > 0 ? 1.1 : 0.6 + 0.2 * Math.sin(t * 2.5 + o.z); }
    else if (o.type === "saw") { o.saw.blade.position.x = o.x; o.saw.blade.rotation.z -= dt * 16 * Math.sign(Math.cos(S.time * o.speed + o.phase) || 1); if (rand() < 0.6) sparks.spawn(o.x, 2, -o.z, (rand() - 0.5) * 200, 80 + rand() * 120, (rand() - 0.5) * 60, ORANGE, 0.35, 4); }
    else if (o.type === "turret") { o.head.rotation.y = Math.atan2(-(S.x - o.x), S.dist - o.z); setBar(o.bar, o.hp / o.max); o.shell.material.emissive.setHex(o.flash > 0 ? 0x5a1028 : 0x000000); }
    else if (o.type === "finish") { const open = S.mode === "run" || S.mode === "battle"; o.view.traverse((m) => { if (m.userData.arch) m.visible = open; }); }
    else if (o.type === "power") { o.shell.rotation.y = t * 1.6; o.shell.rotation.x = t * 0.9; o.view.position.y = Math.sin(t * 3 + o.z) * 4; o.core.scale.setScalar(1 + Math.sin(t * 8) * 0.12); }
  }
  // Boss.
  const B = S.boss;
  boss.root.visible = !!B && (B.z - S.dist < 2600);
  if (B && boss.root.visible) {
    if (B.dead) { B.fall = Math.min(1, B.fall + dt * 0.8); boss.root.rotation.set(-B.fall * 1.45, Math.PI, 0); boss.body.position.y = -B.fall * 20; }
    boss.root.position.set(B.x, 0, -B.z);
    const w = B.walk, slamUp = B.slam ? clamp(B.slam.t / B.slam.dur, 0, 1) : 0, slamDown = B.slam && B.slam.t > B.slam.dur;
    boss.legL.pivot.rotation.x = Math.sin(w) * 0.5; boss.legR.pivot.rotation.x = -Math.sin(w) * 0.5;
    boss.legL.knee.rotation.x = Math.max(0, -Math.sin(w)) * 0.7; boss.legR.knee.rotation.x = Math.max(0, Math.sin(w)) * 0.7;
    boss.body.rotation.z = Math.sin(w) * 0.04; boss.body.position.y = B.dead ? boss.body.position.y : Math.abs(Math.sin(w)) * 4;
    const armSwing = Math.sin(w) * 0.4;
    const slamPose = slamDown ? 0.3 : -2.7 * slamUp;
    boss.armL.pivot.rotation.x = B.slam ? slamPose : -armSwing; boss.armR.pivot.rotation.x = B.slam ? slamPose : B.throwAnim > 0 ? -2.6 * Math.sin(B.throwAnim / 0.5 * Math.PI) : armSwing;
    boss.armL.knee.rotation.x = boss.armR.knee.rotation.x = -0.4;
    boss.head.rotation.y = clamp(-(S.x - B.x) * 0.004, -0.5, 0.5);
    const hot = 1.7 + (B.flash > 0 ? 0.4 : 0) + Math.sin(t * 2) * 0.2;
    boss.core.material.color.set(0xff2d6f).multiplyScalar(hot);
    if (S.mode === "boss" && !B.dead && rand() < 0.3) sparks.spawn(B.x + (rand() - 0.5) * 60, 160 + rand() * 30, -B.z, 0, 40, 0, PINK, 0.6, 4, 1, 30);
    zoneMat.opacity = B.slam && !slamDown ? 0.12 + 0.16 * clamp(B.slam.t / B.slam.dur, 0, 1) : Math.max(0, zoneMat.opacity - dt * 2);
    if (B.slam) slamZone.position.set(B.slam.side * HALF / 2, 1.4, -(S.dist + 60));
    $("bossbar").querySelector("i").style.width = clamp(B.hp / B.max, 0, 1) * 100 + "%";
  }
  // Rocks with their landing markers, turret shots and airstrike missiles.
  S.rocks.forEach((r, i) => {
    const p = r.t / r.dur, m = pooled("rock", i), mk = pooled("marker", i);
    m.position.set(lerp(r.sx, r.x, p), 150 * (1 - p) + Math.sin(p * Math.PI) * 140 + 10, -lerp(r.sz, S.dist, p)); m.rotation.x += dt * 6; m.rotation.y += dt * 4;
    mk.position.set(r.x, 1.3, -S.dist); mk.scale.setScalar(20 + 20 * (1 - p));
    sparks.spawn(m.position.x, m.position.y, m.position.z, (rand() - 0.5) * 30, 20, (rand() - 0.5) * 30, ORANGE, 0.5, 8, 2, 0);
  });
  hidePools("rock", S.rocks.length);
  S.orbs.forEach((o, i) => { const m = pooled("orb", i); m.position.set(o.x, 12, -o.z); if (rand() < 0.5) sparks.spawn(o.x, 12, -o.z, 0, 0, 0, PINK, 0.25, 6, 0, 0); });
  hidePools("orb", S.orbs.length);
  S.missiles.forEach((ms, i) => {
    const m = pooled("missile", i), mk = pooled("marker", S.rocks.length + i), p = clamp(ms.t / ms.dur, 0, 1), e = ms.target;
    m.visible = ms.t > 0; m.position.set(lerp(ms.x, e.x, p), lerp(520, 10, p), -e.z + lerp(-200, 0, p)); m.rotation.x = Math.PI;
    if (ms.t > 0) sparks.spawn(m.position.x, m.position.y + 10, m.position.z, (rand() - 0.5) * 20, 40, (rand() - 0.5) * 20, new THREE.Color(0xff9ae8), 0.4, 7, 2, 0);
    mk.position.set(e.x, 1.3, -e.z); mk.scale.setScalar(30);
  });
  hidePools("missile", S.missiles.length); hidePools("marker", S.rocks.length + S.missiles.length);
  // Shield bubble and the squad's light.
  shield.visible = S.shield > 0;
  if (shield.visible) { shield.position.set(S.x, 0, sz); shield.scale.set(R + 18, R + 10, R * 0.9 + 18); shield.material.uniforms.time.value = t; shield.material.uniforms.fade.value = Math.min(1, S.shield / 2); }
  squadLight.position.set(S.x, 34, sz - 10); squadLight.intensity = 2.4 + S.muzzle * 3; squadLight.color.copy(S.frenzy > 0 ? tmpColor.set(0xffcf4d) : ACCENT);
  for (const l of flashes) l.intensity = Math.max(0, l.intensity - dt * 18);
  for (const r of rings) { if (r.t >= r.life) { r.mesh.visible = false; continue; } r.t += dt; const p = r.t / r.life; r.mesh.scale.setScalar(r.size * (0.2 + p)); r.mesh.material.opacity = 1 - p; }
  sparks.update(dt);
  recycleWorld(dt);
  placeCamera(dt, R);
  sky.material.uniforms.time.value = t; sky.position.copy(camera.position);
}
function recycleWorld(dt) {
  const base = Math.floor(S.dist / TILE) * TILE, center = -(base + ROAD_LEN / 2 - 900);
  for (const m of followers) m.position.z = center;
  for (const b of blocks) if (b.z < S.dist - 500) { b.z += SPAN; dressBlock(b); }
  for (const l of lamps) { if (l.z < S.dist - 500) l.z += LAMP_GAP * LAMPS; l.g.position.z = -l.z; }
  beaconMat.color.setRGB(0.6 + 0.5 * (0.5 + 0.5 * Math.sin(S.time * 1.5)), 0.1, 0.15);
  for (const a of arches) { if (a.z < S.dist - 400) a.z += ARCH_GAP * ARCHES; a.m.position.set(0, 0, -a.z); }
  const cz = camera.position.z;
  cars.forEach((c, i) => {
    c.z += c.v * dt;
    if (c.z > cz + 400) c.z -= 3400; else if (c.z < cz - 3000) c.z += 3400;
    dummy.position.set(c.x, c.y + Math.sin(S.time * 0.8 + i) * 4, c.z); dummy.rotation.set(0, 0, 0); dummy.updateMatrix(); carMesh.setMatrixAt(i, dummy.matrix);
  });
  carMesh.instanceMatrix.needsUpdate = true;
}
function placeCamera(dt, R) {
  const k = 1 - Math.exp(-4 * dt), boss = S.mode === "boss" || S.mode === "won";
  camX = lerp(camX, S.x * 0.55, k);
  const ready = S.phase === "ready";
  const up = (boss ? 300 : 128) + R * 0.8, back = (boss ? 420 : 205) + R * 1.4;
  const sway = ready ? Math.sin(S.time * 0.3) * 120 : 0;
  camPos.set(camX + sway, up, -S.dist + back);
  if (S.shake > 0.05) { camPos.x += (rand() - 0.5) * S.shake; camPos.y += (rand() - 0.5) * S.shake; S.shake *= Math.exp(-6 * dt); }
  camera.position.lerp(camPos, ready ? 1 : 0.35);
  camLook.set(S.x * 0.7, boss ? 95 : 18, -S.dist - (boss ? 300 : 230));
  camera.lookAt(camLook);
  camera.rotateZ(clamp(-S.vx * 0.00022, -0.06, 0.06));
  S.punch *= Math.exp(-5 * dt);
  const want = tallFov(55, camera.aspect, 0.72, 78) + S.punch + (S.frenzy > 0 ? 3 : 0);
  if (Math.abs(fov - want) > 0.01) { fov = lerp(fov, want, 1 - Math.exp(-10 * dt)); camera.fov = fov; camera.updateProjectionMatrix(); }
  moon.position.set(camPos.x - 260, 700, -S.dist + 260); moon.target.position.set(S.x, 0, -S.dist - 120);
}

// ---- HUD ---------------------------------------------------------------------------------------------------
let shownScore = -1, shownLevel = -1, shownGun = "", shownStreak = "";
function syncHud(dt) {
  if (Math.round(S.score) !== shownScore) { shownScore = Math.round(S.score); $("score").textContent = fmt(shownScore); }
  if (S.level !== shownLevel) { shownLevel = S.level; $("level").textContent = `Level ${S.level}`; }
  const G = GUNS[S.gun], gunText = G.name;
  if (gunText !== shownGun) { shownGun = gunText; $("gun").textContent = gunText; $("gun").style.color = css(G.c); }
  const st = S.streak >= 2 ? `Streak ×${mult().toFixed(1)}` : "";
  if (st !== shownStreak) { shownStreak = st; $("streak").textContent = st; $("streak").classList.toggle("on", !!st); }
  $("track").querySelector("i").style.width = clamp(S.dist / S.length, 0, 1) * 100 + "%";
  const chips = [];
  if (S.frenzy > 0) chips.push(["FRENZY", POWERS.frenzy.c, S.frenzy / POWERS.frenzy.time]);
  if (S.shield > 0) chips.push(["SHIELD", POWERS.shield.c, S.shield / POWERS.shield.time]);
  const box = $("powers");
  while (box.children.length < chips.length) { const c = document.createElement("div"); c.className = "chip"; c.append(document.createElement("span"), document.createElement("i")); box.append(c); }
  while (box.children.length > chips.length) box.lastChild.remove();
  chips.forEach(([name, c, f], i) => { const el = box.children[i]; el.style.color = css(c); el.firstChild.textContent = name; el.lastChild.style.width = f * 100 + "%"; });
  // Count badges over the squad and the nearest enemy squads.
  let k = 0;
  if (S.phase === "ready") { for (const b of badgePool) b.hidden = true; } else {
  if (S.count > 0 && S.phase !== "ready") badge(k++, S.x, 34 + radius(S.count) * 0.35, -S.dist, fmt(S.count), "#" + ACCENT.getHexString());
  for (const o of S.objs) if (o.type === "enemy" && o.n !== null && !o.dead && o.z - S.dist < 1200 && k < 10) badge(k++, o.x, 34 + radius(o.n) * 0.35, -o.z, fmt(o.n), "#ff4d7d");
  for (const o of S.objs) if (o.type === "recruits" && !o.dead && o.z - S.dist < 1000 && k < 14) badge(k++, o.x, 36 + radius(o.n) * 0.4, -o.z, "+" + o.n, "#6fffc8");
  for (let i = k; i < badgePool.length; i++) badgePool[i].hidden = true;
  }
  for (const p of pops) {
    p.life -= dt; p.y += 50 * dt;
    const s = toScreen(p.x, p.y, -p.z);
    if (!s || p.life <= 0) { p.el.hidden = true; continue; }
    p.el.style.left = s[0] + "px"; p.el.style.top = s[1] + "px"; p.el.style.opacity = clamp(p.life * 1.6, 0, 1);
    p.el.style.transform = `translate(-50%,-50%) scale(${1 + Math.max(0, p.life - 0.9) * 2})`;
  }
  for (const p of pops) if (p.life <= 0) p.el.remove();
  for (let i = pops.length - 1; i >= 0; i--) if (pops[i].life <= 0) pops.splice(i, 1);
  S.hurt = Math.max(0, S.hurt - dt * 1.8); $("hurt").style.opacity = S.hurt;
}
let bannerTimer = 0;
function showBanner(title, line, danger, time) {
  $("banner-title").textContent = title; $("banner-line").textContent = line;
  $("banner").classList.toggle("danger", danger); $("banner").hidden = false; bannerTimer = time;
}

// ---- Game flow and input ---------------------------------------------------------------------------------
const keys = { left: false, right: false };
let pointerX = null, padX = 0;
// Two players take turns: player 1 plays a run, then player 2, and the higher score wins.
const turns = { two: false, turn: 0, scores: [0, 0], waiting: false };
function setTwo(on) {
  if (turns.two === on || S.phase !== "ready") return;
  turns.two = on; sfx.ensure();
  $("card-hint").textContent = on ? "2 players, taking turns: player 1 plays a run, then player 2 · Press Space or Ⓐ to start · 1 for one player"
    : "Press Space to start · 2 players: Ⓐ on a second controller, or press 2";
}
function showCard(title, line, hint, button) {
  const home = title === "HEADCOUNT"; $("logo").toggleAttribute("hidden", !home); $("card-title").hidden = home;
  $("card-title").textContent = title; $("card-line").textContent = line; $("card-hint").textContent = hint;
  $("card-button").textContent = button; $("card").hidden = false;
  $("card-keys").hidden = S.phase === "paused" || S.phase === "over";
}
function start() {
  sfx.ensure();
  if (turns.two && turns.waiting) { turns.turn = 1; turns.waiting = false; }
  else if (turns.two) { turns.turn = 0; turns.scores = [0, 0]; }
  S.score = 0; S.level = 1; S.gun = 0; S.streak = 0; S.newBest = false; build();
  S.phase = "playing"; $("card").hidden = true; $("hud").hidden = false; canvas.focus();
  showBanner("Level 1", "Grow the squad. Reach the Warden.", false, 1.6);
}
function pause() { if (S.phase !== "playing") return; S.phase = "paused"; keys.left = keys.right = false; showCard("Paused", `Score ${fmt(S.score)}   ·   Level ${S.level}`, "Press Space or P to carry on", "Resume"); }
function resume() { if (S.phase !== "paused") return; S.phase = "playing"; $("card").hidden = true; canvas.focus(); }
function gameOver() {
  if (turns.two) {
    // Taking turns: after player 1's run it is player 2's go; after player 2's, the higher score wins.
    S.phase = "over"; S.newBest = false; sfx.over();
    const score = Math.round(S.score); turns.scores[turns.turn] = score;
    if (turns.turn === 0) { turns.waiting = true; showCard("Player 2's turn", `Player 1 scored ${fmt(score)}   ·   Level ${S.level}`, "Player 2: press Space or Ⓐ to play", "Play"); return; }
    const [a, b] = turns.scores;
    showCard(a === b ? "A tie" : a > b ? "Player 1 wins" : "Player 2 wins", `Player 1  ${fmt(a)}   ·   Player 2  ${fmt(b)}`, "Press Space or Ⓐ to play again", "Play again");
    $("card").classList.remove("new-best");
    return;
  }
  S.phase = "over"; const score = Math.round(S.score);
  if (score > best) { best = score; S.newBest = true; store.set("best", best); }
  tell({ type: "score", score });
  sfx.over();
  showCard("Squad wiped out", `${S.newBest ? "New best!   ·   " : ""}Score ${fmt(score)}   ·   Level ${S.level}   ·   Best ${fmt(best)}`, "Press Space to play again", "Play again");
  $("card").classList.toggle("new-best", S.newBest);
}
$("card-button").addEventListener("click", () => { if (S.phase === "paused") resume(); else if (S.phase === "ready" || S.phase === "over") start(); });
addEventListener("keydown", (e) => {
  const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
  if (["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", " "].includes(e.key)) e.preventDefault();
  if (key === "Escape") { tell({ type: "back" }); return; }
  if (key === "m") { sfx.ensure(); sfx.toggle(); syncSound(); return; }
  if (S.phase === "ready" && (key === "1" || key === "2")) { setTwo(key === "2"); return; }
  if (S.phase === "ready" || S.phase === "over") { if (key === " " || key === "Enter") start(); return; }
  if (key === "p" || (S.phase === "paused" && (key === " " || key === "Enter"))) { if (S.phase === "paused") resume(); else pause(); return; }
  if (key === "ArrowLeft" || key === "a") { keys.left = true; pointerX = null; }
  if (key === "ArrowRight" || key === "d") { keys.right = true; pointerX = null; }
});
addEventListener("keyup", (e) => {
  const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
  if (key === "ArrowLeft" || key === "a") keys.left = false;
  if (key === "ArrowRight" || key === "d") keys.right = false;
});
function aimAt(clientX) { const r = canvas.getBoundingClientRect(); pointerX = ((clientX - r.left) / r.width - 0.5) * 2 * HALF * 1.3; }
canvas.addEventListener("pointermove", (e) => { if (e.pointerType === "mouse" || e.buttons) aimAt(e.clientX); });
canvas.addEventListener("pointerdown", (e) => { canvas.focus(); aimAt(e.clientX); if (S.phase === "ready" || S.phase === "over") start(); });
// Controllers: the stick or D-pad steers, Ⓐ or Start starts and resumes, Start pauses, Ⓑ goes back to Games from the
// start, pause or game-over card. Taking turns, each player steers with their own controller.
const pads = createPads(2);
function pollPads() {
  const states = pads();
  if (S.phase === "ready") {
    if (states[1].pressed("a") || states[1].pressed("start")) { setTwo(true); return; }
    if (states[1].pressed("b")) { setTwo(false); return; }
  }
  const mine = turns.two && (turns.turn === 1 || turns.waiting) && states[1].connected ? 1 : 0, s = states[mine], p = s.pressed;
  padX = S.phase === "playing" ? clamp((s.held.lx || 0) + (s.held.right ? 1 : 0) - (s.held.left ? 1 : 0), -1, 1) : 0;
  if (padX) pointerX = null;
  if (S.phase === "ready" || S.phase === "over") { if (p("a") || p("start")) start(); else if (p("b")) tell({ type: "back" }); return; }
  if (S.phase === "paused") { if (p("a") || p("start")) resume(); else if (p("b")) tell({ type: "back" }); return; }
  if (S.phase === "playing" && p("start")) pause();
}
touchControls({
  phase: () => S.phase === "playing" ? "play" : S.phase === "ready" ? "ready" : "", pause, back: () => tell({ type: "back" }), two: { on: () => turns.two, set: setTwo },
  help: [["Drag", "Steer the squad. It fires by itself"], ["Gates", "Run through the better one; shooting it raises its number"], ["Crates", "Shoot them open for a bigger gun"], ["Saws, turrets", "Dodge them, or shoot them first"]],
});
addEventListener("blur", () => pause());
document.addEventListener("visibilitychange", () => { if (document.hidden) pause(); });

function resize() {
  const w = innerWidth, h = innerHeight;
  renderer.setSize(w, h, false); composer.setSize(w, h); bloom.resolution.set(w, h);
  camera.aspect = w / h; camera.updateProjectionMatrix();
  sparks.mat.uniforms.scale.value = h * renderer.getPixelRatio() / (2 * Math.tan(THREE.MathUtils.degToRad(55) / 2));
  mirror.getRenderTarget().setSize(Math.round(w * 0.5), Math.round(h * 0.5));
}
addEventListener("resize", resize);
resize();

build();
showCard("HEADCOUNT", "Lead your squad down the neon road and take down the Warden.", "Press Space to start · 2 players: Ⓐ on a second controller, or press 2", "Play");
let last = performance.now();
function frame(now) {
  requestAnimationFrame(frame);
  const real = Math.min(0.05, (now - last) / 1000); last = now;
  let dt = real;
  if (S.slow > 0) { S.slow -= real; dt *= 0.3; }
  pollPads();
  if (S.phase === "playing") { S.time += dt; step(dt); }
  else if (S.phase === "ready") S.time += dt;
  const visual = S.phase === "paused" ? 0 : dt;
  syncWorld(visual);
  syncHud(real);
  if (bannerTimer > 0 && (bannerTimer -= real) <= 0) $("banner").hidden = true;
  renderer.shadowMap.needsUpdate = true;
  composer.render();
}
requestAnimationFrame(frame);
// For automated play-testing: the state, plus steering and level set-up.
window.__headcount = { S, start, build, steer: (x) => { pointerX = x; } };
function syncSound() { $("sound").textContent = sfx.muted ? "Sound off · M" : "Sound on · M"; }
syncSound();
