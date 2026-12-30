// REBOUND — neon dodgeball. Your squad (the Swat models) against the Vanguard, three on three (four of them from
// match 3). A thrown ball that hits a player knocks them out; a caught ball puts the thrower out and brings one of
// the catcher's team back in. Win two rounds to take a match; lose a match and the run is over.
// Court units: x across (-CW..CW), z along; your team plays the near half (z > 0), the Vanguard the far half.
// The characters and motions are Mixamo files (models/*.fbx and ../still-life/models); any that are missing are
// replaced by stand-in figures so the game always runs.
import * as THREE from "three";
import { FBXLoader } from "three/addons/loaders/FBXLoader.js";
import { clone as cloneSkinned } from "three/addons/utils/SkeletonUtils.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { cleanPass } from "../shared/clean-pass.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { createPads } from "../shared/pads.js";
import { TOUCH, tallFov, touchControls } from "../shared/touch.js";

const $ = (id) => document.getElementById(id);
const rand = Math.random, clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v)), lerp = (a, b, t) => a + (b - a) * t;
const fmt = (n) => Math.round(n).toLocaleString("en-US");
const pick = (list) => list[Math.floor(rand() * list.length)];

// ---- Host ------------------------------------------------------------------------------------------------
const params = new URLSearchParams(location.search);
const hex = (params.get("accent") || "").replace("#", "");
const ACCENT = new THREE.Color(/^[0-9a-f]{6}$/i.test(hex) ? "#" + hex : "#00f2fe");
const PINK = new THREE.Color("#ff4d8d"), GOLD = new THREE.Color("#ffc14d");
document.documentElement.style.setProperty("--accent", "#" + ACCENT.getHexString());
const store = {
  get(k, d) { try { const v = localStorage.getItem("rebound." + k); return v === null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem("rebound." + k, JSON.stringify(v)); } catch { /* storage unavailable */ } },
};
let best = Math.max(parseInt(params.get("best") || "0", 10) || 0, store.get("best", 0));
function tell(msg) {
  try {
    if (window.chrome?.webview) window.chrome.webview.postMessage(msg);
    else if (window.parent !== window) window.parent.postMessage({ source: "rebound", ...msg }, location.origin);
  } catch { /* no host */ }
}

// ---- Rules -----------------------------------------------------------------------------------------------
const CW = 170, CL = 230;            // half the court's width; each team's half is CL long
const BODY = 10, HIT_R = 13, BALL_R = 5.5, CHAR_H = 52, GRAV = 640, SPEED = 165, PICK = 17, BALLS = 5;
const SIDE = [1, -1];               // team 0 (you) plays +z, team 1 (the Vanguard) plays -z
// The throw motion: wind-up starts at `start`, the arm is cocked at `cock` (held there while charging), the ball
// leaves the hand at `release`, and the follow-through has done its work by `end` (seconds into the clip).
const THR = { start: 0.3, cock: 0.69, release: 0.84, end: 1.3, wind: 1.5, fire: 2.4 };
// How good the Vanguard are in match m, and how good your teammates are.
const foeSkill = (m) => ({ catchP: Math.min(0.4, 0.1 + 0.05 * m), dodgeP: Math.min(0.6, 0.38 + 0.05 * m), err: Math.max(7, 30 - 4.5 * m), think: Math.max(0.3, 1.15 - 0.14 * m), speed: Math.min(1.1, 0.88 + 0.04 * m), power: Math.min(1, 0.3 + 0.12 * m), react: Math.max(0.1, 0.24 - 0.025 * m), lead: Math.min(0.95, 0.4 + 0.1 * m) });
const MATE = { catchP: 0.15, dodgeP: 0.4, err: 24, think: 0.75, speed: 0.95, power: 0.6, react: 0.18, lead: 0.7 };

// ---- Sound: small synthesized effects (Web Audio), M turns them off -----------------------------------------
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
  // Filtered noise; `type` lowpass or bandpass, the filter sweeping from f0 to f1.
  function noise(dur, vol, f0, f1 = f0 * 0.2, q = 1, delay = 0, type = "lowpass", attack = 0.005) {
    if (!live()) return;
    const t = ctx.currentTime + delay, s = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain();
    s.buffer = noiseBuf; f.type = type; f.Q.value = q;
    f.frequency.setValueAtTime(f0, t); f.frequency.exponentialRampToValueAtTime(Math.max(40, f1), t + dur);
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + attack); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    s.connect(f); f.connect(g); g.connect(master); s.start(t, Math.random() * 1.2); s.stop(t + dur + 0.03);
  }
  const notes = (base, steps, len, type, vol, gap) => steps.forEach((s, i) => tone(base * 2 ** (s / 12), len, type, vol, 1, i * gap));
  return {
    ensure,
    get muted() { return muted; },
    toggle() { muted = !muted; store.set("muted", muted); if (master) master.gain.value = muted ? 0 : VOL; return muted; },
    throw(power) { noise(0.22, power ? 0.3 : 0.16, 700, 3200, 2, 0, "bandpass", 0.06); if (power) tone(180, 0.35, "sawtooth", 0.07, 2.4); },
    hit() { noise(0.16, 0.42, 900, 120, 1); tone(120, 0.22, "sine", 0.35, 0.45); },
    bounce(v) { noise(0.08, Math.min(0.2, v / 3000), 600, 150, 1); tone(95, 0.1, "sine", Math.min(0.18, v / 3500), 0.7); },
    catch() { tone(160, 0.12, "sine", 0.3, 0.6); noise(0.08, 0.2, 1800, 400, 1); },
    block() { tone(240, 0.1, "square", 0.12, 0.7); noise(0.07, 0.25, 2600, 700, 2); },
    pickup() { tone(620, 0.05, "triangle", 0.08); },
    dodge() { noise(0.18, 0.12, 2000, 600, 1, 0, "bandpass", 0.04); },
    whistle(long) { const n = long ? 0.55 : 0.28; tone(2350, n, "sine", 0.12); tone(2410, n, "sine", 0.08); },
    beep(hi) { tone(hi ? 880 : 520, 0.14, "square", 0.07); },
    crowd(level = 1) { noise(1.3, 0.12 * level, 900, 600, 0.6, 0, "bandpass", 0.25); noise(1.0, 0.08 * level, 2200, 1500, 0.8, 0.05, "bandpass", 0.2); },
    ooh() { noise(0.9, 0.09, 500, 300, 2, 0, "bandpass", 0.2); },
    power() { notes(660, [0, 7, 12, 19], 0.12, "square", 0.06, 0.05); },
    win() { notes(392, [0, 4, 7, 12, 16, 19, 24], 0.24, "triangle", 0.14, 0.08); },
    lose() { notes(330, [0, -3, -7, -12], 0.3, "sawtooth", 0.07, 0.13); },
  };
})();

// ---- Renderer, scene, post-processing ---------------------------------------------------------------------
const canvas = $("gl");
const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: "high-performance" });
renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.0;
renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
const scene = new THREE.Scene();
const FOG = new THREE.Color(0x0c0818);
scene.background = FOG; scene.fog = new THREE.FogExp2(FOG, 0.00055);
const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture; scene.environmentIntensity = 0.3;
const camera = new THREE.PerspectiveCamera(45, 16 / 9, 2, 6000);
const target = new THREE.WebGLRenderTarget(16, 16, { type: THREE.HalfFloatType, samples: 4 });
const composer = new EffectComposer(renderer, target);
composer.addPass(new RenderPass(scene, camera));
composer.addPass(cleanPass()); // keeps a stray invalid pixel from flashing black blocks through the glow
const bloom = new UnrealBloomPass(new THREE.Vector2(16, 16), 0.5, 0.45, 0.9);
composer.addPass(bloom);
composer.addPass(new OutputPass());

scene.add(new THREE.HemisphereLight(0x9aa4ff, 0x1a1028, 0.8));
const sun = new THREE.DirectionalLight(0xfff4ea, 1.7);
sun.position.set(140, 520, 160); sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048); Object.assign(sun.shadow.camera, { left: -330, right: 330, top: 330, bottom: -330, near: 100, far: 1100 });
sun.shadow.bias = -0.0006; sun.shadow.normalBias = 0.6;
scene.add(sun, sun.target);
for (const [c, z] of [[ACCENT, CL * 0.6], [PINK, -CL * 0.6]]) { const l = new THREE.PointLight(c, 0.22, 0, 0); l.position.set(0, 160, z); scene.add(l); }

// ---- The arena: court, rails, stands and crowd, jumbotron, light beams --------------------------------------
const css = (c, a = 1) => `rgba(${Math.round(c.r * 255)},${Math.round(c.g * 255)},${Math.round(c.b * 255)},${a})`;
function courtTexture() {
  const S = 2, W = (CW * 2 + 80) * S, H = (CL * 2 + 80) * S, cv = document.createElement("canvas"); cv.width = W; cv.height = H;
  const g = cv.getContext("2d"), X = (x) => (x + CW + 40) * S, Z = (z) => (z + CL + 40) * S;
  g.fillStyle = "#120f1f"; g.fillRect(0, 0, W, H);
  // Wood-like boards, very dark, so the court reads as a floor.
  for (let x = 0; x < W; x += 18) { g.fillStyle = `rgba(255,255,255,${0.012 + (x * 7 % 5) * 0.004})`; g.fillRect(x, 0, 9, H); }
  const half = (z0, z1, c) => { const gr = g.createLinearGradient(0, Z(z0), 0, Z(z1)); gr.addColorStop(0, css(c, 0.03)); gr.addColorStop(1, css(c, 0.13)); g.fillStyle = gr; g.fillRect(X(-CW), Z(z0), CW * 2 * S, (z1 - z0) * S); };
  half(0, CL, ACCENT); half(0, -CL, PINK);
  g.lineWidth = 3 * S; g.strokeStyle = "rgba(235,235,255,0.75)"; g.strokeRect(X(-CW), Z(-CL), CW * 2 * S, CL * 2 * S);
  g.lineWidth = 2 * S; g.strokeStyle = "rgba(235,235,255,0.4)";
  for (const z of [CL * 0.4, -CL * 0.4]) { g.beginPath(); g.moveTo(X(-CW), Z(z)); g.lineTo(X(CW), Z(z)); g.stroke(); }
  g.beginPath(); g.arc(X(0), Z(0), 46 * S, 0, Math.PI * 2); g.stroke();
  g.font = `900 ${44 * S}px Segoe UI, sans-serif`; g.textAlign = "center"; g.textBaseline = "middle";
  g.fillStyle = css(ACCENT, 0.12); g.save(); g.translate(X(0), Z(CL * 0.72)); g.fillText("REBOUND", 0, 0); g.restore();
  g.fillStyle = css(PINK, 0.12); g.save(); g.translate(X(0), Z(-CL * 0.72)); g.rotate(Math.PI); g.fillText("REBOUND", 0, 0); g.restore();
  const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t;
}
const court = new THREE.Mesh(new THREE.PlaneGeometry(CW * 2 + 80, CL * 2 + 80), new THREE.MeshStandardMaterial({ map: courtTexture(), roughness: 0.42, metalness: 0.12 }));
court.rotation.x = -Math.PI / 2; court.receiveShadow = true; scene.add(court);
const apron = new THREE.Mesh(new THREE.PlaneGeometry(2400, 2400), new THREE.MeshStandardMaterial({ color: 0x0b0914, roughness: 0.6 }));
apron.rotation.x = -Math.PI / 2; apron.position.y = -0.3; apron.receiveShadow = true; scene.add(apron);
// Glowing centre line and low rails round each half, in the team colours.
const glow = (c, k) => new THREE.MeshBasicMaterial({ color: c.clone().multiplyScalar(k), toneMapped: false });
const centre = new THREE.Mesh(new THREE.BoxGeometry(CW * 2, 0.6, 2.4), glow(new THREE.Color(0xd8d0ff), 1.5)); centre.position.y = 0.3; scene.add(centre);
for (const t of [0, 1]) {
  const s = SIDE[t], c = t ? PINK : ACCENT, mat = glow(c, 1.4);
  const rail = (w, d, x, z) => { const m = new THREE.Mesh(new THREE.BoxGeometry(w, 2, d), mat); m.position.set(x, 4, z); scene.add(m); };
  rail(1.6, CL, -CW - 14, s * CL / 2); rail(1.6, CL, CW + 14, s * CL / 2); rail(CW * 2 + 28, 1.6, 0, s * (CL + 14));
  const posts = new THREE.InstancedMesh(new THREE.CylinderGeometry(1, 1, 8, 8), new THREE.MeshStandardMaterial({ color: 0x2a2840, metalness: 0.6, roughness: 0.4 }), 14);
  let k = 0; const m4 = new THREE.Matrix4();
  for (let i = 0; i <= 3; i++) for (const x of [-CW - 14, CW + 14]) posts.setMatrixAt(k++, m4.makeTranslation(x, 4, s * i * CL / 3));
  for (const x of [-CW / 2, 0, CW / 2]) posts.setMatrixAt(k++, m4.makeTranslation(x, 4, s * (CL + 14)));
  posts.count = k; scene.add(posts);
}
// Stands on three sides, stepped, with a crowd that bobs and cheers.
const standMat = new THREE.MeshStandardMaterial({ color: 0x161325, roughness: 0.85 });
const trimMat = (c) => glow(c, 0.9);
const crowdSeats = [];
function stand(x0, z0, dx, dz, along, rows, facing, trimColor) {
  // (dx, dz): the direction rows step back in; `along` runs the other way.
  for (let r = 0; r < rows; r++) {
    const w = Math.abs(dx) ? 30 : along, d = Math.abs(dx) ? along : 30, x = x0 + dx * r * 30, z = z0 + dz * r * 30, y = 7 + r * 15;
    const step = new THREE.Mesh(new THREE.BoxGeometry(w, y * 2, d), standMat); step.position.set(x, 0, z); step.receiveShadow = true; scene.add(step);
    if (r === 0) { const trim = new THREE.Mesh(new THREE.BoxGeometry(Math.abs(dx) ? 1.2 : along, 1.2, Math.abs(dx) ? along : 1.2), trimMat(trimColor)); trim.position.set(x - dx * 15, y + 0.6, z - dz * 15); scene.add(trim); }
    for (let a = -along / 2 + 12; a < along / 2 - 8; a += 21) {
      if (rand() < 0.12) continue;
      crowdSeats.push({ x: (Math.abs(dx) ? x : x + a) + (rand() - 0.5) * 6, z: (Math.abs(dx) ? z + a : z) + (rand() - 0.5) * 6, y, face: facing, ph: rand() * 6, team: rand() < 0.5 ? 0 : 1 });
    }
  }
}
stand(-CW - 100, 0, -1, 0, CL * 2 + 160, 6, 0, PINK);
stand(CW + 100, 0, 1, 0, CL * 2 + 160, 6, Math.PI, ACCENT);
stand(0, -CL - 110, 0, -1, CW * 2 + 140, 6, Math.PI / 2, PINK);
const personGeo = (() => {
  const body = new THREE.CapsuleGeometry(5.5, 11, 3, 8); body.translate(0, 11, 0);
  const head = new THREE.SphereGeometry(4.6, 10, 8); head.translate(0, 25, 0);
  return mergeGeometries([body, head]);
})();
const crowd = new THREE.InstancedMesh(personGeo, new THREE.MeshStandardMaterial({ roughness: 0.8 }), crowdSeats.length);
{
  const shirts = [0x3a3f5c, 0x5a3d6b, 0x2f5d6b, 0x6b3a4a, 0x4b4b4b, 0x6b5a3a];
  const c = new THREE.Color();
  crowdSeats.forEach((s, i) => {
    if (rand() < 0.35) c.copy(s.team ? PINK : ACCENT).multiplyScalar(0.55); else c.setHex(pick(shirts));
    crowd.setColorAt(i, c);
  });
  crowd.castShadow = false; crowd.receiveShadow = true; scene.add(crowd);
}
// Back walls, dark, with a neon strip.
for (const [w, d, x, z] of [[30, 1400, -CW - 310, 0], [30, 1400, CW + 310, 0], [CW * 2 + 640, 30, 0, -CL - 320]]) {
  const wall = new THREE.Mesh(new THREE.BoxGeometry(w, 600, d), new THREE.MeshStandardMaterial({ color: 0x0f0c1c, roughness: 0.9 })); wall.position.set(x, 300, z); scene.add(wall);
  const strip = new THREE.Mesh(new THREE.BoxGeometry(w + 2, 2.2, d + 2), glow(new THREE.Color(0x8a6cff), 0.8)); strip.position.set(x, 150, z); scene.add(strip);
}
// The jumbotron over the far end shows the match.
const jumboCanvas = document.createElement("canvas"); jumboCanvas.width = 768; jumboCanvas.height = 320;
const jumboTex = new THREE.CanvasTexture(jumboCanvas); jumboTex.colorSpace = THREE.SRGBColorSpace;
const jumbo = new THREE.Group();
{
  const frame = new THREE.Mesh(new THREE.BoxGeometry(250, 108, 8), new THREE.MeshStandardMaterial({ color: 0x1b1830, metalness: 0.7, roughness: 0.35 }));
  const screen = new THREE.Mesh(new THREE.PlaneGeometry(238, 96), new THREE.MeshBasicMaterial({ map: jumboTex, toneMapped: false, color: new THREE.Color(0.85, 0.85, 0.85) }));
  screen.position.z = 4.2; jumbo.add(frame, screen);
  for (const x of [-70, 70]) { const cable = new THREE.Mesh(new THREE.CylinderGeometry(0.6, 0.6, 300, 4), standMat); cable.position.set(x, 204, 0); cable.scale.y = 1.6; jumbo.add(cable); }
  jumbo.position.set(0, 108, -CL - 62); scene.add(jumbo);
}
let jumboKey = "";
function drawJumbo() {
  const key = [S.match, S.wins.join(), aliveCount(0), aliveCount(1), teams[1].length, S.demo].join("|");
  if (key === jumboKey) return; jumboKey = key;
  const g = jumboCanvas.getContext("2d"), W = jumboCanvas.width, H = jumboCanvas.height;
  const bg = g.createLinearGradient(0, 0, 0, H); bg.addColorStop(0, "#120c26"); bg.addColorStop(1, "#07050f"); g.fillStyle = bg; g.fillRect(0, 0, W, H);
  g.textAlign = "center"; g.textBaseline = "middle";
  g.fillStyle = "#a3a9c4"; g.font = "700 30px Segoe UI, sans-serif"; g.fillText(S.demo ? "REBOUND · EXHIBITION" : `MATCH ${S.match}`, W / 2, 40);
  g.font = "900 118px Segoe UI, sans-serif";
  g.fillStyle = css(ACCENT); g.fillText(String(S.wins[0]), W * 0.3, H * 0.5);
  g.fillStyle = "#ffffff"; g.fillText(":", W / 2, H * 0.48);
  g.fillStyle = css(PINK); g.fillText(String(S.wins[1]), W * 0.7, H * 0.5);
  g.font = "800 30px Segoe UI, sans-serif";
  g.fillStyle = css(ACCENT); g.fillText(S.demo ? "SWAT" : "YOU", W * 0.3, H - 62);
  g.fillStyle = css(PINK); g.fillText("VANGUARD", W * 0.7, H - 62);
  const dots = (n, total, x, c) => { for (let i = 0; i < total; i++) { const cx = x + (i - (total - 1) / 2) * 30; g.beginPath(); g.arc(cx, H - 24, 9, 0, Math.PI * 2); if (i < n) { g.fillStyle = css(c); g.fill(); } else { g.strokeStyle = css(c, 0.5); g.lineWidth = 3; g.stroke(); } } };
  dots(aliveCount(0), teams[0].length, W * 0.3, ACCENT); dots(aliveCount(1), teams[1].length, W * 0.7, PINK);
  jumboTex.needsUpdate = true;
}
// Soft light beams from the roof (static: nothing in the arena flashes).
{
  const beamGeo = new THREE.CylinderGeometry(8, 48, 420, 24, 1, true); beamGeo.translate(0, -210, 0);
  for (const [x, z, c] of [[-120, 120, ACCENT], [120, 120, ACCENT], [-120, -120, PINK], [120, -120, PINK]]) {
    const beam = new THREE.Mesh(beamGeo, new THREE.MeshBasicMaterial({ color: c, transparent: true, opacity: 0.022, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false }));
    beam.position.set(x * 1.6, 430, z * 1.4); beam.quaternion.setFromUnitVectors(new THREE.Vector3(0, -1, 0), new THREE.Vector3(x - beam.position.x, -430, z - beam.position.z).normalize()); scene.add(beam);
  }
}

// ---- Characters -------------------------------------------------------------------------------------------
const FILES = {
  player: "../still-life/models/player", enemy: "../still-life/models/enemy",
  idle: "models/idle", run: "models/run", back: "models/run-back", left: "models/run-left", right: "models/run-right",
  throw: "models/throw", pickup: "models/pickup", dodge: "models/dodge", out: "models/knocked-down", getup: "models/getting-up",
  victory: "models/victory", cheer: "models/cheer", jump: "models/joyful-jump", dance: "models/dance", defeated: "models/defeated", taunt: "models/taunt",
};
const assets = { player: null, enemy: null, clips: {} };
const clipSpeed = {}; // how fast each run moves in the motion as recorded, for matching the legs to the game's speed
const plainName = (n) => n.replace(/^mixamorig\d*[:_]?/, "");
function prepareModel(fbx) {
  fbx.traverse((o) => {
    if (o.isBone) o.name = plainName(o.name);
    if (o.isMesh) { o.castShadow = true; o.frustumCulled = false; for (const m of [].concat(o.material)) if (m) { m.transparent = false; m.alphaTest = 0; } }
  });
  const box = new THREE.Box3().setFromObject(fbx), h = box.max.y - box.min.y;
  fbx.userData.scale = CHAR_H / (h > 1 ? h : 180);
  return fbx;
}
function prepareClip(clip, name) {
  clip.name = name;
  for (const t of clip.tracks) {
    const i = t.name.lastIndexOf("."), node = plainName(t.name.slice(0, i)), prop = t.name.slice(i + 1);
    t.name = node + "." + prop;
    if (node === "Hips" && prop === "position") {
      const v = t.values, n = v.length / 3;
      clipSpeed[name] = Math.hypot(v[(n - 1) * 3] - v[0], v[(n - 1) * 3 + 2] - v[2]) / Math.max(0.1, clip.duration) * (CHAR_H / 180);
      // Keep the hips' height but not their travel: players move by the game's rules, not the clip's.
      for (let k = 3; k < v.length; k += 3) { v[k] = v[0]; v[k + 2] = v[2]; }
    }
  }
  return clip;
}
function mirrorClip(clip, name) {
  const tracks = clip.tracks.map((t) => {
    const i = t.name.lastIndexOf("."), node = t.name.slice(0, i), prop = t.name.slice(i + 1);
    const other = node.replace(/Left|Right/, (s) => (s === "Left" ? "Right" : "Left")), v = Float32Array.from(t.values);
    if (prop === "position") for (let k = 0; k < v.length; k += 3) v[k] = -v[k];
    else if (prop === "quaternion") for (let k = 0; k < v.length; k += 4) { v[k + 1] = -v[k + 1]; v[k + 2] = -v[k + 2]; }
    const copy = t.clone(); copy.name = other + "." + prop; copy.values = v; return copy;
  });
  return new THREE.AnimationClip(name, clip.duration, tracks);
}
async function loadAssets(progress) {
  const loader = new FBXLoader(), keys = Object.keys(FILES); let done = 0;
  await Promise.all(keys.map(async (k) => {
    try {
      const fbx = await loader.loadAsync(`${FILES[k]}.fbx`);
      if (k === "player" || k === "enemy") assets[k] = prepareModel(fbx);
      else if (fbx.animations.length) assets.clips[k] = prepareClip(fbx.animations[0], k);
    } catch { /* missing: the stand-in figure or the base motion covers it */ }
    progress(++done, keys.length);
  }));
  if (assets.clips.dodge) assets.clips.dodgeR = mirrorClip(assets.clips.dodge, "dodgeR");
}
function standIn(color) {
  const g = new THREE.Group(), mat = new THREE.MeshStandardMaterial({ color, roughness: 0.6 }), dark = new THREE.MeshStandardMaterial({ color: color.clone().multiplyScalar(0.55), roughness: 0.6 });
  const body = new THREE.Mesh(new THREE.CapsuleGeometry(8, 20, 4, 10), mat); body.position.y = 22;
  const head = new THREE.Mesh(new THREE.SphereGeometry(6.5, 14, 10), dark); head.position.y = 44;
  const hand = new THREE.Group(); hand.position.set(-7, 36, 8);
  g.add(body, head, hand); g.traverse((o) => { if (o.isMesh) o.castShadow = true; });
  g.userData = { hand, standIn: true };
  return g;
}
// Two-bone IK (shoulder, elbow, wrist): bends the elbow so the wrist reaches the target, keeping the plane the
// motion already bends it in, so elbows stay down and out. Used for the two-handed catch.
const ik = { a: new THREE.Vector3(), b: new THREE.Vector3(), c: new THREE.Vector3(), t: new THREE.Vector3(), ab: new THREE.Vector3(), ac: new THREE.Vector3(), at: new THREE.Vector3(), ba: new THREE.Vector3(), bc: new THREE.Vector3(), ax0: new THREE.Vector3(), ax1: new THREE.Vector3(), v: new THREE.Vector3(), qa: new THREE.Quaternion(), qb: new THREE.Quaternion(), r0: new THREE.Quaternion(), r1: new THREE.Quaternion(), r2: new THREE.Quaternion() };
const angleOf = (u, v) => Math.acos(clamp(u.dot(v) / (u.length() * v.length() || 1), -1, 1));
function twoBoneIK(A, B, C, target) {
  const { a, b, c, t, ab, ac, at, ba, bc, ax0, ax1, v, qa, qb, r0, r1, r2 } = ik;
  A.getWorldPosition(a); B.getWorldPosition(b); C.getWorldPosition(c); t.copy(target);
  const lab = a.distanceTo(b), lcb = b.distanceTo(c), lat = clamp(a.distanceTo(t), 0.01, (lab + lcb) * 0.999);
  ab.subVectors(b, a); ac.subVectors(c, a); at.subVectors(t, a); ba.subVectors(a, b); bc.subVectors(c, b);
  const ac_ab0 = angleOf(ac, ab), ba_bc0 = angleOf(ba, bc), ac_at0 = angleOf(ac, at);
  const ac_ab1 = Math.acos(clamp((lcb * lcb - lab * lab - lat * lat) / (-2 * lab * lat), -1, 1));
  const ba_bc1 = Math.acos(clamp((lat * lat - lab * lab - lcb * lcb) / (-2 * lab * lcb), -1, 1));
  ax0.crossVectors(ac, ab); if (ax0.lengthSq() < 1e-8) ax0.set(0, 1, 0); ax0.normalize();
  ax1.crossVectors(ac, at); if (ax1.lengthSq() < 1e-8) ax1.copy(ax0); ax1.normalize();
  A.getWorldQuaternion(qa).invert(); B.getWorldQuaternion(qb).invert();
  r0.setFromAxisAngle(v.copy(ax0).applyQuaternion(qa), ac_ab1 - ac_ab0);
  r2.setFromAxisAngle(v.copy(ax1).applyQuaternion(qa), ac_at0);
  r1.setFromAxisAngle(v.copy(ax0).applyQuaternion(qb), ba_bc1 - ba_bc0);
  A.quaternion.multiply(r0.multiply(r2)); B.quaternion.multiply(r1);
  A.updateMatrixWorld(true);
}
const ringGeo = new THREE.RingGeometry(11, 13.5, 48);
const youGeo = new THREE.RingGeometry(15.5, 17.5, 48);
const markerGeo = new THREE.ConeGeometry(3.6, 7, 4); markerGeo.rotateX(Math.PI);
const tv1 = new THREE.Vector3(), tv2 = new THREE.Vector3(), tv3 = new THREE.Vector3(), tv4 = new THREE.Vector3();
class Rig {
  constructor(team) {
    this.team = team; this.root = new THREE.Group();
    const base = team === 0 ? assets.player : assets.enemy;
    if (base) { this.model = cloneSkinned(base); this.model.scale.setScalar(base.userData.scale); this.mixer = new THREE.AnimationMixer(this.model); }
    else this.model = standIn(team === 0 ? ACCENT : PINK);
    const bone = (n) => this.model.getObjectByName(n) || null;
    this.b = { RA: bone("RightArm"), RF: bone("RightForeArm"), RH: bone("RightHand") || this.model.userData.hand || null, LA: bone("LeftArm"), LF: bone("LeftForeArm"), LH: bone("LeftHand"), chest: bone("Spine2") || bone("Spine1") };
    this.color = (team === 0 ? ACCENT : PINK).clone();
    this.ringMat = new THREE.MeshBasicMaterial({ color: this.color.clone(), transparent: true, opacity: 0.8, toneMapped: false, depthWrite: false });
    this.ring = new THREE.Mesh(ringGeo, this.ringMat); this.ring.rotation.x = -Math.PI / 2; this.ring.position.y = 0.6;
    this.you = new THREE.Mesh(youGeo, new THREE.MeshBasicMaterial({ color: ACCENT.clone().multiplyScalar(1.6), transparent: true, opacity: 0.9, toneMapped: false, depthWrite: false }));
    this.you.rotation.x = -Math.PI / 2; this.you.position.y = 0.7; this.you.visible = false;
    this.marker = new THREE.Mesh(markerGeo, new THREE.MeshBasicMaterial({ color: ACCENT.clone().multiplyScalar(1.6), toneMapped: false }));
    this.marker.position.y = CHAR_H + 12; this.marker.visible = false;
    this.root.add(this.model, this.ring, this.you, this.marker); scene.add(this.root);
    this.actions = {}; this.current = null; this.lock = 0; this.phase = rand() * 6;
    this.play("idle"); this.mixer?.update(rand() * 2);
  }
  action(name) { if (!this.mixer || !assets.clips[name]) return null; return (this.actions[name] ??= this.mixer.clipAction(assets.clips[name])); }
  // A looping motion; `speed` scales its playback (runs are matched to how fast the player actually moves).
  play(name, speed = 1, fade = 0.2) {
    const a = this.action(name) || this.action("idle"); if (!a) return;
    if (a !== this.current) {
      a.reset(); a.setLoop(THREE.LoopRepeat, Infinity); a.clampWhenFinished = false; a.enabled = true; a.setEffectiveWeight(1);
      if (this.current) a.crossFadeFrom(this.current, fade, false);
      a.play(); this.current = a;
    }
    a.setEffectiveTimeScale(speed);
  }
  // A one-off motion from `start` seconds in; movement doesn't replace it for `lock` seconds (its length by default).
  once(name, { start = 0, speed = 1, fade = 0.12, lock } = {}) {
    const a = this.action(name);
    if (!a) { this.lock = lock ?? 0.3; return null; }
    a.reset(); a.setLoop(THREE.LoopOnce, 1); a.clampWhenFinished = true; a.enabled = true; a.setEffectiveWeight(1); a.setEffectiveTimeScale(speed);
    if (this.current && this.current !== a) a.crossFadeFrom(this.current, fade, false);
    a.play(); a.time = start; this.current = a; this.lock = lock ?? (a.getClip().duration - start) / speed;
    return a;
  }
  // Picks a run, backwards run, side run or idle from the way the player moves relative to where they face.
  move(vx, vz, ang) {
    if (this.lock > 0) return;
    const sp = Math.hypot(vx, vz);
    if (sp < 14) { this.play("idle"); return; }
    const fwd = vx * Math.cos(ang) + vz * Math.sin(ang), side = -vx * Math.sin(ang) + vz * Math.cos(ang);
    const name = Math.abs(fwd) >= Math.abs(side) ? (fwd > 0 ? "run" : "back") : side > 0 ? "right" : "left";
    this.play(name, clamp(sp / (clipSpeed[name] || 100), 0.6, 1.7), 0.15);
  }
  place(x, z, ang) { this.root.position.set(x, 0, z); this.root.rotation.y = Math.PI / 2 - ang; }
  update(dt) {
    this.lock -= dt; this.phase += dt;
    if (this.mixer) this.mixer.update(dt);
    else this.model.position.y = Math.abs(Math.sin(this.phase * 8)) * 1.2;
  }
  // Both hands out in front of the chest, ready for (or holding) a caught ball. Runs after the motion each frame.
  catchPose(ang, amount) {
    const b = this.b; if (!b.RA || !b.LA || !b.chest || amount <= 0) return;
    this.root.updateMatrixWorld(true);
    const chest = b.chest.getWorldPosition(tv1), f = tv2.set(Math.cos(ang), 0, Math.sin(ang)), r = tv3.set(-Math.sin(ang), 0, Math.cos(ang));
    const hand = (side, H) => { const cur = H.getWorldPosition(new THREE.Vector3()); return cur.lerp(tv4.copy(chest).addScaledVector(f, 15).addScaledVector(r, side * 3.4).add(new THREE.Vector3(0, -2, 0)), amount); };
    twoBoneIK(b.RA, b.RF, b.RH, hand(1, b.RH));
    twoBoneIK(b.LA, b.LF, b.LH, hand(-1, b.LH));
  }
  // Where a held ball sits: in the right hand, or between both hands in the catch pose.
  ballSpot(out, ang, hug) {
    if (hug && this.b.chest) { this.b.chest.getWorldPosition(out); return out.add(tv2.set(Math.cos(ang) * 17, -2, Math.sin(ang) * 17)); }
    if (this.b.RH) { this.b.RH.getWorldPosition(out); return out.add(tv2.set(Math.cos(ang) * 3, 1, Math.sin(ang) * 3)); }
    return out.set(this.root.position.x, 30, this.root.position.z);
  }
  dispose() { this.mixer?.stopAllAction(); this.root.removeFromParent(); }
}

// ---- Balls, trails, puffs, rings --------------------------------------------------------------------------
const ballTex = (() => {
  const cv = document.createElement("canvas"); cv.width = 256; cv.height = 128; const g = cv.getContext("2d");
  const gr = g.createLinearGradient(0, 0, 0, 128); gr.addColorStop(0, "#fff1dc"); gr.addColorStop(1, "#ffd9a8"); g.fillStyle = gr; g.fillRect(0, 0, 256, 128);
  g.fillStyle = "rgba(120,60,20,0.08)"; for (let i = 0; i < 900; i++) g.fillRect(rand() * 256, rand() * 128, 2, 2);
  g.strokeStyle = "rgba(110,40,20,0.55)"; g.lineWidth = 4; g.beginPath(); g.moveTo(0, 64); g.lineTo(256, 64); g.stroke();
  g.beginPath(); for (let x = 0; x <= 256; x += 4) g.lineTo(x, 64 + Math.sin(x / 256 * Math.PI * 4) * 40); g.stroke();
  const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; return t;
})();
const ballGeo = new THREE.SphereGeometry(BALL_R, 24, 16);
let balls = [], shotN = 0;
function makeBall() {
  const mesh = new THREE.Mesh(ballGeo, new THREE.MeshStandardMaterial({ map: ballTex, roughness: 0.5, metalness: 0.05, emissive: new THREE.Color(0xffffff), emissiveIntensity: 0.15 }));
  mesh.castShadow = true; scene.add(mesh);
  return { mesh, x: 0, y: BALL_R, z: 0, vx: 0, vy: 0, vz: 0, state: "loose", owner: null, team: -1, thrower: null, power: false, claim: null, shot: 0, trail: [], spin: 0, near: new Set() };
}
const TRAIL = 12;
const trailMesh = new THREE.InstancedMesh(new THREE.SphereGeometry(BALL_R * 0.8, 10, 8), new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.4, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }), BALLS * TRAIL);
trailMesh.frustumCulled = false; scene.add(trailMesh);
for (let i = 0; i < trailMesh.count; i++) { trailMesh.setColorAt(i, new THREE.Color(0)); trailMesh.setMatrixAt(i, new THREE.Matrix4().makeScale(0, 0, 0)); }
const PUFFS = 160;
const puffMesh = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 8, 6), new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.7, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }), PUFFS);
puffMesh.frustumCulled = false; scene.add(puffMesh);
for (let i = 0; i < PUFFS; i++) { puffMesh.setColorAt(i, new THREE.Color(0)); puffMesh.setMatrixAt(i, new THREE.Matrix4().makeScale(0, 0, 0)); }
const puffs = [];
function burst(x, y, z, color, n = 18, sp = 120) {
  for (let i = 0; i < n && puffs.length < PUFFS; i++) {
    const a = rand() * Math.PI * 2, u = rand() * 2 - 1, s = sp * (0.4 + rand() * 0.8), q = Math.sqrt(1 - u * u);
    puffs.push({ x, y, z, vx: Math.cos(a) * q * s, vy: Math.abs(u) * s * 0.8 + 30, vz: Math.sin(a) * q * s, life: 0.5 + rand() * 0.4, max: 0.9, r: 1 + rand() * 1.6, c: color.clone() });
  }
}
const wavePool = [];
for (let i = 0; i < 6; i++) {
  const m = new THREE.Mesh(new THREE.RingGeometry(0.8, 1, 48), new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, toneMapped: false, depthWrite: false }));
  m.rotation.x = -Math.PI / 2; m.visible = false; scene.add(m); wavePool.push({ m, t: 0 });
}
function wave(x, z, color) {
  const w = wavePool.find((p) => p.t <= 0) || wavePool[0];
  w.t = 0.6; w.m.position.set(x, 0.8, z); w.m.material.color.copy(color).multiplyScalar(1.4); w.m.visible = true;
}
// The aim reticle, the lock ring under a target, the throw preview and the warning line from a Vanguard winding up.
const reticle = new THREE.Mesh(new THREE.RingGeometry(6, 7.5, 40), new THREE.MeshBasicMaterial({ color: ACCENT.clone().multiplyScalar(1.3), transparent: true, opacity: 0.55, toneMapped: false, depthWrite: false }));
reticle.rotation.x = -Math.PI / 2; reticle.position.y = 0.8; reticle.visible = false; scene.add(reticle);
const lockRing = new THREE.Mesh(new THREE.RingGeometry(16, 18.5, 48), new THREE.MeshBasicMaterial({ color: GOLD.clone().multiplyScalar(1.4), transparent: true, opacity: 0.8, toneMapped: false, depthWrite: false }));
lockRing.rotation.x = -Math.PI / 2; lockRing.position.y = 0.9; lockRing.visible = false; scene.add(lockRing);
const ARC_N = 26;
const arcLine = new THREE.Line(new THREE.BufferGeometry().setFromPoints(Array.from({ length: ARC_N }, () => new THREE.Vector3())), new THREE.LineDashedMaterial({ color: GOLD.clone().multiplyScalar(1.3), dashSize: 5, gapSize: 4, transparent: true, opacity: 0.7, toneMapped: false }));
arcLine.frustumCulled = false; arcLine.visible = false; scene.add(arcLine);
const warnLines = [];
for (let i = 0; i < 4; i++) {
  const l = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]), new THREE.LineDashedMaterial({ color: GOLD.clone().multiplyScalar(1.2), dashSize: 6, gapSize: 5, transparent: true, opacity: 0, toneMapped: false }));
  l.frustumCulled = false; l.visible = false; scene.add(l); warnLines.push(l);
}

// ---- Game state ---------------------------------------------------------------------------------------------
const S = {
  phase: "loading", demo: true, match: 1, round: 1, wins: [0, 0], score: 0, power: 0, time: 0, cd: 0, endT: 0, slow: 0, shake: 0, cheer: 0, hurt: 0,
  you: null, switchT: 0, newBest: false, aim: { x: 0, z: -CL / 2 }, mouse: false, lock: null, held: {}, charging: false, resume: null, winner: -1,
  // Two players, together: player 2 plays one of your teammates (you2), aiming at the nearest opponent (lock2).
  two: false, you2: null, switchT2: 0, aim2: { x: 0, z: -CL / 2 }, lock2: null, held2: {}, charging2: false, pad: [{}, {}],
};
let teams = [[], []], players = [];
const inPlay = (p) => p && (p.state === "play" || p.state === "enter");
const aliveCount = (t) => teams[t].filter(inPlay).length;
const benchSpot = (p) => { const s = SIDE[p.team]; return { x: s * (CW + 40), z: s * (36 + p.i * 34) }; };
function makePlayer(team, i, skill) {
  return { team, i, x: 0, z: 0, vx: 0, vz: 0, ang: 0, rig: new Rig(team), state: "play", ball: null, catchT: 0, catchCd: 0, hug: 0, dodgeT: 0, dodgeCd: 0, dvx: 0, dvz: 0,
    winding: false, charge: 0, chargeGoal: 0, throwA: null, release: null, downT: 0, revive: false, skill, ai: { t: 0, gx: 0, gz: 0, aim: null, target: null, seen: new Set() }, catchAt: 0, dodgeAt: 0, dodgeDir: null };
}
function buildTeams() {
  for (const p of players) p.rig.dispose();
  const foes = S.demo ? 3 : S.match >= 3 ? 4 : 3, k = foeSkill(S.demo ? 2 : S.match);
  teams = [[0, 1, 2].map((i) => makePlayer(0, i, S.demo ? foeSkill(2) : MATE)), Array.from({ length: foes }, (_, i) => makePlayer(1, i, k))];
  players = [...teams[0], ...teams[1]];
  if (!balls.length) for (let i = 0; i < BALLS; i++) balls.push(makeBall());
}
function resetRound() {
  for (const t of [0, 1]) {
    const n = teams[t].length;
    teams[t].forEach((p, i) => {
      Object.assign(p, { x: (i - (n - 1) / 2) * 78, z: SIDE[t] * (CL - 34), vx: 0, vz: 0, ang: t === 0 ? -Math.PI / 2 : Math.PI / 2, state: "play", ball: null, catchT: 0, catchCd: 0, hug: 0, dodgeT: 0, dodgeCd: 0,
        winding: false, charge: 0, throwA: null, release: null, downT: 0, revive: false, catchAt: 0, dodgeAt: 0, dodgeDir: null, getup: false, lastDodge: -9 });
      p.ai = { t: rand() * 0.4, gx: p.x, gz: p.z, aim: null, target: null, seen: new Set() };
      p.rig.lock = 0; p.rig.play("idle"); p.rig.root.visible = true;
    });
  }
  balls.forEach((b, i) => Object.assign(b, { x: (i - (BALLS - 1) / 2) * 62, y: BALL_R, z: 0, vx: 0, vy: 0, vz: 0, state: "loose", owner: null, team: -1, thrower: null, power: false, claim: null, trail: [] }));
  S.you = S.demo ? null : teams[0][0]; S.switchT = 0; S.lock = null; S.charging = false; S.winner = -1;
  S.you2 = S.two && !S.demo ? teams[0][1] : null; S.switchT2 = 0; S.lock2 = null; S.charging2 = false;
  puffs.length = 0;
}

// ---- Throwing, catching, dodging, going out -----------------------------------------------------------------
function startWind(p) {
  if (!p.ball || p.winding || p.release || p.state !== "play") return;
  p.winding = true; p.charge = 0; p.catchT = 0;
  p.throwA = p.rig.once("throw", { start: THR.start, speed: THR.wind, lock: 99 });
}
// Lets the ball go: at a target (lead and aim error come from the thrower's skill) or a point on the floor.
function release(p, aim) {
  if (!p.winding) return;
  p.winding = false; p.release = aim;
  if (p.throwA) { p.throwA.setEffectiveTimeScale(THR.fire); p.rig.lock = Math.max(0.15, (THR.end - p.throwA.time) / THR.fire); }
}
function launch(p) {
  const r = p.release, b = p.ball; p.release = null; p.throwA = null;
  if (!b || p.state !== "play") return;
  p.ball = null;
  const from = p.rig.ballSpot(new THREE.Vector3(), p.ang, false);
  let tx = r.x, tz = r.z, ty = 28;
  if (r.target && inPlay(r.target)) {
    const d = Math.hypot(r.target.x - from.x, r.target.z - from.z), t = d / r.speed;
    tx = r.target.x + r.target.vx * t * r.lead; tz = r.target.z + r.target.vz * t * r.lead; ty = 22 + rand() * 14;
  }
  tx += (rand() - 0.5) * 2 * r.err; tz += (rand() - 0.5) * r.err;
  const dx = tx - from.x, dz = tz - from.z, d = Math.max(20, Math.hypot(dx, dz)), t = d / r.speed;
  Object.assign(b, { state: "live", team: p.team, thrower: p, power: r.power, shot: ++shotN, x: from.x, y: Math.max(18, from.y), z: from.z, vx: dx / t, vz: dz / t, owner: null, claim: null, trail: [] });
  b.vy = (ty - b.y) / t + 0.5 * GRAV * t;
  b.near.clear();
  sfx.throw(r.power);
  if (r.power) { S.power = 0; burst(b.x, b.y, b.z, GOLD, 14, 90); }
}
const isHuman = (p) => !!p && (p === S.you || p === S.you2);
function humanRelease(p = S.you) {
  if (!p?.winding) return;
  const two = p === S.you2, aim = two ? S.aim2 : S.aim, lock = two ? S.lock2 : S.lock;
  const power = S.power >= 1 && p.charge >= 0.95;
  const target = lock && inPlay(lock) ? lock : null;
  release(p, { x: aim.x, z: aim.z, target, lead: 0.6, err: power ? 4 : 14 * (1 - p.charge * 0.5), speed: power ? 1000 : lerp(480, 800, p.charge), power });
}
/** Player i (0 or 1) presses or lets go of throw: holding a ball it winds up, and letting go throws; otherwise it catches. */
function throwButton(i, down) {
  const me = i ? S.you2 : S.you; if (!me || S.phase !== "playing") return;
  const key = i ? "charging2" : "charging";
  if (down) { if (me.ball) { startWind(me); S[key] = true; } else tryCatch(me); }
  else if (S[key]) { S[key] = false; humanRelease(me); }
}
function tryCatch(p) {
  // With empty hands this is a catch; holding a ball, it is a block (the ball held out in front deflects a throw).
  if (p.catchCd > 0 || p.state !== "play" || p.winding || p.release) return;
  p.catchT = 0.38; p.catchCd = 0.78; p.hug = 0;
}
function dodge(p, dx, dz) {
  if (p.dodgeCd > 0 || p.state !== "play" || p.release) return;
  if (p.winding) { p.winding = false; p.throwA = null; p.charge = 0; if (p === S.you) S.charging = false; if (p === S.you2) S.charging2 = false; } // a dodge abandons a wind-up
  const l = Math.hypot(dx, dz); if (l < 0.01) return; dx /= l; dz /= l;
  p.dodgeT = 0.26; p.dodgeCd = 0.75; p.dvx = dx * 400; p.dvz = dz * 400; p.catchT = 0; p.lastDodge = S.time;
  const side = -dx * Math.sin(p.ang) + dz * Math.cos(p.ang);
  p.rig.once(side > 0 ? "dodgeR" : "dodge", { start: 0.05, speed: 1.6, lock: 0.45 });
  if (isHuman(p)) sfx.dodge();
}
function dropBall(p) {
  const b = p.ball; if (!b) return;
  p.ball = null; Object.assign(b, { state: "loose", owner: null, vx: (rand() - 0.5) * 80, vz: (rand() - 0.5) * 80, vy: 90, y: Math.max(b.y, 20) });
}
function knockOut(p, by) {
  if (!inPlay(p)) return;
  dropBall(p); p.state = "down"; p.downT = 0; p.winding = false; p.release = null; p.throwA = null; p.catchT = 0; p.dodgeT = 0; p.vx = p.vz = 0;
  p.rig.once("out", { speed: 1.25, lock: 99 });
  if (S.demo) return;
  if (p === S.you) { S.hurt = 0.8; S.switchT = 1.1; }
  if (p === S.you2) { S.hurt = 0.8; S.switchT2 = 1.1; }
  if (p.team === 1 && isHuman(by)) { addScore(100, "HIT!", p, ACCENT); S.power = Math.min(1, S.power + 0.34); }
  else if (p.team === 1) addScore(50, "HIT", p, ACCENT);
  if (p.team === 1 && by?.team === 1) { /* never: a ball only knocks out the other team */ }
  // The thrower taunts if they got you.
  if (isHuman(p) && by && inPlay(by) && !by.ball) by.rig.once("taunt", { start: 0.2, speed: 1.3, lock: 1.1 });
}
function revive(team) {
  const wait = teams[team].filter((q) => q.state === "bench" || q.state === "leave").sort((a, b) => a.downT - b.downT)[0];
  if (wait) { wait.state = "enter"; wait.rig.ringMat.opacity = 0.8; return wait; }
  const down = teams[team].find((q) => q.state === "down" && !q.revive);
  if (down) down.revive = true;
  return down || null;
}
function caught(b, p) {
  const thrower = b.thrower;
  p.ball = b; b.state = "held"; b.owner = p; b.vx = b.vy = b.vz = 0; p.catchT = 0; p.catchCd = 0; p.hug = 0.35;
  sfx.catch(); S.cheer = 1; sfx.crowd(1.2);
  burst(b.x, b.y, b.z, p.team === 0 ? ACCENT : PINK, 16, 80); wave(p.x, p.z, p.team === 0 ? ACCENT : PINK);
  if (thrower && inPlay(thrower)) knockOut(thrower, p);
  const back = revive(p.team);
  if (S.demo) return;
  if (isHuman(p)) { S.slow = 0.45; S.power = Math.min(1, S.power + 0.5); addScore(200, "CATCH!", p, GOLD); }
  else if (p.team === 0) addScore(80, "TEAM CATCH", p, ACCENT);
  if (back && p.team === 0) pop("BACK IN!", back, ACCENT, 1.4);
  if (thrower === S.you) { S.hurt = 0.6; S.switchT = 1.1; }
  if (thrower === S.you2) { S.hurt = 0.6; S.switchT2 = 1.1; }
}
function blocked(b, p) {
  sfx.block(); burst(b.x, b.y, b.z, new THREE.Color(0xffffff), 10, 70); p.hug = 0.25; p.catchT = 0;
  Object.assign(b, { state: "loose", vx: -b.vx * 0.3 + (rand() - 0.5) * 80, vz: -b.vz * 0.3, vy: 170, power: false, team: -1 });
  if (!S.demo && isHuman(p)) addScore(40, "BLOCK!", p, ACCENT);
}
function hitPlayer(b, p) {
  const ang = Math.atan2(-b.vz, -b.vx), facing = Math.cos(ang - p.ang);
  if (p.catchT > 0 && !b.power && facing > -0.15) { if (p.ball) blocked(b, p); else caught(b, p); return; }
  sfx.hit(); S.shake = Math.max(S.shake, p === S.you ? 0.7 : 0.35); S.cheer = Math.max(S.cheer, 0.8); sfx.ooh();
  burst(b.x, b.y, b.z, b.power ? GOLD : b.team === 0 ? ACCENT : PINK, b.power ? 28 : 18, b.power ? 160 : 110); wave(p.x, p.z, b.team === 0 ? ACCENT : PINK);
  knockOut(p, b.thrower);
  // The ball glances off and is dead.
  Object.assign(b, { state: "loose", vx: -b.vx * 0.18 + (rand() - 0.5) * 60, vz: -b.vz * 0.18 + (rand() - 0.5) * 60, vy: 150, power: false, team: -1 });
}

// ---- Rounds and matches --------------------------------------------------------------------------------------
function startRound() {
  resetRound();
  S.phase = "countdown"; S.cd = 2.6; S.lastBeep = 4;
  if (!S.demo) showBanner(`Round ${S.round}`, S.round === 1 ? `Match ${S.match}: first to two rounds` : `${S.wins[0]} – ${S.wins[1]}`, "", 1.6);
}
function startMatch(m) {
  S.match = m; S.round = 1; S.wins = [0, 0];
  buildTeams(); startRound();
}
function roundOver(winner) {
  S.phase = "roundEnd"; S.winner = winner; S.endT = 3.4; S.wins[winner]++;
  sfx.whistle(true); S.cheer = 1.4; sfx.crowd(1.6);
  for (const p of players) {
    p.winding = false; p.release = null; p.catchT = 0;
    if (p.ball) dropBall(p);
    if (!inPlay(p)) continue;
    p.vx = p.vz = 0;
    if (p.team === winner) p.rig.once(pick(["victory", "cheer", "jump", "dance"]), { start: 0, speed: 1, lock: 99 });
    else p.rig.once("defeated", { start: 0.3, speed: 1, lock: 99 });
  }
  if (S.demo) return;
  if (winner === 0) { addScore(300, "ROUND!", S.you || teams[0][0], ACCENT); sfx.win(); }
  else sfx.lose();
  const done = S.wins[winner] >= 2;
  if (done && winner === 0) { addScore(1000 * S.match, "MATCH!", S.you || teams[0][0], GOLD); showBanner(`Match ${S.match} won`, `The Vanguard regroup${S.match + 1 >= 3 ? " with four players" : ""}…`, "gold", 3); }
  else if (done) showBanner("Match lost", "The Vanguard take it", "danger", 3);
  else showBanner(winner === 0 ? "Round won" : "Round lost", `${S.wins[0]} – ${S.wins[1]}`, winner === 0 ? "" : "danger", 2.6);
}
function afterRound() {
  if (S.demo) { if (Math.max(...S.wins) >= 2) S.wins = [0, 0]; S.round++; startRound(); return; }
  if (S.wins[0] >= 2) { startMatch(S.match + 1); return; }
  if (S.wins[1] >= 2) { gameOver(); return; }
  S.round++; startRound();
}

// ---- AI -------------------------------------------------------------------------------------------------------
function pickTarget(p) {
  const foes = teams[1 - p.team].filter(inPlay); if (!foes.length) return null;
  // Prefer players without a ball (they can't block) and, for the Vanguard, you.
  let bestF = null, bestW = -1;
  for (const f of foes) { const w = rand() * (f.ball ? 0.7 : 1) * (f === S.you ? 1.5 : 1) / (1 + Math.abs(f.x - p.x) / 300); if (w > bestW) { bestW = w; bestF = f; } }
  return bestF;
}
function think(p, dt) {
  const s = SIDE[p.team], K = p.skill, ai = p.ai;
  // Incoming balls: decide once per throw whether to catch, dodge or take it.
  for (const b of balls) {
    if (b.state !== "live" || b.team === p.team || ai.seen.has(b.shot)) continue;
    const rx = p.x - b.x, rz = p.z - b.z, v2 = b.vx * b.vx + b.vz * b.vz; if (v2 < 1) continue;
    const tca = (rx * b.vx + rz * b.vz) / v2; if (tca < 0 || tca > 1.2) continue;
    const cx = rx - b.vx * tca, cz = rz - b.vz * tca; if (Math.hypot(cx, cz) > BODY + BALL_R + 12) continue;
    ai.seen.add(b.shot); if (ai.seen.size > 40) ai.seen.clear();
    if (tca < K.react * 0.6) continue; // too late to do anything
    const roll = rand();
    if (!b.power && roll < K.catchP + (p.ball ? 0.2 : 0)) { p.catchAt = S.time + Math.max(K.react * 0.8, tca - 0.24); }
    else if (roll < K.catchP + K.dodgeP) {
      let dx = -b.vz, dz = b.vx; const l = Math.hypot(dx, dz) || 1; dx /= l; dz /= l;
      if (dx * cx + dz * cz < 0) { dx = -dx; dz = -dz; }
      if (Math.abs(p.x + dx * 100) > CW - BODY) { dx = -dx; dz = -dz; }
      p.dodgeAt = S.time + K.react * 0.8; p.dodgeDir = [dx, dz];
    }
  }
  if (p.catchAt && S.time >= p.catchAt) { p.catchAt = 0; tryCatch(p); }
  if (p.dodgeAt && S.time >= p.dodgeAt) { p.dodgeAt = 0; dodge(p, ...p.dodgeDir); }
  ai.t -= dt;
  if (p.ball) {
    if (!inPlay(ai.target)) { ai.target = pickTarget(p); ai.aim = lerp(K.think * 0.6, K.think * 1.5, rand()); }
    const t = ai.target;
    if (ai.t <= 0) { ai.t = 0.5 + rand() * 0.6; ai.gx = clamp((t ? t.x * 0.4 : 0) + (rand() - 0.5) * 160, -CW + 20, CW - 20); ai.gz = s * lerp(75, 150, rand()); }
    if (!p.winding && !p.release) { ai.aim -= dt; if (ai.aim <= 0 && t) { startWind(p); p.chargeGoal = clamp(K.power * (0.6 + rand() * 0.6), 0.2, 1); } }
    if (p.winding && !inPlay(ai.target)) ai.target = pickTarget(p);
    if (p.winding) { p.charge += dt * 1.15; if (p.charge >= p.chargeGoal && ai.target) release(p, { x: ai.target.x, z: ai.target.z, target: ai.target, lead: K.lead, err: K.err, speed: lerp(440, 640 + 25 * Math.min(S.match, 8), p.chargeGoal), power: false }); }
    return;
  }
  // No ball: go for the nearest free one on our side, else keep moving at the back.
  let bestB = null, bestD = 1e9;
  for (const b of balls) {
    if (b.state !== "loose" || (b.claim && b.claim !== p && inPlay(b.claim) && !b.claim.ball)) continue;
    if (b.z * s < -3 || Math.abs(b.x) > CW - 4 || Math.abs(b.z) > CL - 4) continue;
    const d = Math.hypot(b.x - p.x, b.z - p.z); if (d < bestD) { bestD = d; bestB = b; }
  }
  if (bestB) { bestB.claim = p; ai.gx = bestB.x; ai.gz = bestB.z; return; }
  if (ai.t <= 0) {
    ai.t = 0.9 + rand() * 1.2;
    const threat = teams[1 - p.team].find((q) => inPlay(q) && q.ball);
    let gx = (rand() - 0.5) * (CW * 2 - 60); if (threat && Math.abs(gx - threat.x) < 60) gx += Math.sign(gx - threat.x || 1) * 80;
    ai.gx = clamp(gx, -CW + 20, CW - 20); ai.gz = s * lerp(110, CL - 30, rand());
  }
}

// ---- Step -----------------------------------------------------------------------------------------------------
// Where player i is steering: keys (player 2 on the keyboard has the arrows) plus their controller's stick or D-pad.
const thumb = { x: 0, y: 0 }; // the on-screen stick
const keyDir = (i = 0) => {
  const k = i ? S.held2 : S.held, pad = S.pad[i] || {};
  let x = (k.d || k.ArrowRight ? 1 : 0) - (k.a || k.ArrowLeft ? 1 : 0), z = (k.s || k.ArrowDown ? 1 : 0) - (k.w || k.ArrowUp ? 1 : 0);
  x += (pad.right ? 1 : 0) - (pad.left ? 1 : 0) + (Math.abs(pad.lx || 0) > 0.25 ? pad.lx : 0);
  z += (pad.down ? 1 : 0) - (pad.up ? 1 : 0) + (Math.abs(pad.ly || 0) > 0.25 ? pad.ly : 0);
  if (!i) { x += thumb.x; z += thumb.y; }
  return [clamp(x, -1, 1), clamp(z, -1, 1)];
};
function stepPlayer(p, dt) {
  const s = SIDE[p.team];
  p.catchT -= dt; p.catchCd -= dt; p.dodgeCd -= dt; p.hug -= dt;
  if (p.state === "down") {
    p.downT += dt;
    if (p.downT > 1.5 && !p.getup) { p.getup = true; p.rig.once("getup", { start: 0.15, speed: 1.6, lock: 1.5 }); }
    if (p.downT > 3.1) { p.getup = false; p.state = p.revive ? "enter" : "leave"; p.revive = false; }
    p.vx = p.vz = 0; return;
  }
  let gx = null, gz = null, sp = SPEED;
  if (p.state === "leave" || p.state === "bench") { const b = benchSpot(p); gx = b.x; gz = b.z; sp = SPEED * 0.6; }
  else if (p.state === "enter") { gx = s * 0 + (p.x > 0 ? 1 : -1) * (CW - 30); gz = s * CL * 0.55; sp = SPEED; }
  const human = isHuman(p) && S.phase === "playing";
  if (S.phase === "playing" && p.state === "play") {
    if (human) {
      const two = p === S.you2, [mx, mz] = keyDir(two ? 1 : 0); let vx = mx, vz = mz;
      if (S.touchMove && !two) { vx = S.touchMove.x - p.x; vz = S.touchMove.z - p.z; if (Math.hypot(vx, vz) < 8) vx = vz = 0; }
      const l = Math.max(1, Math.hypot(vx, vz)), speed = SPEED * (p.winding ? 0.55 : 1) * (vx || vz ? 1 : 0);
      p.vx = vx / l * speed; p.vz = vz / l * speed;
      // Face where you aim (player 2 always aims at the nearest opponent).
      const aim = two ? S.aim2 : S.aim;
      p.ang = Math.atan2(aim.z - p.z, aim.x - p.x);
      if (p.winding) p.charge = Math.min(1, p.charge + dt * 1.15);
    } else {
      think(p, dt);
      const ai = p.ai, dx = ai.gx - p.x, dz = ai.gz - p.z, d = Math.hypot(dx, dz), v = d > 6 ? SPEED * p.skill.speed * (p.winding ? 0.5 : 1) * Math.min(1, d / 30) : 0;
      p.vx = lerp(p.vx, d > 0 ? dx / d * v : 0, Math.min(1, dt * 8)); p.vz = lerp(p.vz, d > 0 ? dz / d * v : 0, Math.min(1, dt * 8));
      const t = p.ball ? ai.target : teams[1 - p.team].find((q) => inPlay(q) && q.ball) || null;
      const want = t ? Math.atan2(t.z - p.z, t.x - p.x) : s > 0 ? -Math.PI / 2 : Math.PI / 2;
      let da = want - p.ang; da = Math.atan2(Math.sin(da), Math.cos(da)); p.ang += da * Math.min(1, dt * 7);
    }
  } else if (gx !== null) {
    const dx = gx - p.x, dz = gz - p.z, d = Math.hypot(dx, dz);
    if (d < 6) {
      p.vx = p.vz = 0;
      if (p.state === "leave") { p.state = "bench"; p.rig.ringMat.opacity = 0.2; p.ang = Math.atan2(-p.z * 0, -p.x); p.rig.play("defeated", 1); }
      else if (p.state === "enter") { p.state = "play"; p.ai.t = 0; }
    } else { p.vx = dx / d * sp; p.vz = dz / d * sp; p.ang = Math.atan2(dz, dx); }
  } else { p.vx *= 0.8; p.vz *= 0.8; }
  // Dodge burst.
  if (p.dodgeT > 0) { p.dodgeT -= dt; p.vx = p.dvx; p.vz = p.dvz; }
  p.x += p.vx * dt; p.z += p.vz * dt;
  if (p.state === "play") {
    p.x = clamp(p.x, -CW + BODY, CW - BODY);
    p.z = s > 0 ? clamp(p.z, 7, CL - BODY) : clamp(p.z, -CL + BODY, -7);
    // Teammates keep a little apart.
    for (const q of teams[p.team]) if (q !== p && q.state === "play") { const dx = p.x - q.x, dz = p.z - q.z, d = Math.hypot(dx, dz); if (d < 26 && d > 0.01) { p.x += dx / d * (26 - d) * 0.5; p.z += dz / d * (26 - d) * 0.5; } }
    // Pick up a loose ball within reach.
    if (!p.ball && p.catchT <= 0 && p.dodgeT <= 0 && !p.release && S.phase === "playing") {
      for (const b of balls) if (b.state === "loose" && b.y < 14 && Math.hypot(b.x - p.x, b.z - p.z) < PICK) {
        p.ball = b; b.state = "held"; b.owner = p; b.claim = null; p.ai.target = null; p.ai.aim = null;
        p.rig.once("pickup", { start: 0.12, speed: 1.9, lock: 0.32 });
        if (p === S.you) sfx.pickup();
        break;
      }
    }
  }
  // The throw: hold the cocked arm while winding up, let go at the release frame.
  if (p.winding && p.throwA && p.throwA.time >= THR.cock) p.throwA.setEffectiveTimeScale(0);
  if (p.release && (!p.throwA || p.throwA.time >= THR.release)) launch(p);
  if (p.state === "play" || p.state === "enter" || p.state === "leave") p.rig.move(p.vx, p.vz, p.ang);
}
function stepBalls(dt) {
  const N = 3, h = dt / N;
  for (const b of balls) {
    if (b.state === "held") continue;
    for (let k = 0; k < N; k++) {
      if (b.state === "live") {
        b.vy -= GRAV * h; b.x += b.vx * h; b.y += b.vy * h; b.z += b.vz * h;
        for (const p of players) {
          if (p.team === b.team || !inPlay(p)) continue;
          const d = Math.hypot(b.x - p.x, b.z - p.z);
          if (d < HIT_R && b.y > 0 && b.y < CHAR_H + 3) { hitPlayer(b, p); break; }
          // A close call while dodging is worth a little.
          if (p === S.you && S.time - (p.lastDodge ?? -9) < 0.45 && d < BODY + BALL_R + 18 && !b.near.has(p) && b.y < CHAR_H + 10) { b.near.add(p); if (!S.demo) addScore(25, "DODGE!", p, ACCENT); }
        }
        if (b.state !== "live") break;
        if (b.y <= BALL_R) { b.y = BALL_R; b.vy = -b.vy * 0.45; b.vx *= 0.6; b.vz *= 0.6; b.state = "loose"; b.power = false; b.team = -1; sfx.bounce(Math.abs(b.vy) * 4); }
        if (Math.abs(b.x) > CW + 300 - BALL_R || b.z < -CL - 300 || b.z > CL + 420) { b.vx *= -0.4; b.vz *= -0.4; b.state = "loose"; b.power = false; b.team = -1; }
      } else {
        // Loose: bounce, roll and come to rest; one that ends up off the court rolls back on.
        b.vy -= GRAV * h; b.y += b.vy * h;
        if (b.y <= BALL_R) { b.y = BALL_R; if (Math.abs(b.vy) > 60) sfx.bounce(Math.abs(b.vy)); b.vy = Math.abs(b.vy) > 40 ? -b.vy * 0.5 : 0; }
        const out = Math.abs(b.x) > CW - 2 || Math.abs(b.z) > CL - 2;
        if (out && Math.hypot(b.vx, b.vz) < 70 && b.y <= BALL_R + 0.5) {
          const tx = clamp(b.x, -CW + 20, CW - 20), tz = clamp(b.z, -CL + 20, CL - 20), dx = tx - b.x, dz = tz - b.z, d = Math.hypot(dx, dz) || 1;
          b.vx = dx / d * 70; b.vz = dz / d * 70;
        } else { const f = Math.exp(-(b.y > BALL_R + 1 ? 0.3 : 1.7) * h); b.vx *= f; b.vz *= f; }
        b.x += b.vx * h; b.z += b.vz * h;
        if (Math.abs(b.x) > CW + 300) { b.x = Math.sign(b.x) * (CW + 300); b.vx *= -0.5; }
        if (b.z < -CL - 300) { b.z = -CL - 300; b.vz *= -0.5; } else if (b.z > CL + 300) { b.z = CL + 300; b.vz *= -0.5; }
      }
    }
  }
}
function step(dt) {
  S.time += dt;
  if (S.phase === "countdown") {
    S.cd -= dt;
    const n = Math.ceil(S.cd);
    if (n < S.lastBeep && n >= 1 && n <= 3) { S.lastBeep = n; if (!S.demo) { sfx.beep(false); showBanner(String(n), "", "", 0.8); } }
    if (S.cd <= 0) { S.phase = "playing"; if (!S.demo) { sfx.whistle(false); showBanner("GO!", "", "", 0.6); } else sfx.whistle(false); }
  } else if (S.phase === "roundEnd") {
    S.endT -= dt; if (S.endT <= 0) { afterRound(); return; }
  }
  for (const p of players) stepPlayer(p, dt);
  stepBalls(dt);
  if (S.phase === "playing") {
    for (const t of [0, 1]) if (aliveCount(t) === 0) { roundOver(1 - t); break; }
    if (S.switchT > 0 && (S.switchT -= dt) <= 0) {
      const next = teams[0].filter(inPlay).sort((a, b) => Math.hypot(a.x - S.you.x, a.z - S.you.z) - Math.hypot(b.x - S.you.x, b.z - S.you.z))[0];
      if (next && !inPlay(S.you) && next !== S.you2) { S.you = next; next.winding = false; next.release = null; showBanner("Tagged out", S.two ? "Player 1 takes over a teammate" : "You take over a teammate", "", 1.3); }
    }
    // Player 2 takes over a teammate too, once one is free (otherwise they wait for one to come back in).
    if (S.you2 && !inPlay(S.you2) && (S.switchT2 -= dt) <= 0) {
      const next = teams[0].filter((q) => inPlay(q) && q !== S.you).sort((a, b) => Math.hypot(a.x - S.you2.x, a.z - S.you2.z) - Math.hypot(b.x - S.you2.x, b.z - S.you2.z))[0];
      if (next) { S.you2 = next; next.winding = false; next.release = null; S.charging2 = false; showBanner("Tagged out", "Player 2 takes over a teammate", "", 1.3); }
    }
    // Player 2 aims at the nearest opponent.
    if (S.you2) {
      const me2 = S.you2;
      S.lock2 = teams[1].filter(inPlay).sort((a, b) => Math.hypot(a.x - me2.x, a.z - me2.z) - Math.hypot(b.x - me2.x, b.z - me2.z))[0] || null;
      if (S.lock2) { S.aim2.x = S.lock2.x; S.aim2.z = S.lock2.z; } else { S.aim2.x = me2.x; S.aim2.z = -CL / 2; }
    }
  }
}

// ---- Drawing the frame ----------------------------------------------------------------------------------------
const m4 = new THREE.Matrix4(), q4 = new THREE.Quaternion(), s3 = new THREE.Vector3(), p3 = new THREE.Vector3(), c3 = new THREE.Color();
const UP = new THREE.Vector3(0, 1, 0), AX_Z = new THREE.Vector3(0, 0, 1), qSway = new THREE.Quaternion();
let camX = 0;
function syncWorld(dt, real) {
  // Players.
  for (const p of players) {
    p.rig.place(p.x, p.z, p.ang);
    p.rig.update(dt);
    const catching = p.catchT > 0 || p.hug > 0;
    if (catching) p.rig.catchPose(p.ang, p.catchT > 0 ? clamp((0.38 - p.catchT) / 0.06 + 0.4, 0, 1) : clamp(p.hug / 0.15, 0, 1));
    const base = p.team === 0 ? ACCENT : PINK;
    p.rig.ringMat.color.copy(p.winding ? GOLD : base).multiplyScalar(p.catchT > 0 ? 2 : 1.2);
    p.rig.ring.visible = p.state !== "down";
    const you = isHuman(p) && !S.demo && inPlay(p);
    p.rig.you.visible = you; p.rig.marker.visible = you;
    if (you) { p.rig.marker.position.y = CHAR_H + 12 + Math.sin(S.time * 3) * 1.5; p.rig.marker.rotation.y = S.time * 1.5; }
  }
  // Balls and their trails.
  let ti = 0;
  for (const b of balls) {
    if (b.state === "held" && b.owner) b.owner.rig.ballSpot(p3, b.owner.ang, b.owner.hug > 0 || b.owner.catchT > 0), b.x = p3.x, b.y = p3.y, b.z = p3.z;
    b.mesh.position.set(b.x, b.y, b.z);
    b.spin += dt * Math.hypot(b.vx, b.vz) / BALL_R; b.mesh.rotation.set(b.spin, b.spin * 0.3, 0);
    const mat = b.mesh.material;
    if (b.state === "live") { mat.emissive.copy(b.power ? GOLD : b.team === 0 ? ACCENT : PINK); mat.emissiveIntensity = b.power ? 1.6 : 0.85; }
    else if (b.state === "held") { mat.emissive.copy(b.owner?.team === 0 ? ACCENT : PINK); mat.emissiveIntensity = 0.3; }
    else { mat.emissive.setHex(0xffffff); mat.emissiveIntensity = 0.12; }
    if (b.state === "live" && dt > 0) { b.trail.unshift([b.x, b.y, b.z]); if (b.trail.length > TRAIL) b.trail.pop(); }
    else if (b.trail.length && dt > 0) b.trail.pop();
    const tc = b.power ? GOLD : b.team === 0 ? ACCENT : PINK;
    b.trail.forEach((t, i) => {
      const f = 1 - i / TRAIL; m4.compose(p3.set(t[0], t[1], t[2]), q4.identity(), s3.setScalar(f * (b.power ? 1.3 : 1)));
      trailMesh.setMatrixAt(ti, m4); trailMesh.setColorAt(ti, c3.copy(tc).multiplyScalar(f * 0.9)); ti++;
    });
  }
  for (let i = ti; i < trailMesh.count; i++) trailMesh.setMatrixAt(i, m4.makeScale(0, 0, 0));
  trailMesh.instanceMatrix.needsUpdate = true; if (trailMesh.instanceColor) trailMesh.instanceColor.needsUpdate = true;
  // Puffs and floor waves.
  for (let i = puffs.length - 1; i >= 0; i--) { const q = puffs[i]; q.life -= dt; if (q.life <= 0) { puffs.splice(i, 1); continue; } q.vy -= 300 * dt; q.x += q.vx * dt; q.y = Math.max(1, q.y + q.vy * dt); q.z += q.vz * dt; q.vx *= 0.96; q.vz *= 0.96; }
  puffs.forEach((q, i) => { m4.compose(p3.set(q.x, q.y, q.z), q4.identity(), s3.setScalar(q.r * clamp(q.life / q.max * 1.6, 0, 1))); puffMesh.setMatrixAt(i, m4); puffMesh.setColorAt(i, c3.copy(q.c).multiplyScalar(1.2)); });
  for (let i = puffs.length; i < PUFFS; i++) puffMesh.setMatrixAt(i, m4.makeScale(0, 0, 0));
  puffMesh.instanceMatrix.needsUpdate = true; if (puffMesh.instanceColor) puffMesh.instanceColor.needsUpdate = true;
  for (const w of wavePool) { if (w.t <= 0) { w.m.visible = false; continue; } w.t -= dt; const k = 1 - w.t / 0.6; w.m.scale.setScalar(10 + k * 60); w.m.material.opacity = (1 - k) * 0.6; }
  // Crowd: a gentle sway, standing up to cheer after big moments.
  S.cheer = Math.max(0, S.cheer - real * 0.45);
  crowdSeats.forEach((c, i) => {
    const jump = Math.max(0, Math.sin(S.time * 7 + c.ph)) * 5 * Math.min(1, S.cheer), sway = Math.sin(S.time * 1.3 + c.ph) * 0.06;
    q4.setFromAxisAngle(UP, c.face + Math.PI / 2).multiply(qSway.setFromAxisAngle(AX_Z, sway)); m4.compose(p3.set(c.x, c.y + jump, c.z), q4, s3.setScalar(1));
    crowd.setMatrixAt(i, m4);
  });
  crowd.instanceMatrix.needsUpdate = true;
  // Aim reticle, lock ring, the throw preview, warnings from Vanguard winding up at you.
  const me = S.you, playing = !S.demo && S.phase === "playing" && inPlay(me);
  reticle.visible = playing; lockRing.visible = false; arcLine.visible = false;
  if (playing) {
    reticle.position.set(S.aim.x, 0.8, S.aim.z);
    S.lock = null; let bd = 60;
    for (const f of teams[1]) if (inPlay(f)) { const d = Math.hypot(f.x - S.aim.x, f.z - S.aim.z); if (d < bd) { bd = d; S.lock = f; } }
    if (!S.mouse) S.lock = teams[1].filter(inPlay).sort((a, b) => Math.hypot(a.x - me.x, a.z - me.z) - Math.hypot(b.x - me.x, b.z - me.z))[0] || null;
    if (S.lock && me.ball) { lockRing.visible = true; lockRing.position.set(S.lock.x, 0.9, S.lock.z); lockRing.scale.setScalar(1 + Math.sin(S.time * 4) * 0.05); }
    if (me.winding && me.ball) {
      const from = me.rig.ballSpot(p3.clone(), me.ang, false), t = S.lock || { x: S.aim.x, z: S.aim.z };
      const power = S.power >= 1 && me.charge >= 0.95, sp = power ? 1000 : lerp(480, 800, me.charge);
      const dx = t.x - from.x, dz = t.z - from.z, d = Math.max(20, Math.hypot(dx, dz)), tt = d / sp, vy = (28 - from.y) / tt + 0.5 * GRAV * tt;
      const pos = arcLine.geometry.attributes.position;
      for (let i = 0; i < ARC_N; i++) { const u = (i / (ARC_N - 1)) * tt; pos.setXYZ(i, from.x + dx / tt * u, from.y + vy * u - 0.5 * GRAV * u * u, from.z + dz / tt * u); }
      pos.needsUpdate = true; arcLine.computeLineDistances(); arcLine.visible = true;
      arcLine.material.color.copy(power ? GOLD : ACCENT).multiplyScalar(1.3);
    }
  }
  let wl = 0;
  for (const f of teams[1]) {
    if (wl >= warnLines.length) break;
    if (!playing || !f.winding || f.ai.target !== me) continue;
    const l = warnLines[wl++], pos = l.geometry.attributes.position;
    pos.setXYZ(0, f.x, 1, f.z); pos.setXYZ(1, me.x, 1, me.z); pos.needsUpdate = true; l.computeLineDistances();
    l.material.opacity = 0.25 + 0.5 * clamp(f.charge / Math.max(0.2, f.chargeGoal), 0, 1); l.visible = true;
  }
  for (let i = wl; i < warnLines.length; i++) warnLines[i].visible = false;
  // Camera: behind your baseline, following you across; in the exhibition it circles the court.
  S.shake = Math.max(0, S.shake - real * 2.5);
  if (S.demo) {
    const a = S.time * 0.08;
    camera.position.set(Math.sin(a) * 380, 250, Math.cos(a) * 430 + 80);
    camera.lookAt(0, 10, 0);
  } else {
    const fx = me ? me.x : 0; camX = lerp(camX, fx, Math.min(1, real * 3));
    camera.position.set(camX * 0.35 + (rand() - 0.5) * S.shake * 4, 205 + (rand() - 0.5) * S.shake * 4, CL + 245);
    camera.lookAt(camX * 0.2, 6, -40);
  }
  drawJumbo();
}

// ---- HUD ------------------------------------------------------------------------------------------------------
const marks = $("marks"), pops = [];
function toScreen(x, y, z) {
  p3.set(x, y, z).project(camera); if (p3.z > 1) return null;
  return [(p3.x * 0.5 + 0.5) * innerWidth, (-p3.y * 0.5 + 0.5) * innerHeight];
}
function pop(text, at, color, size = 1) {
  const el = document.createElement("div"); el.className = "pop"; el.textContent = text;
  el.style.color = css(color); el.style.fontSize = 18 * size + "px"; marks.append(el);
  pops.push({ el, x: at.x, y: CHAR_H + 16, z: at.z, life: 1.2 });
}
function addScore(n, label, at, color) {
  S.score += n; if (label) pop(`${label} +${n}`, at, color, n >= 200 ? 1.35 : 1);
}
let shownKey = "";
function syncHud(dt) {
  const hud = $("hud"); hud.hidden = S.demo;
  if (!S.demo) {
    $("score").textContent = fmt(S.score);
    const key = [S.match, S.round, S.wins.join(), aliveCount(0), aliveCount(1), teams[1].length].join("|");
    if (key !== shownKey) {
      shownKey = key;
      $("match").textContent = `Match ${S.match} · Round ${S.round}`;
      const dots = (t) => teams[t].map((p) => `<i class="${inPlay(p) ? "" : "off"}"></i>`).join("");
      $("alive-me").innerHTML = dots(0); $("alive-foe").innerHTML = dots(1);
      $("pips-me").textContent = "●".repeat(S.wins[0]) + "○".repeat(2 - S.wins[0]);
      $("pips-foe").textContent = "●".repeat(S.wins[1]) + "○".repeat(2 - S.wins[1]);
    }
    const ready = S.power >= 1;
    $("power").querySelector("i").style.width = S.power * 100 + "%";
    $("power").classList.toggle("ready", ready);
    $("power-label").textContent = ready ? "POWER SHOT READY" : "POWER";
  }
  for (const p of pops) {
    p.life -= dt; p.y += 30 * dt;
    const s = toScreen(p.x, p.y, p.z);
    if (!s || p.life <= 0) { p.el.hidden = true; continue; }
    p.el.hidden = false; p.el.style.left = s[0] + "px"; p.el.style.top = s[1] + "px"; p.el.style.opacity = clamp(p.life * 1.8, 0, 1);
  }
  for (let i = pops.length - 1; i >= 0; i--) if (pops[i].life <= 0) { pops[i].el.remove(); pops.splice(i, 1); }
  S.hurt = Math.max(0, S.hurt - dt * 1.4); $("hurt").style.opacity = S.hurt;
}
let bannerTimer = 0;
function showBanner(title, line, kind, time) {
  $("banner-title").textContent = title; $("banner-line").textContent = line;
  $("banner").classList.toggle("danger", kind === "danger"); $("banner").classList.toggle("gold", kind === "gold");
  $("banner").hidden = false; bannerTimer = time;
}
function syncSound() { $("sound").textContent = sfx.muted ? "Sound off · M" : "Sound on · M"; }

// ---- Game flow and input --------------------------------------------------------------------------------------
function showCard(title, line, hint, button) {
  const home = title === "REBOUND"; $("logo").toggleAttribute("hidden", !home); $("card-title").hidden = home;
  $("card-title").textContent = title; $("card-line").textContent = line; $("card-hint").textContent = hint;
  $("card-button").textContent = button; $("card").hidden = false;
  $("card-keys").hidden = S.phase === "paused" || S.phase === "over";
}
function start() {
  if (S.phase === "loading") return;
  sfx.ensure();
  S.demo = false; S.score = 0; S.power = 0; S.newBest = false; shownKey = ""; jumboKey = "";
  $("card").hidden = true; $("card").classList.remove("new-best"); canvas.focus();
  startMatch(1);
}
function startDemo() { S.demo = true; S.wins = [0, 0]; S.round = 1; buildTeams(); startRound(); jumboKey = ""; }
function pause() {
  if (S.demo || !["playing", "countdown", "roundEnd"].includes(S.phase)) return;
  S.resume = S.phase; S.phase = "paused"; S.held = {}; S.held2 = {}; S.touchMove = null;
  if (S.you?.winding) humanRelease(S.you);
  if (S.you2?.winding) humanRelease(S.you2);
  S.charging = S.charging2 = false;
  showCard("Paused", `Score ${fmt(S.score)}   ·   Match ${S.match}   ·   ${S.wins[0]} – ${S.wins[1]}`, "Press Space or P to carry on", "Resume");
}
function resume() { if (S.phase !== "paused") return; S.phase = S.resume || "playing"; $("card").hidden = true; canvas.focus(); }
function gameOver() {
  const score = Math.round(S.score);
  // Best scores are kept for one player only.
  if (!S.two && score > best) { best = score; S.newBest = true; store.set("best", best); }
  if (!S.two) tell({ type: "score", score });
  S.phase = "over";
  showCard("Match lost", `${S.newBest ? "New best!   ·   " : ""}Score ${fmt(score)}   ·   Reached match ${S.match}   ·   Best ${fmt(best)}`, "Press Space to play again", "Play again");
  $("card").classList.toggle("new-best", S.newBest);
  startDemo(); S.phase = "countdown"; S.over = true;
}
$("card-button").addEventListener("click", () => { if (S.phase === "paused") resume(); else if (S.demo) start(); });
/** Turns two players on or off on the title screen: Ⓐ on a second controller, or 2 and 1 on the keyboard. */
function setTwo(on) {
  if (S.two === on) return;
  S.two = on; sfx.ensure();
  $("card-hint").textContent = on ? "2 players, together · Press Space or Ⓐ to start · 1 (or Ⓑ on controller 2) for one player"
    : "Press Space to start · 2 players: Ⓐ on a second controller, or press 2";
}
const KEYMAP = { ArrowUp: "ArrowUp", ArrowDown: "ArrowDown", ArrowLeft: "ArrowLeft", ArrowRight: "ArrowRight", w: "w", a: "a", s: "s", d: "d" };
const ARROWS = new Set(["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"]);
addEventListener("keydown", (e) => {
  const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
  if (["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", " ", "/"].includes(e.key)) e.preventDefault();
  if (key === "Escape") { tell({ type: "back" }); return; }
  if (key === "m") { sfx.ensure(); sfx.toggle(); syncSound(); return; }
  if (S.demo) { if (key === "1" || key === "2") setTwo(key === "2"); else if (key === " " || key === "Enter") start(); return; }
  if (key === "p" || (S.phase === "paused" && (key === " " || key === "Enter"))) { if (S.phase === "paused") resume(); else pause(); return; }
  if (S.phase === "paused") return;
  // With two players, the arrows and , . / are player 2's: move, catch, throw (hold) and dodge.
  if (S.two && (ARROWS.has(key) || key === "," || key === "." || key === "/")) {
    if (ARROWS.has(key)) S.held2[key] = true;
    const me2 = S.you2; if (!me2 || S.phase !== "playing" || e.repeat) return;
    if (key === ",") tryCatch(me2);
    if (key === ".") throwButton(1, true);
    if (key === "/") { const [mx, mz] = keyDir(1); dodge(me2, mx || (Math.cos(me2.ang + Math.PI / 2) > 0 ? -1 : 1) * (mz ? 0 : 1), mz); }
    return;
  }
  if (KEYMAP[key]) S.held[KEYMAP[key]] = true;
  const me = S.you; if (!me || S.phase !== "playing" || e.repeat) return;
  if (key === " ") tryCatch(me);
  if (key === "Shift") { const [mx, mz] = keyDir(); dodge(me, mx || (Math.cos(me.ang + Math.PI / 2) > 0 ? -1 : 1) * (mz ? 0 : 1), mz); }
  if (key === "f") { if (me.ball) { startWind(me); S.charging = true; } else tryCatch(me); }
});
addEventListener("keyup", (e) => {
  const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
  if (S.two && ARROWS.has(key)) { S.held2[key] = false; return; }
  if (S.two && key === ".") { throwButton(1, false); return; }
  if (KEYMAP[key]) S.held[KEYMAP[key]] = false;
  if (key === "f" && S.charging) { S.charging = false; humanRelease(); }
});
// Controllers (the first is player 1, the second player 2): stick or D-pad to move, Ⓐ or a right bumper or trigger
// to throw (hold to wind up) or catch with empty hands, Ⓑ or a left bumper or trigger to catch or block, Ⓧ to dodge,
// Start to pause. Player 1's right stick moves the aim; left alone, the throw locks on to the nearest opponent.
const pads = createPads(2);
const THROW = ["a", "r1", "r2"], CATCH = ["b", "l1", "l2"];
function pollPads(dt) {
  const states = pads();
  S.pad = states.map((s) => s.held);
  for (let i = 0; i < states.length; i++) {
    const s = states[i], p = s.pressed;
    if (S.demo) {
      if (i === 1 && (p("a") || p("start"))) { setTwo(true); continue; }
      if (i === 1 && p("b")) { setTwo(false); continue; }
      if (i === 0 && (p("a") || p("start"))) { start(); return; }
      if (i === 0 && p("b")) { tell({ type: "back" }); return; }
      continue;
    }
    if (S.phase === "paused") {
      if (p("a") || p("start")) { resume(); return; }
      if (p("b")) { tell({ type: "back" }); return; }
      continue;
    }
    if (p("start")) { pause(); return; }
    if (S.phase !== "playing" || (i === 1 && !S.two)) continue;
    const me = i ? S.you2 : S.you; if (!me) continue;
    if (THROW.some(p)) throwButton(i, true);
    else if (S[i ? "charging2" : "charging"] && !THROW.some((b) => s.held[b])) throwButton(i, false);
    if (CATCH.some(p)) tryCatch(me);
    if (p("x")) { const [mx, mz] = keyDir(i); dodge(me, mx || (Math.cos(me.ang + Math.PI / 2) > 0 ? -1 : 1) * (mz ? 0 : 1), mz); }
    // Player 1's right stick moves the aim reticle.
    if (i === 0 && (Math.abs(s.held.rx) > 0.2 || Math.abs(s.held.ry) > 0.2)) {
      S.mouse = true;
      S.aim.x = clamp(S.aim.x + s.held.rx * 520 * dt, -CW - 60, CW + 60); S.aim.z = clamp(S.aim.z + s.held.ry * 520 * dt, -CL - 60, CL + 60);
    } else if (i === 0 && (Math.abs(s.held.lx) > 0.25 || Math.abs(s.held.ly) > 0.25 || s.held.left || s.held.right || s.held.up || s.held.down)) S.mouse = false;
  }
}
const ray = new THREE.Raycaster(), floor = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), hitV = new THREE.Vector3();
function aimFrom(clientX, clientY) {
  const r = canvas.getBoundingClientRect();
  ray.setFromCamera(new THREE.Vector2(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1), camera);
  if (ray.ray.intersectPlane(floor, hitV)) { S.aim.x = clamp(hitV.x, -CW - 60, CW + 60); S.aim.z = clamp(hitV.z, -CL - 60, CL + 60); return true; }
  return false;
}
canvas.addEventListener("contextmenu", (e) => e.preventDefault());
canvas.addEventListener("pointermove", (e) => {
  if (e.pointerType === "mouse") { S.mouse = true; aimFrom(e.clientX, e.clientY); return; }
  if (S.touchMove && aimFrom(e.clientX, e.clientY)) S.touchMove = { x: S.aim.x, z: S.aim.z };
});
canvas.addEventListener("pointerdown", (e) => {
  canvas.focus(); sfx.ensure();
  if (S.demo) { start(); return; }
  const me = S.you; if (!me || S.phase !== "playing") return;
  if (!aimFrom(e.clientX, e.clientY)) return;
  if (e.pointerType !== "mouse") {
    // Touch: a press on your half moves you there; on their half it winds up (let go to throw) or catches.
    if (TOUCH) { throwButton(0, true); return; }
    if (S.aim.z > 0) { S.touchMove = { x: S.aim.x, z: S.aim.z }; return; }
    if (me.ball) { startWind(me); S.charging = true; } else tryCatch(me);
    return;
  }
  S.mouse = true;
  if (e.button === 2) { tryCatch(me); return; }
  if (e.button === 0) { if (me.ball) { startWind(me); S.charging = true; canvas.setPointerCapture(e.pointerId); } else tryCatch(me); }
});
canvas.addEventListener("pointerup", (e) => { S.touchMove = null; if (S.charging) { S.charging = false; humanRelease(); } });
canvas.addEventListener("pointercancel", () => { S.touchMove = null; if (S.charging) { S.charging = false; humanRelease(); } });
touchControls({
  phase: () => S.demo ? ($("card-button").disabled ? "" : "ready") : ["playing", "countdown", "roundEnd"].includes(S.phase) ? "play" : "", pause, back: () => tell({ type: "back" }), wide: true,
  help: [["Left thumb", "Move around your half"], ["Throw", "Hold to wind up, let go to throw at the nearest opponent"], ["Catch", "Press as the ball arrives. Holding a ball, it blocks"], ["Dodge", "Roll the way you are moving"], ["Tap a player", "Throw at them instead"]],
  stick: (x, y) => { thumb.x = x; thumb.y = y; S.mouse = false; S.touchMove = null; },
  buttons: [
    { label: "Throw", at: [16, 22], size: 84, down: () => { S.mouse = false; throwButton(0, true); }, up: () => throwButton(0, false), hot: () => !!S.you?.ball },
    { label: "Catch", at: [110, 14], size: 68, down: () => { if (S.you) tryCatch(S.you); } },
    { label: "Dodge", at: [26, 116], size: 68, down: () => { if (S.you) { const [x, z] = keyDir(0); dodge(S.you, x || (z ? 0 : 1), z); } } }],
});
addEventListener("blur", () => pause());
document.addEventListener("visibilitychange", () => { if (document.hidden) pause(); });

const baseFov = camera.fov;
function resize() {
  const w = innerWidth, h = innerHeight;
  renderer.setSize(w, h, false); composer.setSize(w, h); bloom.resolution.set(w, h);
  camera.aspect = w / h; camera.fov = tallFov(baseFov, camera.aspect, 1.15, 80); camera.updateProjectionMatrix();
}
addEventListener("resize", resize);
resize();
syncSound();

// Load the players, then run an exhibition behind the title card until Play is pressed.
showCard("REBOUND", $("card-line").textContent, "Loading the players…", "Play");
loadAssets((n, total) => { $("card-hint").textContent = `Loading the players… ${n} / ${total}`; }).then(() => {
  S.phase = "countdown"; startDemo();
  $("card-hint").textContent = "Press Space to start · 2 players: Ⓐ on a second controller, or press 2"; $("card-button").disabled = false;
});
let last = performance.now();
function frame(now) {
  requestAnimationFrame(frame);
  const real = Math.min(0.05, (now - last) / 1000); last = now;
  let dt = real;
  if (S.slow > 0) { S.slow -= real; dt *= 0.35; }
  if (S.phase !== "loading") pollPads(real);
  if (["playing", "countdown", "roundEnd"].includes(S.phase)) step(dt);
  const visual = S.phase === "paused" || S.phase === "loading" ? 0 : dt;
  if (S.phase !== "loading") syncWorld(visual, S.phase === "paused" ? 0 : real);
  syncHud(real);
  if (bannerTimer > 0 && (bannerTimer -= real) <= 0) $("banner").hidden = true;
  composer.render();
}
requestAnimationFrame(frame);
// For automated play-testing.
window.__rebound = { S, start, get players() { return players; }, get balls() { return balls; }, startWind, release, humanRelease, tryCatch, dodge };
