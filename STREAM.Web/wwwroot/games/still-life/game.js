// STILL LIFE (3D) — time only moves when you move. The rules match the canvas version this replaced; the room is
// drawn with three.js and the people are Mixamo characters (models/*.fbx). Any model or motion that is missing is
// replaced by a simple stand-in figure, so the game always runs. Enemy animations run on game time, so they freeze
// with everything else when you stand still.
import * as THREE from "three";
import { FBXLoader } from "three/addons/loaders/FBXLoader.js";
import { clone as cloneSkinned } from "three/addons/utils/SkeletonUtils.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { createPads } from "../shared/pads.js";
import { TOUCH, touchControls } from "../shared/touch.js";

// ---- Settings ---------------------------------------------------------------------------------------------
const W = 960, H = 600, CHAR_H = 52, EYE = 44, SHOT_H = 30, CRATE_H = 40, WALL_H = 90;
const PITCH = 0.6; // how far you can look up or down in first and third person, radians
// Views, in the order V steps through them. First and third person aim at the centre of the screen.
const VIEWS = ["top", "first", "third"];
// Third person: the camera sits this far behind a point over your right shoulder.
const TP = { back: 82, side: 15, height: 50 };
// First person: how far your arms sit from where the eyes would be (right, up, back) and how much they turn in.
const VIEW_ARMS = { x: 3, y: -0.5, z: 0, yaw: 0.05 };
const GUN = {
  pistol: { name: "Pistol", ammo: 16, rate: 0.34, spr: 0.03, n: 1, v: 780, ev: 290, ecd: 1.6, len: 8 },
  shotgun: { name: "Shotgun", ammo: 10, rate: 0.75, spr: 0.34, n: 5, v: 700, ev: 250, ecd: 2.3, len: 18 },
  smg: { name: "SMG", ammo: 48, rate: 0.1, spr: 0.1, n: 1, v: 820, ev: 320, ecd: 0.75, len: 12 },
};
// Where a gun sits in a Mixamo right hand (world units and radians, applied in the hand bone's space).
const GRIP = { pos: [0, 5, 1.5], rot: [-Math.PI / 2, 0, 0] };
const FILES = { player: "player", enemy: "enemy", idle: "idle", run: "run", back: "run-back", left: "strafe-left", right: "strafe-right", shoot: "shoot", throw: "throw", punch: "punch", rush: "rush", stunned: "stunned", death: "death" };

const params = new URLSearchParams(location.search);
const hex = (params.get("accent") || "").replace("#", "");
const ACCENT = new THREE.Color(/^[0-9a-f]{6}$/i.test(hex) ? "#" + hex : "#00f2fe");
document.documentElement.style.setProperty("--accent", "#" + ACCENT.getHexString());
const PINK = new THREE.Color(0xff4d8d), HOT = new THREE.Color(0xff845a), AMBER = new THREE.Color(0xffb84d), WHITE = new THREE.Color(0xffffff);
const store = {
  get(k, d) { try { const v = localStorage.getItem("stillLife3d." + k); return v === null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem("stillLife3d." + k, JSON.stringify(v)); } catch { /* storage unavailable */ } },
};
let best = Math.max(parseInt(params.get("best") || "0", 10) || 0, store.get("best", 0));
// Messages to the host: the desktop app (WebView2) or the web app (this page in an iframe).
function tell(msg) {
  try {
    if (window.chrome?.webview) window.chrome.webview.postMessage(msg);
    else if (window.parent !== window) window.parent.postMessage({ source: "still-life", ...msg }, location.origin);
  } catch { /* no host */ }
}

const rand = Math.random, clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
function seeded(seed) { let s = seed >>> 0 || 1; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }

// ---- Scene ------------------------------------------------------------------------------------------------
const canvas = document.getElementById("gl"), ui = document.getElementById("ui"), uctx = ui.getContext("2d");
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x0f111a); scene.fog = new THREE.Fog(0x0f111a, 1100, 2600);
scene.add(new THREE.HemisphereLight(0xc8d6ff, 0x1a1d2b, 1.4));
const sun = new THREE.DirectionalLight(0xffffff, 2.4);
sun.position.set(W / 2 - 260, 720, H / 2 - 320); sun.target.position.set(W / 2, 0, H / 2);
sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -620, right: 620, top: 520, bottom: -520, near: 100, far: 1800 });
scene.add(sun, sun.target);
const topCam = new THREE.PerspectiveCamera(36, 1, 10, 6000), fpCam = new THREE.PerspectiveCamera(72, 1, 1, 6000);
scene.add(fpCam);

// Floor: a canvas texture, so blood-free "ink" stains from the fallen can be painted into it.
const floorCanvas = document.createElement("canvas"); floorCanvas.width = W * 2; floorCanvas.height = H * 2;
const fctx = floorCanvas.getContext("2d"); fctx.scale(2, 2);
const floorTex = new THREE.CanvasTexture(floorCanvas); floorTex.colorSpace = THREE.SRGBColorSpace; floorTex.anisotropy = 8;
const floor = new THREE.Mesh(new THREE.PlaneGeometry(W, H), new THREE.MeshStandardMaterial({ map: floorTex, roughness: 0.95 }));
floor.rotation.x = -Math.PI / 2; floor.position.set(W / 2, 0, H / 2); floor.receiveShadow = true; scene.add(floor);
const roomGroup = new THREE.Group(); scene.add(roomGroup);
const crateMat = new THREE.MeshStandardMaterial({ color: 0x2c324c, roughness: 0.8 }), wallMat = new THREE.MeshStandardMaterial({ color: 0x22263a, roughness: 0.9 });
const edgeMat = new THREE.LineBasicMaterial({ color: 0x4a5380 });
const ringGeo = new THREE.RingGeometry(15, 18, 32);
const ringMatPlayer = new THREE.MeshBasicMaterial({ color: ACCENT, transparent: true, opacity: 0.65 });
const ringMatEnemy = new THREE.MeshBasicMaterial({ color: PINK, transparent: true, opacity: 0.45 });
const dropRingMat = new THREE.MeshBasicMaterial({ color: ACCENT, transparent: true, opacity: 0.7 });
const headGeo = new THREE.SphereGeometry(1, 10, 8), trailGeo = new THREE.CylinderGeometry(1, 1, 1, 6, 1, true);
const shotMats = { hot: new THREE.MeshBasicMaterial({ color: HOT }), mine: new THREE.MeshBasicMaterial({ color: WHITE }) };
const trailMats = { hot: new THREE.MeshBasicMaterial({ color: HOT, transparent: true, opacity: 0.45, depthWrite: false }), mine: new THREE.MeshBasicMaterial({ color: WHITE, transparent: true, opacity: 0.4, depthWrite: false }) };
const parts3d = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 6, 5), new THREE.MeshBasicMaterial(), 600);
parts3d.instanceMatrix.setUsage(THREE.DynamicDrawUsage); parts3d.count = 0; parts3d.frustumCulled = false; scene.add(parts3d);
const sightGeo = new THREE.BufferGeometry(); sightGeo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(16 * 6), 3));
const sights = new THREE.LineSegments(sightGeo, new THREE.LineDashedMaterial({ color: HOT, dashSize: 7, gapSize: 6, transparent: true, opacity: 0.85 }));
sights.frustumCulled = false; scene.add(sights);

// Guns: built from rounded parts, origin at the top of the grip (where the hand holds it), barrel along +Z.
// Metal reflects a soft studio environment; the sights and a thin stripe glow in the theme colour.
const pmrem = new THREE.PMREMGenerator(renderer), studio = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
const metalMat = new THREE.MeshStandardMaterial({ color: 0x5a6070, roughness: 0.28, metalness: 0.9, envMap: studio, envMapIntensity: 1.1 });
const darkMetalMat = new THREE.MeshStandardMaterial({ color: 0x2a2e38, roughness: 0.35, metalness: 0.85, envMap: studio, envMapIntensity: 0.9 });
const polymerMat = new THREE.MeshStandardMaterial({ color: 0x1b1e26, roughness: 0.7, metalness: 0.05, envMap: studio, envMapIntensity: 0.5 });
const glowMat = new THREE.MeshStandardMaterial({ color: ACCENT, emissive: ACCENT, emissiveIntensity: 1.4, roughness: 0.4 });
const flashMat = new THREE.MeshBasicMaterial({ color: 0xffd9a0, transparent: true, opacity: 0.95, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
function part(geo, mat, x, y, z, rx = 0, ry = 0, rz = 0) { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.rotation.set(rx, ry, rz); return m; }
const rbox = (w, h, d, r = 0.25) => new RoundedBoxGeometry(w, h, d, 2, Math.min(r, w / 2, h / 2, d / 2) * 0.999);
const tube = (r, len) => new THREE.CylinderGeometry(r, r, len, 14).rotateX(Math.PI / 2);
function buildGun(type) {
  const g = new THREE.Group();
  if (type === "pistol") {
    const slide = new THREE.Group(); slide.name = "slide";
    slide.add(part(rbox(1.3, 1.5, 8.2, 0.3), metalMat, 0, 0.95, 3));
    for (let i = 0; i < 5; i++) slide.add(part(new THREE.BoxGeometry(1.34, 1.1, 0.12), darkMetalMat, 0, 1.0, -0.6 + i * 0.32));
    slide.add(part(new THREE.BoxGeometry(0.24, 0.35, 0.3), glowMat, 0, 1.85, 6.7));                                  // front sight
    slide.add(part(new THREE.BoxGeometry(0.22, 0.35, 0.3), glowMat, -0.36, 1.85, -0.7), part(new THREE.BoxGeometry(0.22, 0.35, 0.3), glowMat, 0.36, 1.85, -0.7));
    slide.add(part(new THREE.BoxGeometry(0.06, 0.18, 3.4), glowMat, 0.67, 0.75, 3.4));                               // stripe
    g.add(slide);
    g.add(part(tube(0.36, 0.6), darkMetalMat, 0, 0.95, 7.3));                                                       // muzzle
    g.add(part(rbox(1.2, 1.0, 6.4, 0.2), polymerMat, 0, -0.1, 2.7));                                                 // frame
    g.add(part(rbox(1.15, 4.2, 2.0, 0.45), polymerMat, 0, -2.3, -0.2, 0.22));                                        // grip
    for (let i = 0; i < 4; i++) g.add(part(new THREE.BoxGeometry(1.2, 0.12, 1.6), darkMetalMat, 0, -1.2 - i * 0.75, -0.05 - i * 0.17, 0.22));
    g.add(part(new THREE.TorusGeometry(0.75, 0.13, 6, 14, Math.PI), polymerMat, 0, -0.55, 1.75, 0, Math.PI / 2, Math.PI)); // trigger guard
    g.add(part(new THREE.BoxGeometry(0.2, 0.75, 0.25), darkMetalMat, 0, -0.75, 1.55, 0.3));                          // trigger
  } else if (type === "shotgun") {
    g.add(part(rbox(1.7, 2.4, 6.5, 0.35), metalMat, 0, 0.6, 1.8));                                                   // receiver
    g.add(part(tube(0.5, 14), darkMetalMat, 0, 1.25, 11.5), part(tube(0.42, 11), metalMat, 0, 0.15, 10.2));          // barrel, magazine tube
    const pump = part(rbox(1.5, 1.4, 4.2, 0.5), polymerMat, 0, 0.15, 9.5); pump.name = "slide"; g.add(pump);
    for (let i = 0; i < 6; i++) g.add(part(new THREE.TorusGeometry(0.72, 0.07, 5, 16), darkMetalMat, 0, 0.15, 7.9 + i * 0.65));
    g.add(part(tube(0.62, 0.5), metalMat, 0, 1.25, 18.4));                                                           // muzzle ring
    g.add(part(new THREE.BoxGeometry(0.25, 0.4, 0.4), glowMat, 0, 1.85, 18.2));                                     // bead sight
    g.add(part(new THREE.BoxGeometry(0.06, 0.25, 5), glowMat, 0.87, 0.9, 1.8));
    g.add(part(rbox(1.2, 3.6, 1.8, 0.45), polymerMat, 0, -1.9, -0.6, 0.35));                                         // grip
    g.add(part(rbox(1.3, 2.2, 6.5, 0.5), polymerMat, 0, -0.4, -4.6, -0.12));                                         // stock
    g.add(part(new THREE.TorusGeometry(0.8, 0.13, 6, 14, Math.PI), polymerMat, 0, -0.85, 1.0, 0, Math.PI / 2, Math.PI));
  } else {
    g.add(part(rbox(1.6, 2.2, 9, 0.3), metalMat, 0, 0.7, 3.2));                                                      // receiver
    g.add(part(rbox(1.7, 1.4, 4.5, 0.5), darkMetalMat, 0, 0.9, 9.2));                                                // shroud
    for (let i = 0; i < 4; i++) g.add(part(new THREE.BoxGeometry(1.76, 0.5, 0.35), polymerMat, 0, 0.95, 7.6 + i * 1.0));
    g.add(part(tube(0.38, 3.0), darkMetalMat, 0, 0.95, 12.6));                                                       // barrel
    g.add(part(rbox(1.0, 5.2, 1.5, 0.3), darkMetalMat, 0, -2.6, 4.4, -0.12));                                        // magazine
    g.add(part(rbox(1.15, 3.8, 1.8, 0.45), polymerMat, 0, -2.0, -0.2, 0.25));                                        // grip
    g.add(part(new THREE.BoxGeometry(0.35, 0.35, 5.5), darkMetalMat, -0.55, 0.9, -3.6), part(new THREE.BoxGeometry(0.35, 0.35, 5.5), darkMetalMat, 0.55, 0.9, -3.6));
    g.add(part(rbox(1.5, 2.2, 0.5, 0.2), polymerMat, 0, 0.4, -6.4));                                                 // folding stock
    g.add(part(new THREE.BoxGeometry(1.0, 0.25, 6), darkMetalMat, 0, 1.92, 4.2));                                    // top rail
    g.add(part(new THREE.BoxGeometry(0.24, 0.45, 0.3), glowMat, 0, 2.2, 8.6), part(new THREE.BoxGeometry(0.5, 0.45, 0.3), glowMat, 0, 2.2, 1.2));
    g.add(part(new THREE.BoxGeometry(0.06, 0.22, 4.2), glowMat, 0.82, 0.45, 3.4));
    g.add(part(new THREE.TorusGeometry(0.75, 0.13, 6, 14, Math.PI), polymerMat, 0, -0.65, 1.4, 0, Math.PI / 2, Math.PI));
  }
  g.traverse((o) => { if (o.isMesh) o.castShadow = true; });
  // The muzzle flash, hidden until the gun fires.
  const flash = new THREE.Group(); flash.name = "flash"; flash.visible = false;
  const tip = { pistol: [0.95, 7.7], shotgun: [1.25, 18.8], smg: [0.95, 14.2] }[type];
  flash.position.set(0, tip[0], tip[1]);
  const petal = new THREE.PlaneGeometry(2.4, 5).translate(0, 2.5, 0).rotateX(Math.PI / 2);
  for (let i = 0; i < 3; i++) flash.add(part(petal, flashMat, 0, 0, 0, 0, 0, i * Math.PI / 3));
  flash.add(part(new THREE.CircleGeometry(1.6, 12), flashMat, 0, 0, 0.2));
  g.add(flash);
  return g;
}
const gunProtos = {};
const gunMesh = (type) => (gunProtos[type] ??= buildGun(type)).clone();
// Ceiling, for looking up in first person. Every part faces down, so from the overhead camera (above it) the
// faces are culled and the room stays open; it casts no shadow, so the sun still lights the floor.
{
  const ceiling = new THREE.Group(), down = (geo) => geo.rotateX(Math.PI / 2);
  ceiling.add(part(down(new THREE.PlaneGeometry(W, H)), new THREE.MeshStandardMaterial({ color: 0x2a2f44, roughness: 0.95 }), W / 2, WALL_H, H / 2));
  const lamp = new THREE.MeshBasicMaterial({ color: 0xdfe8ff }), trim = new THREE.MeshBasicMaterial({ color: 0x2b3047 });
  for (let x = 120; x < W; x += 240) for (let y = 100; y < H; y += 200) {
    ceiling.add(part(down(new THREE.PlaneGeometry(130, 34)), trim, x, WALL_H - 0.4, y), part(down(new THREE.PlaneGeometry(120, 24)), lamp, x, WALL_H - 0.6, y));
  }
  for (let x = 80; x < W; x += 80) ceiling.add(part(down(new THREE.PlaneGeometry(2, H)), trim, x, WALL_H - 0.2, H / 2));
  ceiling.traverse((o) => { o.castShadow = false; o.receiveShadow = false; });
  scene.add(ceiling);
}

// ---- Characters -------------------------------------------------------------------------------------------
const assets = { player: null, enemy: null, clips: {} };
// Mixamo names bones "mixamorig:Hips" (sometimes "mixamorig1:Hips"); strip the prefix so any download matches any rig.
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
    // Keep the hips' height but not their travel: characters move by the game's rules, not the clip's.
    if (node === "Hips" && prop === "position") { const v = t.values; for (let k = 3; k < v.length; k += 3) { v[k] = v[0]; v[k + 2] = v[2]; } }
  }
  return clip;
}
async function loadAssets(progress) {
  const loader = new FBXLoader(), keys = Object.keys(FILES); let done = 0;
  await Promise.all(keys.map(async (k) => {
    try {
      const fbx = await loader.loadAsync(`models/${FILES[k]}.fbx`);
      if (k === "player" || k === "enemy") assets[k] = prepareModel(fbx);
      else if (fbx.animations.length) assets.clips[k] = prepareClip(fbx.animations[0], k);
    } catch { /* not downloaded yet: the stand-in figure or the base motion covers it */ }
    progress(++done, keys.length);
  }));
  // One strafe is enough: the other side is its mirror image.
  if (!assets.clips.right && assets.clips.left) assets.clips.right = mirrorClip(assets.clips.left, "right");
  if (!assets.clips.left && assets.clips.right) assets.clips.left = mirrorClip(assets.clips.right, "left");
}
// Mirrors a motion left to right on Mixamo's symmetric rig: swap Left/Right bones and reflect across the X plane.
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
function standIn(color) {
  const g = new THREE.Group(), mat = new THREE.MeshStandardMaterial({ color, roughness: 0.6 }), dark = new THREE.MeshStandardMaterial({ color: color.clone().multiplyScalar(0.55), roughness: 0.6 });
  const body = new THREE.Mesh(new THREE.CapsuleGeometry(8, 20, 4, 10), mat); body.position.y = 22;
  const head = new THREE.Mesh(new THREE.SphereGeometry(6.5, 14, 10), dark); head.position.y = 44;
  const arm = new THREE.Mesh(new THREE.BoxGeometry(3.5, 3.5, 14), dark); arm.position.set(6, 30, 6);
  const hand = new THREE.Group(); hand.position.set(6, 30, 13);
  g.add(body, head, arm, hand); g.traverse((o) => { if (o.isMesh) o.castShadow = true; });
  g.userData = { hand, standIn: true };
  return g;
}
// Where the left wrist goes on each gun (gun space: +Z down the barrel, +X to the gun's left).
const SUPPORT = { pistol: [1.6, -3.4, -0.6], shotgun: [0.4, -2.2, 8.2], smg: [0.4, -2.2, 7.2] };
const HAND_R = [-1.1, -2.3, -1.4]; // the right wrist, in the same gun space
const AX_X = new THREE.Vector3(1, 0, 0), aimQ = new THREE.Quaternion(), aimQW = new THREE.Quaternion(), aimV = new THREE.Vector3(), aimW = new THREE.Vector3();
const ik = { a: new THREE.Vector3(), b: new THREE.Vector3(), c: new THREE.Vector3(), t: new THREE.Vector3(), ab: new THREE.Vector3(), ac: new THREE.Vector3(), at: new THREE.Vector3(), ba: new THREE.Vector3(), bc: new THREE.Vector3(), ax0: new THREE.Vector3(), ax1: new THREE.Vector3(), v: new THREE.Vector3(), qa: new THREE.Quaternion(), qb: new THREE.Quaternion(), r0: new THREE.Quaternion(), r1: new THREE.Quaternion(), r2: new THREE.Quaternion() };
const angleOf = (u, v) => Math.acos(clamp(u.dot(v) / (u.length() * v.length() || 1), -1, 1));
// Two-bone IK (shoulder, elbow, wrist): bends the elbow so the wrist reaches the target, keeping the plane the
// motion already bends it in, so elbows stay down and out.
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
function setWorldQuat(bone, q) { bone.parent.getWorldQuaternion(ik.qa).invert(); bone.quaternion.copy(ik.qa.multiply(q)); bone.updateMatrixWorld(true); }
class Rig {
  // view: the first-person body. It hangs from the camera with its eyes at the lens; the head and legs are
  // folded away so you see your own arms and hands holding the gun.
  constructor(isPlayer, view = false) {
    this.root = new THREE.Group(); const base = isPlayer ? assets.player : assets.enemy; this.view = view;
    if (base) {
      this.model = cloneSkinned(base); this.model.scale.setScalar(base.userData.scale);
      this.mixer = new THREE.AnimationMixer(this.model); this.hand = this.model.getObjectByName("RightHand") || null;
    } else { this.model = standIn(isPlayer ? ACCENT : PINK); this.hand = this.model.userData.hand; }
    this.ring = new THREE.Mesh(ringGeo, isPlayer ? ringMatPlayer : ringMatEnemy); this.ring.rotation.x = -Math.PI / 2; this.ring.position.y = 0.6;
    this.root.add(this.model, this.ring); (view ? fpCam : scene).add(this.root);
    this.actions = {}; this.current = null; this.oneShot = 0; this.gunType = undefined; this.gun = null; this.phase = rand() * 6; this.fall = 0;
    this.play("idle"); this.mixer?.update(0.01);
    if (view) {
      this.ring.visible = false; this.root.rotation.y = Math.PI; // the model faces +Z; the camera looks down -Z
      this.model.traverse((o) => { if (o.isMesh) { o.castShadow = false; o.receiveShadow = false; } });
      this.hide = ["Head", "LeftUpLeg", "RightUpLeg"].map((n) => this.model.getObjectByName(n)).filter(Boolean);
      for (const b of this.hide) b.scale.setScalar(0.001);
      // Where the eyes are in the idle pose: a little above and in front of the head bone.
      this.root.updateMatrixWorld(true); const head = this.model.getObjectByName("Head"), eye = new THREE.Vector3();
      if (head) { head.getWorldPosition(eye); this.root.worldToLocal(eye); } else eye.set(0, CHAR_H * 0.88, 0);
      this.eye = eye.add(new THREE.Vector3(0, 3, 3));
    }
    if (this.mixer) this.measureArms();
  }
  // Learns the arms from the idle pose, for aiming the gun with both hands (see aim): their reach, where the
  // shoulders are, and how each hand sits on a gun held the way GRIP holds it.
  measureArms() {
    const bone = (n) => this.model.getObjectByName(n), b = ["RightArm", "RightForeArm", "RightHand", "LeftArm", "LeftForeArm", "LeftHand"].map(bone);
    if (b.some((x) => !x)) return;
    const [RA, RF, RH, LA, LF, LH] = b, wp = (o) => o.getWorldPosition(new THREE.Vector3()), wq = (o) => o.getWorldQuaternion(new THREE.Quaternion());
    this.root.updateMatrixWorld(true);
    const local = (o) => this.root.worldToLocal(wp(o));
    const sR = local(RA), sL = local(LA);
    const tmp = new THREE.Object3D(), ws = new THREE.Vector3(); RH.getWorldScale(ws); const k = 1 / (ws.x || 1);
    tmp.scale.setScalar(k); tmp.position.set(GRIP.pos[0] * k, GRIP.pos[1] * k, GRIP.pos[2] * k); tmp.rotation.set(...GRIP.rot);
    RH.add(tmp); tmp.updateMatrixWorld(true);
    const qg = wq(tmp).invert();
    this.arms = {
      RA, RF, RH, LA, LF, LH, sR, sL, chest: sR.clone().add(sL).multiplyScalar(0.5),
      reach: wp(RA).distanceTo(wp(RF)) + wp(RF).distanceTo(wp(RH)),
      // The right wrist sits behind the grip with the back of the hand outward; the left keeps its rifle hold.
      handR: new THREE.Vector3(...HAND_R), rotR: qg.clone().multiply(wq(RH)).multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), -Math.PI / 2)), rotL: qg.clone().multiply(wq(LH)),
    };
    tmp.removeFromParent();
  }
  // Both hands on the gun, held out toward where the character looks (pitch: up or down). Runs after the motion
  // for the frame, so the legs and body still run, strafe and recoil with it.
  aim(pitch = 0) {
    const A = this.arms; if (!A || !this.gun) return;
    const long = this.gunType !== "pistol", L = A.reach, kickT = clamp(this.flashT / 0.06, 0, 1);
    // Where the right hand goes, from the middle of the chest: a pistol out in front with straight arms, a long
    // gun tucked in at the right side.
    aimQ.setFromAxisAngle(AX_X, -pitch);
    const hand = long ? aimV.set(A.sR.x * 0.55, -L * 0.3, L * 0.55 - kickT * 1.6) : aimV.set(A.sR.x * 0.12, -L * 0.12, L * 0.86 - kickT * 2.2);
    hand.y += kickT * 0.8; hand.applyQuaternion(aimQ).add(A.chest);
    this.gun.quaternion.copy(aimQ); if (long) this.gun.rotateY(0.06);
    this.gun.position.copy(hand).sub(aimW.copy(A.handR).applyQuaternion(this.gun.quaternion));
    this.root.updateMatrixWorld(true);
    // Right hand to the grip, left hand under the pump, the barrel or (pistol) cupping the right hand.
    twoBoneIK(A.RA, A.RF, A.RH, this.gun.localToWorld(aimW.copy(A.handR)));
    setWorldQuat(A.RH, this.gun.getWorldQuaternion(aimQW).multiply(A.rotR));
    const sup = SUPPORT[this.gunType] || SUPPORT.pistol;
    twoBoneIK(A.LA, A.LF, A.LH, this.gun.localToWorld(aimW.set(sup[0], sup[1], sup[2])));
    setWorldQuat(A.LH, this.gun.getWorldQuaternion(aimQW).multiply(A.rotL));
  }
  action(name) { if (!this.mixer || !assets.clips[name]) return null; return (this.actions[name] ??= this.mixer.clipAction(assets.clips[name])); }
  play(name, once = false, fade = 0.15) {
    const a = this.action(name) || (name !== "idle" && !once ? this.action("run") || this.action("idle") : null);
    if (!a || (a === this.current && !once)) return;
    a.reset(); a.setLoop(once ? THREE.LoopOnce : THREE.LoopRepeat, once ? 1 : Infinity); a.clampWhenFinished = once; a.enabled = true;
    a.setEffectiveTimeScale(1); a.setEffectiveWeight(1);
    if (this.current && this.current !== a) a.crossFadeFrom(this.current, fade, false);
    a.play(); this.current = a;
  }
  hit(name, seconds) { const a = this.action(name); if (!a) return; this.play(name, true, 0.08); this.oneShot = seconds ?? a.getClip().duration; }
  // Picks a run, backwards run, strafe or idle from the way the character moves relative to where it faces.
  move(vx, vy, ang, still) {
    if (this.oneShot > 0) return;
    const sp = Math.hypot(vx, vy);
    if (sp < still) { this.play("idle"); return; }
    const fwd = vx * Math.cos(ang) + vy * Math.sin(ang), side = -vx * Math.sin(ang) + vy * Math.cos(ang);
    this.play(Math.abs(fwd) >= Math.abs(side) ? (fwd > 0 ? "run" : "back") : side > 0 ? "right" : "left");
  }
  setGun(type) {
    if (type === this.gunType) return;
    this.gunType = type; if (this.gun) { this.gun.removeFromParent(); this.gun = null; }
    if (!type || !this.hand) return;
    this.gun = gunMesh(type); this.flash = this.gun.getObjectByName("flash");
    this.slide = this.gun.getObjectByName("slide"); this.slideZ = this.slide?.position.z ?? 0;
    if (this.view) this.gun.traverse((o) => { o.castShadow = false; });
    // With measured arms the gun is placed by aim() and the hands follow it; otherwise it rides in the hand.
    if (this.arms) { this.root.add(this.gun); return; }
    this.hand.add(this.gun);
    if (this.model.userData.standIn) return;
    this.root.updateMatrixWorld(true); const ws = new THREE.Vector3(); this.hand.getWorldScale(ws); const k = 1 / (ws.x || 1);
    this.gun.scale.setScalar(k); this.gun.position.set(GRIP.pos[0] * k, GRIP.pos[1] * k, GRIP.pos[2] * k); this.gun.rotation.set(...GRIP.rot);
  }
  place(x, y, ang, sink = 0) { this.root.position.set(x, -sink, y); this.root.rotation.y = Math.PI / 2 - ang; }
  update(dt) {
    this.oneShot -= dt; this.phase += dt; this.flashT = (this.flashT || 0) - dt;
    if (this.flash) { this.flash.visible = this.flashT > 0; this.flash.rotation.z = this.phase * 37; }
    // The slide (or pump) kicks back as the gun fires.
    if (this.slide) this.slide.position.z = this.slideZ - clamp(this.flashT / 0.06, 0, 1) * (this.gunType === "shotgun" ? 2.2 : 1.3);
    if (this.mixer) { this.mixer.update(dt); if (this.hide) for (const b of this.hide) b.scale.setScalar(0.001); }
    else if (this.fall > 0) this.model.rotation.x = -Math.min(Math.PI / 2, this.fall * 3); // stand-in topples
    else this.model.position.y = Math.abs(Math.sin(this.phase * 9)) * 1.5 * Math.min(1, dt * 60);
  }
  dispose() { this.mixer?.stopAllAction(); this.root.removeFromParent(); }
}

// ---- Game state and rules ---------------------------------------------------------------------------------
const savedView = store.get("view", "top"); // older versions saved true for first person
const S = { phase: "loading", room: 1, score: 0, pitch: 0, view: savedView === true ? "first" : VIEWS.includes(savedView) ? savedView : "top", held: {}, aim: null, firing: false, ts: 0, newBest: false,
  // Two players take turns: player 1 plays a run, then player 2 (turn), and the higher score wins (scores).
  two: false, turn: 0, scores: [0, 0], pad: {} };
const thumb = { x: 0, y: 0 }; let upright = false; // the on-screen stick; a phone held upright turns the overhead view
const looking = () => S.view !== "top"; // first or third person: the mouse turns you and looks up and down
let walls = [], doors = [], foes = [], shots = [], throws = [], drops = [], parts = [], corpses = [], P = null, playerRig = null, viewRig = null;
let toSpawn = 0, maxLive = 0, spawnT = 0, banner = 0, dying = 0, burst = 0, nudge = 0, pulse = 0, moveX = 0, moveY = 0;

function solid(x, y) { for (const w of walls) if (x >= w.x && x <= w.x + w.w && y >= w.y && y <= w.y + w.h) return true; return false; }
// How tall whatever stands at (x, y) is: the outer walls reach the ceiling, crates are lower; 0 for open floor.
function wallH(x, y) { for (let i = 0; i < walls.length; i++) { const w = walls[i]; if (x >= w.x && x <= w.x + w.w && y >= w.y && y <= w.y + w.h) return i < 4 ? WALL_H : CRATE_H; } return 0; }
function clearLine(ax, ay, bx, by) { const n = Math.ceil(Math.hypot(bx - ax, by - ay) / 8); for (let i = 1; i < n; i++) if (solid(ax + (bx - ax) * i / n, ay + (by - ay) * i / n)) return false; return true; }
function push(o) {
  for (const w of walls) {
    const nx = clamp(o.x, w.x, w.x + w.w), ny = clamp(o.y, w.y, w.y + w.h), dx = o.x - nx, dy = o.y - ny, d = Math.hypot(dx, dy);
    if (d >= o.r) continue;
    if (d > 0) { o.x += dx / d * (o.r - d); o.y += dy / d * (o.r - d); continue; }
    const l = o.x - w.x, rt = w.x + w.w - o.x, t = o.y - w.y, b = w.y + w.h - o.y, m = Math.min(l, rt, t, b);
    if (m === l) o.x = w.x - o.r; else if (m === rt) o.x = w.x + w.w + o.r; else if (m === t) o.y = w.y - o.r; else o.y = w.y + w.h + o.r;
  }
}
function clearRoom() {
  for (const f of foes) f.rig?.dispose(); for (const c of corpses) c.rig.dispose(); playerRig?.dispose(); playerRig = null; viewRig?.dispose(); viewRig = null;
  for (const o of [...shots, ...throws, ...drops]) o.mesh?.removeFromParent();
  for (const c of [...roomGroup.children]) { c.removeFromParent(); c.geometry?.dispose(); }
}
function build() {
  clearRoom();
  const t = 14, r = seeded(S.room * 7919 + 101), rr = (a, b) => a + (b - a) * r();
  const near = (c, x, y, m) => x > c.x - m && x < c.x + c.w + m && y > c.y - m && y < c.y + c.h + m;
  walls = [{ x: 0, y: 0, w: W, h: t }, { x: 0, y: H - t, w: W, h: t }, { x: 0, y: 0, w: t, h: H }, { x: W - t, y: 0, w: t, h: H }];
  doors = [[50, 50], [W - 50, 50], [50, H - 50], [W - 50, H - 50], [W / 2, 46], [W / 2, H - 46], [46, H / 2], [W - 46, H / 2]].map(([x, y]) => ({ x, y }));
  const want = 6 + Math.min(S.room, 6);
  for (let tries = 0; walls.length < 4 + want && tries < 500; tries++) {
    const long = r() < 0.35; let w = long ? rr(110, 190) : rr(40, 100), h = long ? rr(26, 36) : rr(40, 96);
    if (r() < 0.5) [w, h] = [h, w];
    const c = { x: rr(t + 34, W - t - 34 - w), y: rr(t + 34, H - t - 34 - h), w, h };
    if (near(c, W / 2, H / 2, 110) || doors.some((d) => near(c, d.x, d.y, 64))) continue;
    if (walls.slice(4).some((o) => c.x < o.x + o.w + 46 && c.x + c.w + 46 > o.x && c.y < o.y + o.h + 46 && c.y + c.h + 46 > o.y)) continue;
    walls.push(c);
  }
  walls.forEach((w, i) => {
    const hgt = i < 4 ? WALL_H : CRATE_H, geo = new THREE.BoxGeometry(w.w, hgt, w.h), box = new THREE.Mesh(geo, i < 4 ? wallMat : crateMat);
    box.position.set(w.x + w.w / 2, hgt / 2, w.y + w.h / 2); box.castShadow = box.receiveShadow = true; roomGroup.add(box);
    if (i >= 4) { const edges = new THREE.LineSegments(new THREE.EdgesGeometry(geo), edgeMat); edges.position.copy(box.position); roomGroup.add(edges); }
  });
  paintFloor();
  foes = []; shots = []; throws = []; drops = []; parts = []; corpses = [];
  P = { x: W / 2, y: H / 2, r: 13, gun: "pistol", ammo: GUN.pistol.ammo, cd: 0, ang: -Math.PI / 2, alive: true, punch: 0 };
  playerRig = new Rig(true); if (assets.player) viewRig = new Rig(true, true);
  toSpawn = 3 + S.room * 2; maxLive = Math.min(2 + Math.floor(S.room / 2), 6); spawnT = 0.5;
  banner = dying = burst = nudge = S.ts = 0; S.firing = false;
}
function paintFloor() {
  fctx.fillStyle = "#181b28"; fctx.fillRect(0, 0, W, H);
  fctx.fillStyle = "rgba(255,255,255,0.05)"; for (let x = 16; x < W; x += 24) for (let y = 16; y < H; y += 24) fctx.fillRect(x, y, 2, 2);
  fctx.fillStyle = "rgba(255,255,255,0.05)"; for (const d of doors) { fctx.beginPath(); fctx.roundRect(d.x - 22, d.y - 22, 44, 44, 8); fctx.fill(); }
  floorTex.needsUpdate = true;
}
function stain(x, y, a, color) {
  fctx.fillStyle = "#" + color.getHexString();
  for (let i = 0; i < 9; i++) {
    const d = rand() * 46, j = (rand() - 0.5) * 26; fctx.globalAlpha = 0.2 + rand() * 0.25;
    fctx.beginPath(); fctx.arc(x + Math.cos(a) * d - Math.sin(a) * j, y + Math.sin(a) * d + Math.cos(a) * j, 3 + rand() * 10 * (1 - d / 60), 0, 7); fctx.fill();
  }
  fctx.globalAlpha = 1; floorTex.needsUpdate = true;
}
// The opening moment: two figures already aiming, their first rounds in the air.
function pose() {
  for (let i = 0; i < 2; i++) {
    const f = spawn(); if (!f) continue;
    f.born = 1; f.gun = "pistol"; f.rush = false; f.cd = 0.7; f.aiming = true;
    const a = Math.atan2(P.y - f.y, P.x - f.x), d = Math.hypot(P.x - f.x, P.y - f.y) * 0.32;
    fire(f.x + Math.cos(a) * d, f.y + Math.sin(a) * d, a, false, "pistol");
  }
}
function pickType() { const n = S.room, k = ["pistol", "pistol"]; if (n >= 2) k.push("shotgun"); if (n >= 3) k.push("rush", "rush"); if (n >= 4) k.push("smg"); if (n >= 6) k.push("shotgun", "smg", "rush"); return k[Math.floor(rand() * k.length)]; }
function spawn() {
  const ds = doors.filter((d) => Math.hypot(d.x - P.x, d.y - P.y) > 260 && !foes.some((f) => Math.hypot(f.x - d.x, f.y - d.y) < 44));
  if (!ds.length) return null;
  const d = ds[Math.floor(rand() * ds.length)], type = pickType();
  const f = { x: d.x, y: d.y, r: 14, rush: type === "rush", gun: type === "rush" ? null : type, cd: 1 + rand() * 1.2, stun: 0, born: 0, ang: Math.atan2(P.y - d.y, P.x - d.x), str: rand() < 0.5 ? 1 : -1, strT: 1 + rand() * 2, aiming: false, mvx: 0, mvy: 0 };
  f.rig = new Rig(false); foes.push(f); toSpawn--; return f;
}
// h is the height the rounds leave at, slope how far they climb (or drop) per unit flown across the floor.
function fire(x, y, a, mine, type, h = SHOT_H, slope = 0) {
  const G = GUN[type];
  for (let i = 0; i < G.n; i++) {
    const aa = a + (G.n > 1 ? (i / (G.n - 1) - 0.5) * G.spr : 0) + (rand() - 0.5) * (G.n > 1 ? 0.08 : G.spr * (mine ? 1 : 2)), v = mine ? G.v : G.ev;
    const sl = slope + (G.n > 1 ? (rand() - 0.5) * 0.06 : 0);
    shots.push({ x, y, h, vx: Math.cos(aa) * v, vy: Math.sin(aa) * v, vh: sl * v, mine, life: 3 });
  }
}
// What the centre of the screen is on, in first and third person: the first figure, crate, wall, floor or
// ceiling along the camera's line of sight. Third person starts past your own shoulder.
const aimDir = new THREE.Vector3();
function aimTarget() {
  const o = fpCam.position, d = fpCam.getWorldDirection(aimDir);
  let x = o.x, y = o.z, h = o.y, foe = null;
  for (let t = S.view === "third" ? TP.back * 0.85 : 4; t < 1600; t += 3) {
    x = o.x + d.x * t; y = o.z + d.z * t; h = o.y + d.y * t;
    if (h <= 0 || h >= WALL_H || wallH(x, y) > h) break;
    if (h < CHAR_H) { foe = foes.find((f) => !f.dead && f.born > 0.3 && Math.hypot(f.x - x, f.y - y) < f.r + 1); if (foe) break; }
  }
  return { x, y, h: clamp(h, 0, WALL_H), foe };
}
function puff(x, y, a, c, n, spd, cone) {
  for (let i = 0; i < n; i++) { const aa = a + (rand() - 0.5) * cone, s = spd * (0.3 + rand()); parts.push({ x, y, h: 22 + rand() * 12, vx: Math.cos(aa) * s, vy: Math.sin(aa) * s, vh: 40 + rand() * 90, life: 0.4 + rand() * 0.7, r: 1 + rand() * 2.2, c }); }
}
function shoot() {
  if (S.phase !== "playing" || !P.alive || banner || P.cd > 0) return;
  if (P.gun && P.ammo > 0) {
    const mx = P.x + Math.cos(P.ang) * 22, my = P.y + Math.sin(P.ang) * 22;
    if (looking()) {
      // Rounds fly to the point under the crosshair, up or down as well as across.
      const T = aimTarget(), h0 = S.view === "first" ? EYE - 7 : SHOT_H + 6, dist = Math.hypot(T.x - mx, T.y - my);
      fire(mx, my, dist > 8 ? Math.atan2(T.y - my, T.x - mx) : P.ang, true, P.gun, h0, dist > 8 ? clamp((T.h - h0) / dist, -2.5, 2.5) : 0);
    } else fire(mx, my, P.ang, true, P.gun);
    P.ammo--; P.cd = GUN[P.gun].rate; burst = 0.13; playerRig.hit("shoot", 0.22); playerRig.flashT = 0.06; kick = 1;
    if (viewRig) { viewRig.hit("shoot", 0.22); viewRig.flashT = 0.06; }
    if (S.view !== "first") puff(P.x + Math.cos(P.ang) * 24, P.y + Math.sin(P.ang) * 24, P.ang, HOT, 4, 160, 0.8);
  } else if (P.gun) throwGun(); else punch();
}
function throwGun() {
  if (S.phase !== "playing" || !P.gun || !P.alive || banner) return;
  throws.push({ x: P.x + Math.cos(P.ang) * 18, y: P.y + Math.sin(P.ang) * 18, vx: Math.cos(P.ang) * 640, vy: Math.sin(P.ang) * 640, type: P.gun, ammo: P.ammo, spin: P.ang, r: 10 });
  P.gun = null; P.ammo = 0; P.cd = 0.25; burst = 0.12; playerRig.hit("throw", 0.45); viewRig?.hit("throw", 0.45);
}
function punch() {
  P.punch = 0.18; P.cd = 0.35; burst = 0.14; playerRig.hit("punch", 0.45); viewRig?.hit("punch", 0.45);
  const hx = P.x + Math.cos(P.ang) * 24, hy = P.y + Math.sin(P.ang) * 24;
  for (const f of foes) if (!f.dead && Math.hypot(f.x - hx, f.y - hy) < f.r + 16) { if (f.stun > 0) kill(f, P.ang); else stun(f, 1.3, P.ang); }
}
function dropGun(f) { if (!f.gun) return; drops.push({ x: f.x, y: f.y, type: f.gun, ammo: Math.max(1, Math.ceil(GUN[f.gun].ammo * (0.4 + rand() * 0.4))), a: rand() * 7 }); f.gun = null; }
function stun(f, t, a) { f.stun = t; f.x += Math.cos(a) * 14; f.y += Math.sin(a) * 14; push(f); dropGun(f); f.rush = true; f.aiming = false; puff(f.x, f.y, a, HOT, 6, 120, 1.4); }
function kill(f, a) {
  if (f.dead) return; f.dead = true; S.score += 10; dropGun(f); puff(f.x, f.y, a, PINK, 18, 260, 1.6); stain(f.x, f.y, a, PINK);
  if (f.rig) { f.rig.setGun(null); f.rig.ring.visible = false; f.rig.root.rotation.y = Math.PI / 2 - (a + Math.PI); f.rig.play("death", true, 0.1); f.rig.fall = 0.001; corpses.push({ rig: f.rig, t: 0 }); f.rig = null; }
}
function killPlayer(a) {
  if (!P.alive || banner) return; P.alive = false; dying = 1.2;
  puff(P.x, P.y, a, ACCENT, 22, 260, 1.6); stain(P.x, P.y, a, ACCENT);
  playerRig.setGun(null); playerRig.ring.visible = false; playerRig.play("death", true, 0.1); playerRig.fall = 0.001;
}
function take(force) {
  for (const d of drops) {
    if (Math.hypot(d.x - P.x, d.y - P.y) > 24) continue;
    if (!P.gun) { P.gun = d.type; P.ammo = d.ammo; d.gone = true; break; }
    if (force) { const og = P.gun, oa = P.ammo; P.gun = d.type; P.ammo = d.ammo; if (oa > 0) { d.type = og; d.ammo = oa; d.mesh?.removeFromParent(); d.mesh = null; } else d.gone = true; break; }
  }
  for (const d of drops) if (d.gone) d.mesh?.removeFromParent();
  drops = drops.filter((d) => !d.gone);
}
function updateFoes(gd) {
  for (const f of foes) {
    f.born = Math.min(1, f.born + gd * 1.6); f.mvx = f.mvy = 0;
    if (f.stun > 0) { f.stun -= gd; continue; }
    const dx = P.x - f.x, dy = P.y - f.y, d = Math.hypot(dx, dy) || 1, ta = Math.atan2(dy, dx), see = P.alive && clearLine(f.x, f.y, P.x, P.y);
    f.ang += Math.atan2(Math.sin(ta - f.ang), Math.cos(ta - f.ang)) * Math.min(1, gd * 7);
    f.strT -= gd; if (f.strT < 0) { f.str *= -1; f.strT = 1 + rand() * 2; }
    const px = -dy / d * f.str, py = dx / d * f.str; let vx, vy, sp;
    if (!f.gun) { sp = 150; vx = dx / d + (see ? 0 : px * 0.7); vy = dy / d + (see ? 0 : py * 0.7); if (P.alive && f.born >= 1 && d < f.r + P.r + 2) killPlayer(ta); }
    else {
      sp = 85;
      if (!see || d > 340) { vx = dx / d + px * 0.4; vy = dy / d + py * 0.4; } else if (d < 170) { vx = -dx / d + px * 0.3; vy = -dy / d + py * 0.3; } else { vx = px; vy = py; }
      f.aiming = see && f.born >= 1; f.cd -= gd; if (!see) f.cd = Math.max(f.cd, 0.5);
      if (f.aiming && f.cd <= 0) { fire(f.x + Math.cos(ta) * 20, f.y + Math.sin(ta) * 20, ta, false, f.gun); f.cd = GUN[f.gun].ecd * (0.8 + rand() * 0.6); f.rig?.hit("shoot", 0.3); if (f.rig) f.rig.flashT = 0.08; }
    }
    f.mvx = vx * sp; f.mvy = vy * sp; f.x += vx * sp * gd; f.y += vy * sp * gd; push(f);
  }
  for (let i = 0; i < foes.length; i++) for (let j = i + 1; j < foes.length; j++) {
    const a = foes[i], b = foes[j], dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy) || 1, o = a.r + b.r - d;
    if (o > 0) { a.x -= dx / d * o / 2; a.y -= dy / d * o / 2; b.x += dx / d * o / 2; b.y += dy / d * o / 2; }
  }
}
function updateShots(gd) {
  for (const s of shots) {
    const steps = Math.max(1, Math.ceil(Math.hypot(s.vx, s.vy, s.vh) * gd / 6)), sx = s.vx * gd / steps, sy = s.vy * gd / steps, sh = s.vh * gd / steps; s.life -= gd;
    for (let k = 0; k < steps && !s.dead; k++) {
      s.x += sx; s.y += sy; s.h += sh;
      // A round stops at a wall, a crate it isn't flying over, the floor or the ceiling.
      if (wallH(s.x, s.y) > s.h || s.h <= 0.5 || s.h >= WALL_H) { s.dead = true; puff(s.x - sx, s.y - sy, Math.atan2(-sy, -sx), s.mine ? WHITE : HOT, 5, 120, 2); break; }
      if (s.mine) { for (const f of foes) if (!f.dead && f.born > 0.3 && s.h < CHAR_H + 2 && Math.hypot(f.x - s.x, f.y - s.y) < f.r + 3) { kill(f, Math.atan2(s.vy, s.vx)); s.dead = true; break; } }
      else if (P.alive && Math.hypot(P.x - s.x, P.y - s.y) < P.r + 2) { s.dead = true; killPlayer(Math.atan2(s.vy, s.vx)); }
    }
    if (s.life <= 0) s.dead = true;
  }
  // Your rounds knock theirs out of the air.
  for (const a of shots) if (a.mine && !a.dead) for (const b of shots) if (!b.mine && !b.dead && Math.abs(a.h - b.h) < 10 && Math.hypot(a.x - b.x, a.y - b.y) < 9) { a.dead = b.dead = true; puff(a.x, a.y, 0, HOT, 8, 140, 7); break; }
  for (const s of shots) if (s.dead) s.mesh?.removeFromParent();
  shots = shots.filter((s) => !s.dead); foes = foes.filter((f) => !f.dead);
}
function updateThrows(gd) {
  for (const t of throws) {
    const sp = Math.hypot(t.vx, t.vy); t.x += t.vx * gd; t.y += t.vy * gd; t.spin += gd * sp * 0.03;
    const fr = Math.pow(0.25, gd); t.vx *= fr; t.vy *= fr;
    if (solid(t.x, t.y)) { t.x -= t.vx * gd * 2; t.y -= t.vy * gd * 2; t.vx *= -0.4; t.vy *= -0.4; }
    if (sp > 200) for (const f of foes) if (!f.dead && Math.hypot(f.x - t.x, f.y - t.y) < f.r + t.r) { stun(f, 1.6, Math.atan2(t.vy, t.vx)); t.vx *= -0.3; t.vy *= -0.3; break; }
    if (sp < 40) { t.dead = true; t.mesh?.removeFromParent(); if (t.ammo > 0) drops.push({ x: t.x, y: t.y, type: t.type, ammo: t.ammo, a: t.spin }); else puff(t.x, t.y, 0, WHITE, 5, 60, 7); }
  }
  throws = throws.filter((t) => !t.dead);
}
let kick = 0;
function step(dt) {
  const k = S.held; let mx = 0, my = 0;
  pulse += dt;
  if (P.alive && !banner && looking()) {
    // First and third person: W/S or up/down walk, A/D strafe, left/right (or the mouse) turn. Turning only nudges time.
    const turn = (k.ArrowRight ? 1 : 0) - (k.ArrowLeft ? 1 : 0), fw = (k.w || k.ArrowUp ? 1 : 0) - (k.s || k.ArrowDown ? 1 : 0), st = (k.d ? 1 : 0) - (k.a ? 1 : 0);
    if (turn) { P.ang += turn * 2.6 * dt; nudge = Math.max(nudge, 0.18); }
    // A controller: the left stick walks and strafes, the right stick turns and looks up and down.
    const pad = S.pad, fwp = fw - thumb.y - (pad.ly || 0) + (pad.up ? 1 : 0) - (pad.down ? 1 : 0), stp = st + thumb.x + (pad.lx || 0) + (pad.right ? 1 : 0) - (pad.left ? 1 : 0);
    if (Math.abs(pad.rx || 0) > 0.2 || Math.abs(pad.ry || 0) > 0.2) { P.ang += (pad.rx || 0) * 2.8 * dt; S.pitch = clamp(S.pitch - (pad.ry || 0) * 1.6 * dt, -PITCH, PITCH); nudge = Math.max(nudge, 0.18); }
    mx = Math.cos(P.ang) * fwp - Math.sin(P.ang) * stp; my = Math.sin(P.ang) * fwp + Math.cos(P.ang) * stp;
  } else if (P.alive && !banner) {
    if (k.a || k.ArrowLeft) mx--; if (k.d || k.ArrowRight) mx++; if (k.w || k.ArrowUp) my--; if (k.s || k.ArrowDown) my++;
    // A controller: the left stick (or D-pad) moves; the right stick points you, the way the mouse aims.
    const pad = S.pad;
    mx += (pad.lx || 0) + (pad.right ? 1 : 0) - (pad.left ? 1 : 0); my += (pad.ly || 0) + (pad.down ? 1 : 0) - (pad.up ? 1 : 0);
    if (Math.hypot(pad.rx || 0, pad.ry || 0) > 0.35) { S.aim = null; const a = Math.atan2(pad.ry, pad.rx), da = Math.atan2(Math.sin(a - P.ang), Math.cos(a - P.ang)); P.ang = a; nudge = Math.min(0.18, nudge + Math.abs(da) * 0.08); }
    if (upright) { mx += thumb.y; my -= thumb.x; } else { mx += thumb.x; my += thumb.y; }
  }
  const ml = Math.hypot(mx, my), moving = ml > 0.15;
  moveX = moving ? mx / ml * 230 : 0; moveY = moving ? my / ml * 230 : 0;
  if (moving) { P.x += moveX * dt; P.y += moveY * dt; push(P); }
  const padAiming = Math.hypot(S.pad.rx || 0, S.pad.ry || 0) > 0.35;
  if (P.alive && !looking() && !padAiming) { if (S.aim) P.ang = Math.atan2(S.aim.y - P.y, S.aim.x - P.x); else if (moving) P.ang = Math.atan2(my, mx); }
  P.cd -= dt; P.punch -= dt; burst -= dt; nudge = Math.max(0, nudge - dt * 2.5); kick = Math.max(0, kick - dt * 6);
  if (S.firing && P.gun && P.ammo > 0 && P.cd <= 0) shoot();
  if (P.alive) take(false);
  // Time runs at full speed while you move (or just after you act) and almost stops when you stand still.
  const target = dying ? 0.1 : banner ? 0.5 : moving || burst > 0 ? 1 : Math.max(0.035, nudge);
  S.ts += (target - S.ts) * Math.min(1, dt * (target > S.ts ? 16 : 7));
  const gd = dt * S.ts;
  updateFoes(gd); updateShots(gd); updateThrows(gd);
  if (!dying && !banner) { spawnT -= gd; if (spawnT <= 0 && toSpawn > 0 && foes.length < maxLive) spawnT = spawn() ? 0.9 + rand() * 1.2 : 0.3; }
  for (const q of parts) { q.x += q.vx * gd; q.y += q.vy * gd; q.vh -= 320 * gd; q.h = Math.max(1, q.h + q.vh * gd); const f = Math.pow(0.04, gd); q.vx *= f; q.vy *= f; q.life -= gd; }
  parts = parts.filter((q) => q.life > 0);
  // Characters animate on the clock they live on: you in real time, everyone else in game time.
  playerRig.update(P.alive ? dt : gd); viewRig?.update(dt);
  for (const f of foes) f.rig?.update(gd);
  for (const c of corpses) { c.t += gd; c.rig.fall += gd; c.rig.update(gd); }
  for (const c of corpses) if (c.t > 2.4) { c.sink = (c.sink || 0) + gd * 30; if (c.sink > 60) { c.rig.dispose(); c.gone = true; } }
  corpses = corpses.filter((c) => !c.gone);
  if (dying) { dying -= dt; if (dying <= 0) { dying = 0; gameOver(); } return; }
  if (banner) { banner -= dt; if (banner <= 0) { S.room++; build(); } return; }
  if (toSpawn <= 0 && !foes.length) { banner = 1.5; S.score += 50 * S.room; }
}

// ---- Drawing ----------------------------------------------------------------------------------------------
const tmpM = new THREE.Matrix4(), tmpQ = new THREE.Quaternion(), tmpV = new THREE.Vector3(), tmpS = new THREE.Vector3(), UP = new THREE.Vector3(0, 1, 0);
const viewGun = new THREE.Group(); fpCam.add(viewGun);
const muzzleLight = new THREE.PointLight(0xffc27a, 0, 260, 1.6); muzzleLight.position.set(4, -2, -22); fpCam.add(muzzleLight);
let viewGunType;
function syncWorld() {
  playerRig.place(P.x, P.y, P.ang); playerRig.setGun(P.alive ? P.gun : null); playerRig.root.visible = S.view !== "first" || !P.alive;
  if (P.alive) playerRig.move(moveX, moveY, P.ang, 5);
  if (playerRig.root.visible) playerRig.aim(S.view === "third" ? S.pitch : 0);
  for (const f of foes) {
    const r = f.rig; if (!r) continue;
    r.place(f.x, f.y, f.ang, CHAR_H * (1 - f.born) * 0.9); r.setGun(f.gun);
    if (f.stun > 0) r.play(assets.clips.stunned ? "stunned" : "idle"); else if (f.rush) { if (r.oneShot <= 0) r.play(assets.clips.rush ? "rush" : "run"); } else r.move(f.mvx, f.mvy, f.ang, 20);
    r.aim(0);
  }
  for (const c of corpses) c.rig.root.position.y = -(c.sink || 0);
  // Rounds: a bright head with a fading trail along the way it flies.
  for (const s of shots) {
    if (!s.mesh) {
      const kind = s.mine ? "mine" : "hot", g = new THREE.Group(), head = new THREE.Mesh(headGeo, shotMats[kind]), trail = new THREE.Mesh(trailGeo, trailMats[kind]);
      head.scale.setScalar(s.mine ? 2 : 2.6); g.add(head, trail); g.userData.trail = trail; scene.add(g); s.mesh = g;
    }
    const v = Math.hypot(s.vx, s.vy, s.vh) || 1, L = Math.min(46, v * 0.07), ux = s.vx / v, uy = s.vy / v, uh = s.vh / v, tr = s.mesh.userData.trail;
    s.mesh.position.set(s.x, s.h, s.y);
    tr.quaternion.setFromUnitVectors(UP, tmpV.set(ux, uh, uy)); tr.position.set(-ux * L / 2, -uh * L / 2, -uy * L / 2); tr.scale.set(s.mine ? 0.9 : 1.2, L, s.mine ? 0.9 : 1.2);
  }
  for (const t of throws) { if (!t.mesh) { t.mesh = gunMesh(t.type); scene.add(t.mesh); } t.mesh.position.set(t.x, 22, t.y); t.mesh.rotation.set(0, -t.spin, 0); }
  dropRingMat.opacity = 0.45 + 0.3 * Math.sin(pulse * 5);
  for (const d of drops) {
    if (!d.mesh) { const g = new THREE.Group(), gun = gunMesh(d.type), ring = new THREE.Mesh(ringGeo, dropRingMat); gun.rotation.set(0, d.a, Math.PI / 2); gun.position.y = 2; ring.rotation.x = -Math.PI / 2; ring.position.y = 0.6; g.add(gun, ring); scene.add(g); d.mesh = g; }
    d.mesh.position.set(d.x, 0, d.y);
  }
  parts3d.count = Math.min(parts.length, 600);
  for (let i = 0; i < parts3d.count; i++) {
    const q = parts[i]; tmpM.compose(tmpV.set(q.x, q.h, q.y), tmpQ.identity(), tmpS.setScalar(q.r * Math.min(1, q.life * 2.5)));
    parts3d.setMatrixAt(i, tmpM); parts3d.setColorAt(i, q.c);
  }
  parts3d.instanceMatrix.needsUpdate = true; if (parts3d.instanceColor) parts3d.instanceColor.needsUpdate = true;
  // Orange sight lines warn that a figure is about to fire.
  const pos = sightGeo.attributes.position.array; let n = 0;
  if (P.alive) for (const f of foes) if (f.aiming && f.gun && f.cd < 0.5 && f.stun <= 0 && n < 16) { pos.set([f.x, SHOT_H, f.y, P.x, SHOT_H, P.y], n * 6); n++; }
  sightGeo.setDrawRange(0, n * 2); sightGeo.attributes.position.needsUpdate = true; sights.computeLineDistances();
  // First person: your own arms hold the gun, moving with the shoot, throw and punch motions. They bob as you
  // walk and ride back with each shot, and the muzzle flash lights the room for a moment.
  const sway = S.ts * Math.min(1, Math.hypot(moveX, moveY) / 230);
  if (viewRig) {
    viewRig.root.visible = S.view === "first" && P.alive; viewRig.setGun(P.alive ? P.gun : null);
    if (viewRig.root.visible) viewRig.aim(0);
    if (viewRig.oneShot <= 0) viewRig.play("idle");
    const e = viewRig.eye;
    viewRig.root.position.set(e.x + VIEW_ARMS.x + Math.cos(pulse * 4.5) * 0.35 * sway, -e.y + VIEW_ARMS.y - Math.abs(Math.sin(pulse * 9)) * 0.6 * sway, e.z + VIEW_ARMS.z + kick * 1.2);
    viewRig.root.rotation.set(kick * 0.05, Math.PI + VIEW_ARMS.yaw, 0);
  }
  // Without a Mixamo character the old floating gun stands in.
  const vt = S.view === "first" && P.alive && !viewRig ? P.gun : null;
  if (vt !== viewGunType) {
    viewGun.clear(); viewGunType = vt; viewGun.userData = {};
    if (vt) { const g = gunMesh(vt); g.rotation.y = Math.PI + 0.07; g.traverse((o) => { o.castShadow = false; }); viewGun.add(g); viewGun.userData = { slide: g.getObjectByName("slide"), flash: g.getObjectByName("flash"), z: g.getObjectByName("slide")?.position.z ?? 0 }; }
  }
  viewGun.scale.setScalar(vt === "shotgun" ? 0.5 : 0.6);
  viewGun.position.set(4.6 + Math.cos(pulse * 4.5) * 0.25 * sway, -5.2 + Math.abs(Math.sin(pulse * 9)) * -0.45 * sway - kick * 0.3, -12 + kick * 2.2);
  viewGun.rotation.set(kick * 0.22, 0, Math.sin(pulse * 4.5) * 0.02 * sway);
  const vu = viewGun.userData;
  if (vu.slide) vu.slide.position.z = vu.z - Math.min(1, kick * 1.6) * (vt === "shotgun" ? 2.2 : 1.3);
  if (vu.flash) { vu.flash.visible = kick > 0.72; vu.flash.rotation.z = rand() * 6; vu.flash.scale.setScalar(0.8 + rand() * 0.5); }
  muzzleLight.intensity = S.view === "first" && kick > 0.6 ? 900 * (kick - 0.6) / 0.4 : 0;
}
function placeCameras() {
  const aspect = innerWidth / Math.max(1, innerHeight), tilt = 0.5, vf = THREE.MathUtils.degToRad(topCam.fov);
  // On a phone held upright the room is seen from its short side, so its length runs up the screen.
  upright = TOUCH && aspect < 0.85; const deep = upright ? W : H, across = upright ? H : W;
  const d = Math.max((deep * Math.cos(tilt) + WALL_H) / 2 / Math.tan(vf / 2), (across + 80) / 2 / (Math.tan(vf / 2) * aspect)) * (upright ? 1.03 : 1.12);
  scene.fog.near = looking() && P?.alive !== false ? 1100 : Math.max(1100, d - 250); scene.fog.far = scene.fog.near + 1500; // the overhead view stands further back on a narrow screen
  topCam.aspect = aspect; topCam.updateProjectionMatrix();
  if (upright) { topCam.position.set(W / 2 + d * Math.sin(tilt), d * Math.cos(tilt), H / 2); topCam.lookAt(W / 2 + 12, 0, H / 2); }
  else { topCam.position.set(W / 2, d * Math.cos(tilt), H / 2 + d * Math.sin(tilt)); topCam.lookAt(W / 2, 0, H / 2 + 12); }
  fpCam.aspect = aspect; fpCam.updateProjectionMatrix();
  if (!P) return;
  const cp = Math.cos(S.pitch), fx = Math.cos(P.ang) * cp, fh = Math.sin(S.pitch), fz = Math.sin(P.ang) * cp;
  if (S.view === "third") {
    // Over the right shoulder, swinging up behind you as you look down and low as you look up. It stays inside
    // the room and above any crate it passes over.
    const px = P.x - Math.sin(P.ang) * TP.side, pz = P.y + Math.cos(P.ang) * TP.side;
    let x = px - fx * TP.back, h = TP.height - fh * TP.back, z = pz - fz * TP.back;
    x = clamp(x, 18, W - 18); z = clamp(z, 18, H - 18); h = clamp(Math.max(h, wallH(x, z) + 6), 6, WALL_H - 6);
    fpCam.position.set(x, h, z);
    fpCam.lookAt(x + fx, h + fh, z + fz);
  } else { fpCam.position.set(P.x, EYE, P.y); fpCam.lookAt(P.x + fx, EYE + fh, P.y + fz); }
}
function crossLines(g, x, y, gap, arm) {
  g.beginPath(); g.moveTo(x - arm, y); g.lineTo(x - gap, y); g.moveTo(x + gap, y); g.lineTo(x + arm, y);
  g.moveTo(x, y - arm); g.lineTo(x, y - gap); g.moveTo(x, y + gap); g.lineTo(x, y + arm); g.stroke();
}
function drawOverlay() {
  const w = innerWidth, h = innerHeight, dpr = Math.min(window.devicePixelRatio || 1, 2);
  if (ui.width !== Math.round(w * dpr) || ui.height !== Math.round(h * dpr)) { ui.width = Math.round(w * dpr); ui.height = Math.round(h * dpr); }
  const g = uctx; g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, w, h);
  if (!P || S.phase === "loading") return;
  if (S.ts < 0.98) { g.fillStyle = `rgba(90,140,255,${(1 - S.ts) * 0.07})`; g.fillRect(0, 0, w, h); }
  if (!P.alive) { g.fillStyle = "rgba(255,77,141,0.22)"; g.fillRect(0, 0, w, h); }
  if (!looking()) return;
  const A = "#" + ACCENT.getHexString(), cx = w / 2, cy = h / 2;
  if (P.alive) {
    // The crosshair stays in the middle of the screen, where the mouse points you: rounds fly to whatever it
    // is on. It turns pink and closes in when that is a figure.
    const onFoe = !!aimTarget().foe, C = onFoe ? "#ff4d8d" : A, gap = onFoe ? 3 : 5, arm = onFoe ? 11 : 14;
    g.lineWidth = 4; g.strokeStyle = "rgba(0,0,0,0.45)"; crossLines(g, cx, cy, gap, arm);
    g.lineWidth = 2; g.strokeStyle = C; crossLines(g, cx, cy, gap, arm);
    g.fillStyle = C; g.beginPath(); g.arc(cx, cy, 1.6, 0, 7); g.fill();
    // Arrows on the edge for figures about to fire from outside the view.
    const half = THREE.MathUtils.degToRad(fpCam.fov) / 2 * fpCam.aspect;
    for (const f of foes) {
      if (!f.aiming || !f.gun || f.cd > 0.8 || f.stun > 0) continue;
      const dx = f.x - P.x, dy = f.y - P.y, rel = Math.atan2(-dx * Math.sin(P.ang) + dy * Math.cos(P.ang), dx * Math.cos(P.ang) + dy * Math.sin(P.ang));
      if (Math.abs(rel) < half) continue;
      const side = rel > 0 ? 1 : -1, x = side > 0 ? w - 24 : 24;
      g.fillStyle = `rgba(255,132,90,${clamp(1.1 - f.cd, 0.3, 1)})`; g.beginPath(); g.moveTo(x + side * 12, cy); g.lineTo(x - side * 6, cy - 16); g.lineTo(x - side * 6, cy + 16); g.closePath(); g.fill();
    }
  }
  // Minimap.
  const k = Math.min(0.2, w / 5 / W), mw = W * k, mh = H * k, x0 = 18, y0 = TOUCH ? 74 : h - 18 - mh; // clear of the thumb stick
  g.fillStyle = "rgba(10,12,20,0.65)"; g.beginPath(); g.roundRect(x0 - 4, y0 - 4, mw + 8, mh + 8, 8); g.fill();
  g.fillStyle = "#4a5380"; for (const wl of walls) g.fillRect(x0 + wl.x * k, y0 + wl.y * k, Math.max(1, wl.w * k), Math.max(1, wl.h * k));
  g.fillStyle = A + "40"; g.beginPath(); g.moveTo(x0 + P.x * k, y0 + P.y * k); g.arc(x0 + P.x * k, y0 + P.y * k, 40, P.ang - 0.6, P.ang + 0.6); g.closePath(); g.fill();
  for (const s of shots) { g.fillStyle = s.mine ? "#fff" : "#ff845a"; g.fillRect(x0 + s.x * k - 1, y0 + s.y * k - 1, 2, 2); }
  g.fillStyle = "#ff4d8d"; for (const f of foes) { g.beginPath(); g.arc(x0 + f.x * k, y0 + f.y * k, 3, 0, 7); g.fill(); }
  if (P.alive) { g.fillStyle = A; g.beginPath(); g.arc(x0 + P.x * k, y0 + P.y * k, 3.5, 0, 7); g.fill(); }
}
const $ = (id) => document.getElementById(id);
let hudKey = "";
function drawHud() {
  const show = S.phase !== "loading"; $("hud").hidden = !show; if (!show) return;
  const key = [S.score, S.room, toSpawn + foes.length, P.gun, P.ammo].join("|");
  if (key !== hudKey) { hudKey = key; $("score").textContent = S.score.toLocaleString("en-US"); $("mid").textContent = `Room ${S.room}   ·   ${toSpawn + foes.length} left`; $("gun").textContent = P.gun ? `${GUN[P.gun].name}  ${P.ammo}` : "Fists"; }
  $("flow").firstElementChild.style.width = Math.round(clamp(S.ts, 0.03, 1) * 100) + "%";
  $("banner").hidden = !(banner > 0); if (banner > 0) $("banner-title").textContent = `Room ${S.room} cleared`;
}

// ---- Phases -----------------------------------------------------------------------------------------------
function showCard(title, line, hint, button) {
  $("card").hidden = false; $("card-title").textContent = title; $("card-line").textContent = line; $("card-hint").textContent = hint || "";
  $("card-keys").hidden = S.phase !== "ready"; $("card-touch").hidden = S.phase !== "ready";
  $("card-button").hidden = !button; if (button) $("card-button").textContent = button;
  $("card").classList.toggle("new-best", S.phase === "over" && S.newBest);
}
function start() {
  // Taking turns: after player 1's run comes player 2's; after that a new match starts with player 1.
  if (S.two && S.scores.waiting) { S.turn = 1; S.scores.waiting = false; }
  else if (S.two) { S.turn = 0; S.scores = [0, 0]; }
  S.score = 0; S.newBest = false; S.room = 1; build(); pose(); S.phase = "playing"; $("card").hidden = true; canvas.focus(); lockMouse();
}
/** Turns two players (taking turns) on or off on the start screen: Ⓐ on a second controller, or 2 and 1 on the keyboard. */
function setTwo(on) {
  if (S.two === on || S.phase !== "ready") return;
  S.two = on; S.turn = 0; S.scores = [0, 0];
  $("card-hint").textContent = on ? "2 players, taking turns: player 1 plays a run, then player 2 · 1 for one player" : best > 0 ? `Best ${best.toLocaleString("en-US")}` : "";
}
function pause() { if (S.phase !== "playing") return; S.phase = "paused"; S.held = {}; S.firing = S.padFiring = false; showCard("Paused", TOUCH ? "" : "Press P, Ⓐ or click Resume", "", "Resume"); }
function resume() { if (S.phase !== "paused") return; S.phase = "playing"; $("card").hidden = true; canvas.focus(); lockMouse(); }
function gameOver() {
  if (S.two) {
    // Taking turns: after player 1's run it is player 2's go; after player 2's, the higher score wins.
    S.phase = "over"; S.newBest = false; S.scores[S.turn] = S.score;
    if (document.pointerLockElement) document.exitPointerLock();
    const fmt = (n) => n.toLocaleString("en-US");
    if (S.turn === 0) { S.scores.waiting = true; showCard("Player 2's turn", `Player 1 scored ${fmt(S.score)}   ·   Room ${S.room}`, "Player 2: press Space or Ⓐ to play", "Play"); return; }
    const [a, b] = S.scores;
    showCard(a === b ? "A tie" : a > b ? "Player 1 wins" : "Player 2 wins", `Player 1  ${fmt(a)}   ·   Player 2  ${fmt(b)}`, "Press Space or Ⓐ to play again", "Play again");
    return;
  }
  S.phase = "over"; S.newBest = S.score > best; if (S.newBest) { best = S.score; store.set("best", best); }
  tell({ type: "score", game: "Still Life", score: S.score });
  if (document.pointerLockElement) document.exitPointerLock();
  showCard("Shot down", `${S.newBest ? "New best!   ·   " : ""}Score ${S.score.toLocaleString("en-US")}   ·   Room ${S.room}   ·   Best ${best.toLocaleString("en-US")}`, "Press Space to play again", "Play again");
}
// V (or the View button) steps overhead -> first person -> third person. The two close-up views lock the mouse
// to the game so it can turn you; Esc or P frees it.
function lockMouse() { if (!TOUCH && looking() && S.phase === "playing" && document.pointerLockElement !== canvas) try { canvas.requestPointerLock?.()?.catch?.(() => {}); } catch { /* not allowed now */ } }
function toggleView() {
  S.view = VIEWS[(VIEWS.indexOf(S.view) + 1) % VIEWS.length]; store.set("view", S.view); tell({ type: "view", view: S.view, firstPerson: S.view === "first" });
  if (!looking() && document.pointerLockElement) document.exitPointerLock(); else lockMouse();
}
$("card-button").addEventListener("click", () => { if (S.phase === "paused") resume(); else if (S.phase === "ready" || S.phase === "over") start(); });

// ---- Input ------------------------------------------------------------------------------------------------
const MOVE_KEYS = new Set(["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", " "]);
addEventListener("keydown", (e) => {
  const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
  if (MOVE_KEYS.has(e.key)) e.preventDefault();
  if (key === "Escape") { tell({ type: "back" }); return; }
  if (S.phase === "loading" || e.repeat) return;
  if (key === "v") { toggleView(); return; }
  if (S.phase === "ready" && (key === "1" || key === "2")) { setTwo(key === "2"); return; }
  if (S.phase === "ready" || S.phase === "over") { if (key === " " || key === "Enter") start(); return; }
  if (key === "p" || (S.phase === "paused" && (key === " " || key === "Enter"))) { if (S.phase === "paused") resume(); else pause(); return; }
  if (S.phase !== "playing") return;
  S.held[key] = true;
  if (key === "e") take(true); else if (key === "q") throwGun(); else if (key === " ") shoot();
});
addEventListener("keyup", (e) => { S.held[e.key.length === 1 ? e.key.toLowerCase() : e.key] = false; });
addEventListener("blur", () => pause());
document.addEventListener("visibilitychange", () => { if (document.hidden) pause(); });
addEventListener("message", (e) => { if (e.data?.type === "pause") pause(); });
const ray = new THREE.Raycaster(), aimPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -SHOT_H), ndc = new THREE.Vector2(), hitPoint = new THREE.Vector3();
function aimAt(clientX, clientY) {
  const r = canvas.getBoundingClientRect(); ndc.set((clientX - r.left) / r.width * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1);
  ray.setFromCamera(ndc, topCam); if (!ray.ray.intersectPlane(aimPlane, hitPoint)) return null;
  return { x: hitPoint.x, y: hitPoint.z };
}
const lookFinger = { id: null, x: 0, y: 0 };
canvas.addEventListener("contextmenu", (e) => e.preventDefault());
canvas.addEventListener("pointermove", (e) => {
  if (S.phase !== "playing" || !P) return;
  if (looking()) {
    let dx = e.movementX || 0, dy = e.movementY || 0; if (e.pointerType !== "mouse") { if (lookFinger.id !== e.pointerId) return; dx = e.clientX - lookFinger.x; dy = e.clientY - lookFinger.y; lookFinger.x = e.clientX; lookFinger.y = e.clientY; } if ((!dx && !dy) || !P.alive || banner) return;
    // Mouse moves turn you even before the pointer is locked (the first click locks it).
    // Turning and looking up or down only nudge time forward. The crosshair stays in the middle and rounds
    // fly to whatever it is on.
    const k = e.pointerType === "mouse" ? 0.0032 : 0.008;
    P.ang += dx * k * (e.pointerType === "mouse" ? 1 : 0.8); S.pitch = clamp(S.pitch - dy * k, -PITCH, PITCH); nudge = Math.min(0.18, nudge + Math.hypot(dx, dy) * 0.004); return;
  }
  if (e.pointerType === "mouse") { const a = aimAt(e.clientX, e.clientY); if (!a) return; if (S.aim) nudge = Math.min(0.18, nudge + Math.hypot(a.x - S.aim.x, a.y - S.aim.y) * 0.0015); S.aim = a; return; }
});
canvas.addEventListener("pointerdown", (e) => {
  canvas.focus();
  if (S.phase === "ready" || S.phase === "over") { if (e.pointerType !== "mouse") start(); return; }
  if (S.phase === "paused") { resume(); return; }
  if (S.phase !== "playing") return;
  if (e.pointerType === "mouse") {
    lockMouse();
    if (!looking()) S.aim = aimAt(e.clientX, e.clientY) || S.aim;
    if (e.button === 2) throwGun(); else if (e.button === 0) { S.firing = true; shoot(); }
    return;
  }
  try { canvas.setPointerCapture(e.pointerId); } catch { /* ignore */ }
  if (looking()) { Object.assign(lookFinger, { id: e.pointerId, x: e.clientX, y: e.clientY }); return; } // turns you; Fire shoots
  { const a = aimAt(e.clientX, e.clientY); if (a) { S.aim = null; P.ang = Math.atan2(a.y - P.y, a.x - P.x); } }
  shoot();
});
const release = (e) => { if (e.pointerType === "mouse") S.firing = false; if (lookFinger.id === e.pointerId) lookFinger.id = null; };
canvas.addEventListener("pointerup", release); canvas.addEventListener("pointercancel", release);
document.addEventListener("pointerlockchange", () => { if (document.pointerLockElement !== canvas && looking() && S.phase === "playing") pause(); });
touchControls({
  phase: () => S.phase === "playing" ? "play" : S.phase === "ready" ? "ready" : "", pause, back: () => tell({ type: "back" }), two: { on: () => S.two, set: setTwo }, wide: true,
  help: [["Left thumb", "Move. Time moves when you do"], ["Tap", "Shoot where you tap"], ["Throw", "Throw your gun: it stuns and disarms"], ["Swap", "Take a gun from the floor"], ["View", "Overhead, or close up: drag to look, Fire to shoot"]],
  stick: (x, y) => { thumb.x = x; thumb.y = y; },
  buttons: [
    { label: "Fire", at: [16, 22], size: 84, show: looking, down: () => { S.firing = true; shoot(); }, up: () => { S.firing = false; } },
    { label: "Throw", at: [112, 14], size: 64, down: throwGun }, { label: "Swap", at: [112, 88], size: 56, down: () => take(true) }, { label: "View", at: [26, 118], size: 60, down: toggleView }],
});

// Controllers: left stick moves, right stick aims (overhead) or turns and looks (close-up views), Ⓐ or a right
// bumper or trigger fires (hold to keep firing), Ⓑ or a left bumper or trigger throws the gun, Ⓧ or Ⓨ swaps for a
// dropped gun, ⋯ (Select) changes the view, Start pauses. Taking turns, each player uses their own controller.
const pads = createPads(2);
const FIRE = ["a", "r1", "r2"], THROW = ["b", "l1", "l2"];
function pollPads() {
  const states = pads();
  if (S.phase === "ready") {
    if (states[1].pressed("a") || states[1].pressed("start")) { setTwo(true); return; }
    if (states[1].pressed("b")) { setTwo(false); return; }
  }
  // Whose controller plays: player 2's on their turn (if there is a second one), otherwise the first.
  const s = S.two && S.turn === 1 && states[1].connected ? states[1] : states[S.two && S.phase === "over" && S.scores.waiting && states[1].connected ? 1 : 0], p = s.pressed;
  S.pad = S.phase === "playing" ? s.held : {};
  if (S.phase === "loading") return;
  if (S.phase === "ready" || S.phase === "over") { if (p("a") || p("start")) start(); else if (p("b")) tell({ type: "back" }); return; }
  if (S.phase === "paused") { if (p("a") || p("start")) resume(); else if (p("b")) tell({ type: "back" }); return; }
  if (p("start")) { pause(); return; }
  if (p("select")) toggleView();
  if (FIRE.some(p)) { S.firing = S.padFiring = true; shoot(); }
  else if (S.padFiring && !FIRE.some((b) => s.held[b])) S.firing = S.padFiring = false;
  if (THROW.some(p)) throwGun();
  if (p("x") || p("y")) take(true);
}

// ---- Loop -------------------------------------------------------------------------------------------------
let last = performance.now();
function frame(now) {
  requestAnimationFrame(frame);
  const dt = Math.min(0.05, (now - last) / 1000); last = now;
  pollPads();
  if (S.phase === "playing") step(dt);
  if (P) { syncWorld(); placeCameras(); }
  renderer.setSize(innerWidth, innerHeight, false);
  renderer.render(scene, S.phase !== "loading" && (S.view === "third" || (S.view === "first" && P?.alive !== false)) ? fpCam : topCam);
  drawOverlay(); drawHud();
}
showCard("Still Life", "Loading characters…", "");
requestAnimationFrame(frame);
await loadAssets((done, total) => { $("card-line").textContent = `Loading characters… ${done} of ${total}`; });
build(); pose();
S.phase = "ready";
showCard("Still Life", "Time moves when you move.", (best > 0 ? `Best ${best.toLocaleString("en-US")} · ` : "") + "2 players take turns: Ⓐ on a second controller, or press 2", "Start");
tell({ type: "ready", models: { player: !!assets.player, enemy: !!assets.enemy }, motions: Object.keys(assets.clips) });
