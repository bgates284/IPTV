// Crowds of animated people that an ordinary PC can draw. A character is thinned out to a few thousand triangles,
// its textures become vertex colours, and each motion is baked into a texture holding every vertex's place in every
// frame. One instanced draw call then shows the whole crowd, each person at their own point in their own motion.
import * as THREE from "three";

const plainName = (n) => n.replace(/^mixamorig\d*[:_]?/, "");
const WIDTH = 1024; // of the baked textures

/** Renames Mixamo's bones so every motion fits every character. */
export function tidy(fbx) { fbx.traverse((o) => { if (o.isBone) o.name = plainName(o.name); if (o.isMesh) o.frustumCulled = false; }); return fbx; }
/** A motion on the spot (the game does the travelling), fitted to one character's build. */
export function fitClip(source, root) {
  const clip = source.clone(), hipY = root.getObjectByName("Hips").position.y;
  for (const t of clip.tracks) {
    const i = t.name.lastIndexOf("."), node = plainName(t.name.slice(0, i)), prop = t.name.slice(i + 1); t.name = node + "." + prop;
    if (node === "Hips" && prop === "position") {
      const v = t.values = Float32Array.from(t.values), k = hipY / Math.max(1, clip.name === "death" ? v[1] : average(v));
      for (let j = 0; j < v.length; j += 3) { v[j + 1] *= k; if (clip.name === "death") { v[j] = (v[j] - v[0]) * k; v[j + 2] *= k; } else v[j] = v[j + 2] = 0; }
    }
  }
  clip.tracks = clip.tracks.filter((t) => root.getObjectByName(t.name.slice(0, t.name.lastIndexOf(".")))); // some motions carry another character's extra bones
  return clip;
}
const average = (v) => { let s = 0; for (let j = 1; j < v.length; j += 3) s += v[j]; return s / (v.length / 3); };

/** Turns a limb so that it points along `dir` (world space). */
export function aim(root, bone, child, dir) {
  const b = root.getObjectByName(bone), c = root.getObjectByName(child); if (!b || !c) return;
  root.updateMatrixWorld(true);
  const from = c.getWorldPosition(new THREE.Vector3()).sub(b.getWorldPosition(new THREE.Vector3())).normalize();
  const turn = new THREE.Quaternion().setFromUnitVectors(from, dir.clone().normalize()), parent = b.parent.getWorldQuaternion(new THREE.Quaternion()), world = b.getWorldQuaternion(new THREE.Quaternion());
  b.quaternion.copy(parent.invert().multiply(turn.multiply(world)));
}

function sampler(material) { // reads a material's colour at a texture coordinate, in linear light
  const base = material.color ?? new THREE.Color(1, 1, 1), img = material.map?.image;
  if (!img?.width) return () => base;
  const n = 512, c = document.createElement("canvas"); c.width = c.height = n;
  const g = c.getContext("2d", { willReadFrequently: true }); g.drawImage(img, 0, 0, n, n);
  const d = g.getImageData(0, 0, n, n).data, out = new THREE.Color(), flip = material.map.flipY;
  return (u, v) => {
    const x = Math.floor((u - Math.floor(u)) * n) % n, y0 = Math.floor((v - Math.floor(v)) * n) % n, i = ((flip ? n - 1 - y0 : y0) * n + x) * 4;
    return out.setRGB(d[i] / 255, d[i + 1] / 255, d[i + 2] / 255, THREE.SRGBColorSpace);
  };
}

/**
 * Bakes a character. motions: { name: { clip, frames, loop, pose(root) } }. Returns { geometry, positions, normals,
 * motions: { name: { start, frames, length, loop } }, hand: [Vector3 per frame] }, `height` units tall, facing +z.
 */
export function bake(fbx, height, triangles, motions, shade = (c) => c) {
  const root = new THREE.Group(); root.add(fbx); root.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(fbx, true); fbx.scale.multiplyScalar(height / (box.max.y - box.min.y)); root.updateMatrixWorld(true);
  // Every corner of every triangle, as it stands.
  const parts = [], P = [], N = [], C = [], from = []; const v = new THREE.Vector3(), n = new THREE.Vector3();
  fbx.traverse((o) => { if (o.isMesh) parts.push(o); });
  parts.forEach((mesh, part) => {
    const g = mesh.geometry, uv = g.attributes.uv, count = g.index ? g.index.count : g.attributes.position.count, mats = [].concat(mesh.material).map(sampler);
    const groups = g.groups.length ? g.groups : [{ start: 0, count, materialIndex: 0 }];
    for (const group of groups) for (let k = group.start; k < Math.min(count, group.start + group.count); k++) {
      const i = g.index ? g.index.getX(k) : k;
      mesh.getVertexPosition(i, v); v.applyMatrix4(mesh.matrixWorld); P.push(v.x, v.y, v.z);
      n.fromBufferAttribute(g.attributes.normal, i); N.push(n.x, n.y, n.z);
      const c = shade((mats[group.materialIndex ?? 0] ?? mats[0])(uv ? uv.getX(i) : 0, uv ? uv.getY(i) : 0), v.y / height, v); C.push(c.r, c.g, c.b); from.push(part, i);
    }
  });
  // Thin it out: corners in the same small cell become one; triangles that collapse go.
  const corners = P.length / 3;
  function cluster(cell) {
    const ids = new Map(), of = new Int32Array(corners); let next = 0;
    for (let i = 0; i < corners; i++) {
      const key = (Math.round(P[i * 3] / cell) + 512) * 1048576 + (Math.round(P[i * 3 + 1] / cell) + 512) * 1024 + Math.round(P[i * 3 + 2] / cell) + 512;
      let id = ids.get(key); if (id === undefined) ids.set(key, id = next++); of[i] = id;
    }
    const index = [], seen = new Set();
    for (let i = 0; i < corners; i += 3) {
      const a = of[i], b = of[i + 1], c = of[i + 2]; if (a === b || b === c || a === c) continue;
      const s = Math.min(a, b, c), l = Math.max(a, b, c), key = `${s},${a + b + c - s - l},${l}`; if (seen.has(key)) continue; seen.add(key); index.push(a, b, c);
    }
    return { of, index, count: next };
  }
  let lo = height / 400, hi = height / 12, thin = null;
  for (let k = 0; k < 7; k++) { const cell = Math.sqrt(lo * hi); thin = cluster(cell); if (thin.index.length / 3 > triangles) lo = cell; else hi = cell; }
  const V = thin.count, sum = new Float32Array(V * 7), pick = new Int32Array(V).fill(-1), near = new Float32Array(V).fill(Infinity);
  for (let i = 0; i < corners; i++) { const q = thin.of[i] * 7; for (let k = 0; k < 3; k++) { sum[q + k] += P[i * 3 + k]; sum[q + 3 + k] += C[i * 3 + k]; } sum[q + 6]++; }
  for (let i = 0; i < corners; i++) { const id = thin.of[i], q = id * 7, w = sum[q + 6], d = Math.hypot(P[i * 3] - sum[q] / w, P[i * 3 + 1] - sum[q + 1] / w, P[i * 3 + 2] - sum[q + 2] / w); if (d < near[id]) { near[id] = d; pick[id] = i; } }
  const colour = new Float32Array(V * 3), vid = new Float32Array(V), rest = new Float32Array(V * 3), norm = new Float32Array(V * 3);
  for (let id = 0; id < V; id++) { vid[id] = id; for (let k = 0; k < 3; k++) { colour[id * 3 + k] = sum[id * 7 + 3 + k] / sum[id * 7 + 6]; rest[id * 3 + k] = P[pick[id] * 3 + k]; norm[id * 3 + k] = N[pick[id] * 3 + k]; } }
  // Pose it, frame by frame.
  const names = Object.keys(motions), frames = names.reduce((s, m) => s + motions[m].frames, 0), rows = Math.ceil(V * frames / WIDTH);
  const pos = new Float32Array(WIDTH * rows * 4), nor = new Float32Array(WIDTH * rows * 4), hand = [], out = {}, mixer = new THREE.AnimationMixer(fbx), tip = new THREE.Vector3();
  const handBone = fbx.getObjectByName("RightHand"); let f = 0;
  for (const name of names) {
    const m = motions[name]; mixer.stopAllAction(); const action = mixer.clipAction(m.clip); action.reset().play();
    out[name] = { start: f, frames: m.frames, length: m.clip.duration, loop: m.loop !== false };
    for (let k = 0; k < m.frames; k++, f++) {
      mixer.setTime(m.clip.duration * (m.loop !== false ? k / m.frames : Math.min(0.999, k / (m.frames - 1)))); m.pose?.(root); root.updateMatrixWorld(true);
      for (let id = 0; id < V; id++) {
        const src = pick[id], mesh = parts[from[src * 2]], i = from[src * 2 + 1], at = (f * V + id) * 4;
        v.fromBufferAttribute(mesh.geometry.attributes.position, i); tip.set(norm[id * 3], norm[id * 3 + 1], norm[id * 3 + 2]).add(v);
        if (mesh.isSkinnedMesh) { mesh.applyBoneTransform(i, v); mesh.applyBoneTransform(i, tip); }
        v.applyMatrix4(mesh.matrixWorld); tip.applyMatrix4(mesh.matrixWorld).sub(v).normalize();
        pos[at] = v.x; pos[at + 1] = v.y; pos[at + 2] = v.z; nor[at] = tip.x; nor[at + 1] = tip.y; nor[at + 2] = tip.z;
      }
      hand.push(handBone ? handBone.getWorldPosition(new THREE.Vector3()) : new THREE.Vector3(0, height * 0.7, 0.3));
    }
  }
  const texture = (data) => { const t = new THREE.DataTexture(data, WIDTH, rows, THREE.RGBAFormat, THREE.FloatType); t.needsUpdate = true; return t; };
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(rest, 3)); geometry.setAttribute("normal", new THREE.BufferAttribute(norm, 3));
  geometry.setAttribute("color", new THREE.BufferAttribute(colour, 3)); geometry.setAttribute("vid", new THREE.BufferAttribute(vid, 1)); geometry.setIndex(thin.index);
  return { geometry, positions: texture(pos), normals: texture(nor), vertices: V, triangles: thin.index.length / 3, motions: out, hand };
}

const HEAD = `attribute float vid; attribute vec4 anim; uniform highp sampler2D posTex; uniform highp sampler2D norTex; uniform float verts; varying float vFlash;
  vec3 baked(highp sampler2D t, float frame) { int i = int(frame * verts + vid + 0.5); return texelFetch(t, ivec2(i % ${WIDTH}, i / ${WIDTH}), 0).xyz; }
`;
/** Draws up to `max` people from a baked character. */
export class Crowd {
  constructor(baked, max, scene) {
    this.baked = baked; this.max = max; this.n = 0;
    const g = baked.geometry.clone(); this.anim = new THREE.InstancedBufferAttribute(new Float32Array(max * 4), 4).setUsage(THREE.DynamicDrawUsage); g.setAttribute("anim", this.anim);
    const patch = (material, normals) => {
      material.onBeforeCompile = (s) => {
        Object.assign(s.uniforms, { posTex: { value: baked.positions }, norTex: { value: baked.normals }, verts: { value: baked.vertices } });
        s.vertexShader = s.vertexShader.replace("#include <common>", "#include <common>\n" + HEAD)
          .replace("#include <begin_vertex>", "vec3 transformed = mix(baked(posTex, anim.x), baked(posTex, anim.y), anim.z); vFlash = anim.w;");
        if (normals) {
          s.vertexShader = s.vertexShader.replace("#include <beginnormal_vertex>", "vec3 objectNormal = normalize(mix(baked(norTex, anim.x), baked(norTex, anim.y), anim.z) + vec3(0.0, 0.0001, 0.0));");
          s.fragmentShader = s.fragmentShader.replace("#include <common>", "#include <common>\nvarying float vFlash;").replace("#include <emissivemap_fragment>", "totalEmissiveRadiance += vec3(1.0, 0.45, 0.2) * vFlash;");
        }
      };
      return material;
    };
    this.mesh = new THREE.InstancedMesh(g, patch(new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }), true), max);
    this.mesh.customDepthMaterial = patch(new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking }), false);
    this.mesh.setColorAt(0, new THREE.Color(1, 1, 1)); this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage); this.mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false; this.mesh.castShadow = true; this.mesh.count = 0; scene.add(this.mesh);
  }
  begin() { this.n = 0; }
  /** time is in seconds into the motion; returns the baked frame, for placing what is held. */
  add(matrix, motion, time, colour, flash = 0) {
    if (this.n >= this.max) return 0;
    const m = this.baked.motions[motion], at = m.loop ? ((time / m.length) % 1 + 1) % 1 * m.frames : Math.min(m.frames - 1.001, time / m.length * (m.frames - 1));
    const a = Math.floor(at) % m.frames, b = m.loop ? (a + 1) % m.frames : Math.min(m.frames - 1, a + 1), i = this.n++;
    this.mesh.setMatrixAt(i, matrix); this.mesh.setColorAt(i, colour); this.anim.setXYZW(i, m.start + a, m.start + b, at - Math.floor(at), flash);
    return m.start + a;
  }
  end() { this.mesh.count = this.n; this.mesh.instanceMatrix.needsUpdate = this.mesh.instanceColor.needsUpdate = this.anim.needsUpdate = true; }
}
