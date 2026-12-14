import * as THREE from './vendor/three.module.js';
import { OrbitControls } from './vendor/addons/controls/OrbitControls.js';
import { RoundedBoxGeometry } from './vendor/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from './vendor/addons/utils/BufferGeometryUtils.js';
import { RoomEnvironment } from './vendor/addons/environments/RoomEnvironment.js';

const STUD = 1;
const BRICK_H = 1.2;
const BODY_H = BRICK_H - 0.04;
const GAP = 0.045;
const STUD_R = 0.25;
const STUD_H = 0.16;
const FIELD_MIN = 4;
const FIELD_MAX = 64;
const FIELD_DEFAULT = 28;
const CUSTOM_MAX = 28;
let FIELD_X = FIELD_DEFAULT;
let FIELD_Y = FIELD_DEFAULT;
const GROUND_Y = -0.72;

const SHAPES = {
  '4x2': { w: 4, d: 2, label: '2×4' },
  '2x2': { w: 2, d: 2, label: '2×2' },
  '2x1': { w: 2, d: 1, label: '2×1' },
  '1x1': { w: 1, d: 1, label: '1×1' },
  '3x3': { w: 3, d: 3, label: '3×3' }
};

const COLORS = {
  red: 0xd01012,
  orange: 0xf57c1f,
  yellow: 0xf5c518,
  green: 0x2e9e4f,
  blue: 0x1b5bd6,
  teal: 0x00a6a6,
  purple: 0x7b3fe4,
  pink: 0xf06ea9,
  lime: 0xa5ca18,
  tan: 0xe4cd9e,
  white: 0xf4f6f8,
  black: 0x23262b
};
const COLOR_ORDER = ['red', 'orange', 'yellow', 'green', 'lime', 'teal', 'blue', 'purple', 'pink', 'white', 'tan', 'black'];

const STORE_KEY = 'lego-kindergarten-v1';

const canvas = document.getElementById('scene');
const raycaster = new THREE.Raycaster();
const pointer = new THREE.Vector2();
const activePointers = new Set();
let press = null;
let lastPointerEvent = null;
let tween = null;

let renderer;
let scene;
let camera;
let controls;
let worldGroup;
let sunLight;
let plateMesh;
let ghost;
let bricksGroup;
let brickList = [];
let bricks = [];
let brickSeq = 0;
let buildId = null;
let store = loadStore();
loadCustomShapes();

const occKeys = new Set();
const colLayers = new Map();
const meshById = new Map();
const geoCache = new Map();
const matCache = new Map();
const clouds = [];

const state = { shape: '4x2', color: 'red', rot: 0, tool: 'build' };
const past = [];
const future = [];

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

function normalizeField(x, y) {
  let fx = Math.round(Number(x));
  let fy = Math.round(Number(y));
  if (!Number.isFinite(fx)) fx = FIELD_DEFAULT;
  if (!Number.isFinite(fy)) fy = FIELD_DEFAULT;
  return { x: clamp(fx, FIELD_MIN, FIELD_MAX), y: clamp(fy, FIELD_MIN, FIELD_MAX) };
}

function ensureField(build) {
  const f = normalizeField(build && build.field ? build.field.x : undefined, build && build.field ? build.field.y : undefined);
  if (build) build.field = { x: f.x, y: f.y };
  return f;
}

function fitsField(b, fx, fy) {
  const [fw, fd] = dims(b.shape, b.rot);
  return b.i >= 0 && b.j >= 0 && b.i + fw <= fx && b.j + fd <= fy;
}

function loadStore() {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (!raw) return { version: 1, activeId: null, builds: {} };
    const data = JSON.parse(raw);
    if (!data || data.version !== 1 || !data.builds) return { version: 1, activeId: null, builds: {} };
    return data;
  } catch (err) {
    return { version: 1, activeId: null, builds: {} };
  }
}

let storageWarned = false;
function saveStore() {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(store));
  } catch (err) {
    if (!storageWarned) {
      storageWarned = true;
      toast('This browser blocked local storage. Builds will not persist.');
    }
  }
}

function uid() {
  return Math.random().toString(36).slice(2, 9) + Date.now().toString(36).slice(-4);
}

function findShape(w, d) {
  for (const key of Object.keys(SHAPES)) {
    const s = SHAPES[key];
    if ((s.w === w && s.d === d) || (s.w === d && s.d === w)) return key;
  }
  return null;
}

function registerCustomShape(w, d, key) {
  key = key || w + 'x' + d;
  if (!SHAPES[key]) SHAPES[key] = { w, d, label: w + '×' + d, custom: true };
  if (!Array.isArray(store.customShapes)) store.customShapes = [];
  const known = store.customShapes.some((s) => {
    if (!s) return false;
    const k = typeof s.key === 'string' ? s.key : s.w + 'x' + s.d;
    return k === key;
  });
  if (!known) store.customShapes.push({ key, w, d });
  return key;
}

function loadCustomShapes() {
  if (!Array.isArray(store.customShapes)) return;
  for (const item of store.customShapes) {
    if (!item || typeof item !== 'object') continue;
    const w = Number(item.w);
    const d = Number(item.d);
    if (!Number.isInteger(w) || !Number.isInteger(d)) continue;
    if (w < 1 || d < 1 || w > CUSTOM_MAX || d > CUSTOM_MAX) continue;
    const valid = typeof item.key === 'string' && /^\d+x\d+$/.test(item.key);
    const key = valid ? item.key : w + 'x' + d;
    SHAPES[key] = { w, d, label: w + '×' + d, custom: true };
  }
}

function addCustomShape(w, d) {
  if (!Number.isInteger(w) || !Number.isInteger(d) || w < 1 || d < 1 || w > CUSTOM_MAX || d > CUSTOM_MAX) {
    toast('Enter whole studs from 1 to ' + CUSTOM_MAX);
    return false;
  }
  const existing = findShape(w, d);
  if (existing) {
    toast(SHAPES[existing].label + ' already exists');
    return false;
  }
  const key = registerCustomShape(w, d);
  saveStore();
  state.shape = key;
  state.rot = 0;
  renderShapes();
  refreshGhostAtLast();
  toast('Added ' + SHAPES[key].label + ' piece');
  return true;
}

function registerShapesFromBricks(arr) {
  for (const raw of arr) {
    if (!raw || typeof raw !== 'object') continue;
    const shape = String(raw.shape || '');
    if (!shape || SHAPES[shape]) continue;
    const match = /^(\d+)x(\d+)$/.exec(shape);
    if (!match) continue;
    const w = Number(match[1]);
    const d = Number(match[2]);
    if (!Number.isInteger(w) || !Number.isInteger(d) || w < 1 || d < 1 || w > CUSTOM_MAX || d > CUSTOM_MAX) continue;
    registerCustomShape(w, d, shape);
  }
}

function currentBuild() {
  return store.builds[buildId] || null;
}

function uniqueName(base) {
  base = String(base || 'Build').trim() || 'Build';
  const names = new Set(Object.values(store.builds).map((b) => b.name));
  if (!names.has(base)) return base;
  let n = 2;
  while (names.has(base + ' ' + n)) n++;
  return base + ' ' + n;
}

function createBuild(name, bricksData = [], field) {
  const f = normalizeField(field && field.x, field && field.y);
  const build = { id: uid(), name: uniqueName(name), bricks: bricksData.slice(), field: f, createdAt: Date.now(), updatedAt: Date.now() };
  store.builds[build.id] = build;
  store.activeId = build.id;
  saveStore();
  return build;
}

function ensureBuild() {
  const ids = Object.keys(store.builds);
  if (store.activeId && store.builds[store.activeId]) {
    buildId = store.activeId;
  } else if (ids.length) {
    buildId = ids[0];
    store.activeId = buildId;
    saveStore();
  } else {
    const build = { id: uid(), name: 'First build', bricks: [], field: { x: FIELD_DEFAULT, y: FIELD_DEFAULT }, createdAt: Date.now(), updatedAt: Date.now() };
    store.builds[build.id] = build;
    store.activeId = build.id;
    buildId = build.id;
    saveStore();
  }
  ensureField(store.builds[buildId]);
}

function syncNameInput() {
  const build = currentBuild();
  const input = document.getElementById('buildName');
  if (build && input) input.value = build.name;
}

let saveTimer = 0;
function saveActiveSoon() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveActive, 300);
}

function saveActive() {
  const build = store.builds[buildId];
  if (!build) return;
  build.bricks = serializeBricks();
  build.updatedAt = Date.now();
  saveStore();
}

function dims(shape, rot) {
  const s = SHAPES[shape];
  return rot ? [s.d, s.w] : [s.w, s.d];
}

function inBounds(i, j, fw, fd) {
  return i >= 0 && j >= 0 && i + fw <= FIELD_X && j + fd <= FIELD_Y;
}

function cellOf(i, j) {
  return i + ',' + j;
}

function keyOf(i, j, l) {
  return i + ',' + j + ',' + l;
}

function worldCenter(i, j, fw, fd) {
  return [(i + fw / 2 - FIELD_X / 2) * STUD, (j + fd / 2 - FIELD_Y / 2) * STUD];
}

function topOf(cell) {
  const set = colLayers.get(cell);
  if (!set || !set.size) return 0;
  let top = 0;
  for (const l of set) if (l + 1 > top) top = l + 1;
  return top;
}

function layerFor(i, j, fw, fd) {
  let top = 0;
  for (let x = 0; x < fw; x++) {
    for (let z = 0; z < fd; z++) {
      const t = topOf(cellOf(i + x, j + z));
      if (t > top) top = t;
    }
  }
  return top;
}

function canOccupy(b) {
  const [fw, fd] = dims(b.shape, b.rot);
  for (let x = 0; x < fw; x++) {
    for (let z = 0; z < fd; z++) {
      if (occKeys.has(keyOf(b.i + x, b.j + z, b.layer))) return false;
    }
  }
  return true;
}

function computePlacement(px, pz) {
  const [fw, fd] = dims(state.shape, state.rot);
  const onPlate = Math.abs(px) <= (FIELD_X * STUD) / 2 + STUD * 0.5 && Math.abs(pz) <= (FIELD_Y * STUD) / 2 + STUD * 0.5;
  let i = Math.round(px / STUD + FIELD_X / 2 - fw / 2);
  let j = Math.round(pz / STUD + FIELD_Y / 2 - fd / 2);
  i = clamp(i, 0, FIELD_X - fw);
  j = clamp(j, 0, FIELD_Y - fd);
  const layer = layerFor(i, j, fw, fd);
  return { i, j, layer, fw, fd, valid: onPlate && layer <= 160 && i >= 0 && j >= 0 };
}

function brickGeometry(shape) {
  if (geoCache.has(shape)) return geoCache.get(shape);
  const { w, d } = SHAPES[shape];
  const parts = [];
  const body = new RoundedBoxGeometry(w * STUD - GAP * 2, BODY_H, d * STUD - GAP * 2, 3, 0.07);
  body.translate(0, BODY_H / 2, 0);
  if (body.index) {
    parts.push(body.toNonIndexed());
    body.dispose();
  } else {
    parts.push(body);
  }
  for (let x = 0; x < w; x++) {
    for (let z = 0; z < d; z++) {
      const stud = new THREE.CylinderGeometry(STUD_R, STUD_R * 0.98, STUD_H, 18, 1, false);
      stud.translate((x - (w - 1) / 2) * STUD, BODY_H + STUD_H / 2 - 0.02, (z - (d - 1) / 2) * STUD);
      if (stud.index) {
        parts.push(stud.toNonIndexed());
        stud.dispose();
      } else {
        parts.push(stud);
      }
    }
  }
  const merged = mergeGeometries(parts, false);
  merged.computeBoundingSphere();
  parts.forEach((g) => g.dispose());
  geoCache.set(shape, merged);
  return merged;
}

function brickMaterial(color) {
  if (matCache.has(color)) return matCache.get(color);
  const mat = new THREE.MeshPhysicalMaterial({
    color: COLORS[color],
    roughness: 0.36,
    metalness: 0,
    clearcoat: 1,
    clearcoatRoughness: 0.12,
    envMapIntensity: 0.55
  });
  matCache.set(color, mat);
  return mat;
}

function addBrick(b) {
  b.id = ++brickSeq;
  const [fw, fd] = dims(b.shape, b.rot);
  if (!inBounds(b.i, b.j, fw, fd)) return false;
  if (!canOccupy(b)) return false;
  for (let x = 0; x < fw; x++) {
    for (let z = 0; z < fd; z++) {
      const i = b.i + x;
      const j = b.j + z;
      occKeys.add(keyOf(i, j, b.layer));
      const cell = cellOf(i, j);
      let set = colLayers.get(cell);
      if (!set) {
        set = new Set();
        colLayers.set(cell, set);
      }
      set.add(b.layer);
    }
  }
  bricks.push(b);
  const mesh = new THREE.Mesh(brickGeometry(b.shape), brickMaterial(b.color));
  const [cx, cz] = worldCenter(b.i, b.j, fw, fd);
  mesh.position.set(cx, b.layer * BRICK_H + 0.01, cz);
  mesh.rotation.y = b.rot * Math.PI / 2;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.userData.brick = b;
  bricksGroup.add(mesh);
  brickList.push(mesh);
  meshById.set(b.id, mesh);
  return true;
}

function removeBrick(b) {
  const idx = bricks.indexOf(b);
  if (idx < 0) return;
  bricks.splice(idx, 1);
  const [fw, fd] = dims(b.shape, b.rot);
  for (let x = 0; x < fw; x++) {
    for (let z = 0; z < fd; z++) {
      const i = b.i + x;
      const j = b.j + z;
      const cell = cellOf(i, j);
      occKeys.delete(keyOf(i, j, b.layer));
      const set = colLayers.get(cell);
      if (set) {
        set.delete(b.layer);
        if (!set.size) colLayers.delete(cell);
      }
    }
  }
  const mesh = meshById.get(b.id);
  if (mesh) {
    bricksGroup.remove(mesh);
    meshById.delete(b.id);
    const mi = brickList.indexOf(mesh);
    if (mi >= 0) brickList.splice(mi, 1);
  }
}

function clearBricks() {
  for (const mesh of brickList) bricksGroup.remove(mesh);
  bricks = [];
  brickList = [];
  meshById.clear();
  occKeys.clear();
  colLayers.clear();
}

function serializeBricks() {
  return bricks.map((b) => ({ shape: b.shape, color: b.color, i: b.i, j: b.j, layer: b.layer, rot: b.rot }));
}

function normalizeBrick(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const shape = String(raw.shape || '');
  if (!SHAPES[shape]) return null;
  const color = String(raw.color || '');
  if (!COLORS[color]) return null;
  const rot = raw.rot ? 1 : 0;
  const [fw, fd] = dims(shape, rot);
  const i = Math.round(Number(raw.i));
  const j = Math.round(Number(raw.j));
  const layer = Math.round(Number(raw.layer));
  if (!Number.isFinite(i) || !Number.isFinite(j) || !Number.isFinite(layer)) return null;
  if (!inBounds(i, j, fw, fd)) return null;
  if (layer < 0 || layer > 160) return null;
  return { shape, color, i, j, layer, rot };
}

function loadBricks(data) {
  clearBricks();
  for (const raw of data || []) {
    const b = normalizeBrick(raw);
    if (b) addBrick(b);
  }
  updateStats();
}

function snapshot() {
  past.push(JSON.stringify(serializeBricks()));
  if (past.length > 80) past.shift();
  future.length = 0;
}

function restoreFrom(json) {
  loadBricks(JSON.parse(json));
  saveActiveSoon();
  refreshGhostAtLast();
}

function undo() {
  if (!past.length) {
    toast('Nothing to undo');
    return;
  }
  future.push(JSON.stringify(serializeBricks()));
  restoreFrom(past.pop());
}

function redo() {
  if (!future.length) {
    toast('Nothing to redo');
    return;
  }
  past.push(JSON.stringify(serializeBricks()));
  restoreFrom(future.pop());
}

function moveBuild(di, dj) {
  if (!bricks.length) {
    toast('Nothing to move yet');
    return;
  }
  for (const b of bricks) {
    const [fw, fd] = dims(b.shape, b.rot);
    const ni = b.i + di;
    const nj = b.j + dj;
    if (ni < 0 || nj < 0 || ni + fw > FIELD_X || nj + fd > FIELD_Y) {
      toast('No room to move that way');
      return;
    }
  }
  snapshot();
  const data = bricks.map((b) => ({ shape: b.shape, color: b.color, i: b.i + di, j: b.j + dj, layer: b.layer, rot: b.rot }));
  loadBricks(data);
  saveActiveSoon();
  refreshGhostAtLast();
}

function historyReset() {
  past.length = 0;
  future.length = 0;
}

function createSky() {
  const geo = new THREE.SphereGeometry(190, 32, 20);
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    vertexShader: 'varying vec3 vPos; void main(){ vPos = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: 'varying vec3 vPos; void main(){ float h = normalize(vPos).y; vec3 top = vec3(0.24,0.55,0.88); vec3 mid = vec3(0.55,0.79,0.96); vec3 bot = vec3(0.88,0.95,1.0); vec3 c = mix(bot, mid, smoothstep(-0.15, 0.18, h)); c = mix(c, top, smoothstep(0.18, 0.8, h)); gl_FragColor = vec4(c, 1.0); }'
  });
  const sky = new THREE.Mesh(geo, mat);
  sky.frustumCulled = false;
  return sky;
}

function buildFence(group) {
  const hx = FIELD_X / 2 + 1.9;
  const hz = FIELD_Y / 2 + 1.9;
  const railMat = new THREE.MeshStandardMaterial({ color: 0xfff4e0, roughness: 0.7 });
  const postMat = new THREE.MeshStandardMaterial({ color: 0xffcf8a, roughness: 0.6 });
  const postGeo = new THREE.CylinderGeometry(0.14, 0.14, 2.1, 10);
  const coords = [];
  const step = 3.4;
  const nx = Math.max(1, Math.round((hx * 2) / step));
  const nz = Math.max(1, Math.round((hz * 2) / step));
  for (let i = 0; i <= nx; i++) {
    const x = -hx + (i / nx) * hx * 2;
    coords.push([x, hz], [x, -hz]);
  }
  for (let i = 1; i < nz; i++) {
    const z = -hz + (i / nz) * hz * 2;
    coords.push([hx, z], [-hx, z]);
  }
  const posts = new THREE.InstancedMesh(postGeo, postMat, coords.length);
  const m4 = new THREE.Matrix4();
  coords.forEach(([x, z], i) => {
    m4.makeTranslation(x, GROUND_Y + 1.05, z);
    posts.setMatrixAt(i, m4);
  });
  posts.castShadow = true;
  posts.receiveShadow = true;
  group.add(posts);
  for (const y of [GROUND_Y + 0.72, GROUND_Y + 1.5]) {
    const railX = new THREE.Mesh(new THREE.BoxGeometry(hx * 2 + 0.3, 0.12, 0.1), railMat);
    railX.position.set(0, y, hz);
    railX.castShadow = true;
    group.add(railX);
    const railX2 = railX.clone();
    railX2.position.z = -hz;
    group.add(railX2);
    const railZ = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.12, hz * 2 + 0.3), railMat);
    railZ.position.set(hx, y, 0);
    railZ.castShadow = true;
    group.add(railZ);
    const railZ2 = railZ.clone();
    railZ2.position.x = -hx;
    group.add(railZ2);
  }
}

function addTrees(parent) {
  const trunkMat = new THREE.MeshStandardMaterial({ color: 0x8a5a34, roughness: 0.95 });
  const leafMats = [0x4fa64a, 0x63b957, 0x3d8f42].map((c) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.9, flatShading: true }));
  const hx = FIELD_X / 2;
  const hz = FIELD_Y / 2;
  const spots = [
    [-hx - 9, -hz + 2, 1.25],
    [-hx - 7, hz + 4, 1.0],
    [hx + 8, hz + 4, 1.15],
    [hx + 9, -hz - 2, 0.95],
    [-hx * 0.2, -hz - 10, 1.1],
    [-hx - 11, 2, 0.85]
  ];
  for (const [x, z, s] of spots) {
    const group = new THREE.Group();
    const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.3 * s, 0.42 * s, 2.8 * s, 10), trunkMat);
    trunk.position.y = 1.4 * s;
    trunk.castShadow = true;
    trunk.receiveShadow = true;
    group.add(trunk);
    const puffGeo = new THREE.IcosahedronGeometry(1.3 * s, 1);
    const puffs = [[0, 3.3, 0, 1.25], [-0.95, 2.8, 0.25, 0.8], [0.95, 2.85, -0.2, 0.85], [0.1, 2.6, 0.9, 0.7], [-0.15, 2.55, -0.9, 0.65]];
    puffs.forEach(([px, py, pz, ps], i) => {
      const leaf = new THREE.Mesh(puffGeo, leafMats[i % leafMats.length]);
      leaf.position.set(px * s, py * s, pz * s);
      leaf.scale.setScalar(ps);
      leaf.castShadow = true;
      leaf.receiveShadow = true;
      group.add(leaf);
    });
    group.position.set(x, GROUND_Y, z);
    parent.add(group);
  }
}

function addSlide(parent) {
  const group = new THREE.Group();
  const blue = new THREE.MeshStandardMaterial({ color: 0x4fa3ff, roughness: 0.35, metalness: 0 });
  const pink = new THREE.MeshStandardMaterial({ color: 0xff8fb2, roughness: 0.4, metalness: 0 });
  const yellow = new THREE.MeshStandardMaterial({ color: 0xffd23f, roughness: 0.4, metalness: 0 });
  const platform = new THREE.Mesh(new THREE.BoxGeometry(3, 0.3, 3), yellow);
  platform.position.y = 3.2;
  platform.castShadow = true;
  platform.receiveShadow = true;
  group.add(platform);
  const legGeo = new THREE.CylinderGeometry(0.14, 0.14, 3.2, 8);
  for (const [x, z] of [[-1.25, -1.25], [1.25, -1.25], [-1.25, 1.25], [1.25, 1.25]]) {
    const leg = new THREE.Mesh(legGeo, blue);
    leg.position.set(x, 1.6, z);
    leg.castShadow = true;
    leg.receiveShadow = true;
    group.add(leg);
  }
  for (let i = 0; i < 4; i++) {
    const step = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.14, 0.5), blue);
    step.position.set(0, 0.8 + i * 0.8, -1.65);
    step.castShadow = true;
    step.receiveShadow = true;
    group.add(step);
  }
  const ramp = new THREE.Mesh(new THREE.BoxGeometry(2.3, 0.2, 8), pink);
  ramp.position.set(0, 1.62, 3.1);
  ramp.rotation.x = 0.45;
  ramp.castShadow = true;
  ramp.receiveShadow = true;
  group.add(ramp);
  group.position.set(FIELD_X / 2 + 7, GROUND_Y, 0);
  group.rotation.y = -Math.PI / 2;
  parent.add(group);
}

function addBalls(parent) {
  const hx = FIELD_X / 2;
  const hz = FIELD_Y / 2;
  const balls = [[-hx - 5, hz * 0.5, 0xc91a09], [-hx - 3.5, hz * 0.75, 0x1b5bd6], [hx + 5, -hz - 1, 0xf5c518], [-hx - 9, -hz * 0.3, 0x2e9e4f]];
  for (const [x, z, color] of balls) {
    const r = 0.95;
    const ball = new THREE.Mesh(
      new THREE.SphereGeometry(r, 24, 18),
      new THREE.MeshPhysicalMaterial({ color, roughness: 0.32, clearcoat: 1, clearcoatRoughness: 0.2 })
    );
    ball.position.set(x, GROUND_Y + r, z);
    ball.castShadow = true;
    ball.receiveShadow = true;
    parent.add(ball);
  }
}

function addClouds() {
  const puffGeo = new THREE.IcosahedronGeometry(1, 1);
  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, transparent: true, opacity: 0.92, flatShading: true });
  for (let i = 0; i < 7; i++) {
    const group = new THREE.Group();
    const n = 3 + Math.floor(Math.random() * 4);
    for (let j = 0; j < n; j++) {
      const puff = new THREE.Mesh(puffGeo, mat);
      const s = 1.4 + Math.random() * 1.7;
      puff.scale.set(s * 1.35, s, s);
      puff.position.set((Math.random() - 0.5) * 4.5, (Math.random() - 0.5) * 0.7, (Math.random() - 0.5) * 2);
      group.add(puff);
    }
    group.position.set((Math.random() - 0.5) * 150, 27 + Math.random() * 12, (Math.random() - 0.5) * 150);
    group.userData.speed = 0.35 + Math.random() * 0.45;
    clouds.push(group);
    scene.add(group);
  }
}

function initStaticScene() {
  scene.add(createSky());

  const hemi = new THREE.HemisphereLight(0xe8f6ff, 0x6fb56a, 0.9);
  scene.add(hemi);

  sunLight = new THREE.DirectionalLight(0xfff2d0, 2.4);
  sunLight.position.set(-24, 38, 20);
  sunLight.castShadow = true;
  sunLight.shadow.mapSize.set(2048, 2048);
  sunLight.shadow.bias = -0.00035;
  sunLight.shadow.normalBias = 0.045;
  scene.add(sunLight);
  scene.add(sunLight.target);

  const fill = new THREE.DirectionalLight(0xbfe0ff, 0.5);
  fill.position.set(20, 16, -24);
  scene.add(fill);

  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(400, 400),
    new THREE.MeshStandardMaterial({ color: 0x74bd68, roughness: 0.96, metalness: 0 })
  );
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = GROUND_Y;
  ground.receiveShadow = true;
  scene.add(ground);

  addClouds();
}

function addBushes(parent) {
  const hx = FIELD_X / 2;
  const hz = FIELD_Y / 2;
  const bushMat = new THREE.MeshStandardMaterial({ color: 0x4c9c48, roughness: 0.9, flatShading: true });
  const bushGeo = new THREE.IcosahedronGeometry(0.9, 1);
  for (const [x, z, s] of [[-hx - 2, hz + 2, 0.9], [hx + 2, hz + 2, 0.8], [-hx - 2, -hz - 2, 0.85], [hx + 2, -hz - 2, 0.7]]) {
    const bush = new THREE.Mesh(bushGeo, bushMat);
    bush.position.set(x, GROUND_Y + s * 0.6, z);
    bush.scale.setScalar(s);
    bush.castShadow = true;
    bush.receiveShadow = true;
    parent.add(bush);
  }
}

function buildWorld() {
  const pad = new THREE.Mesh(
    new THREE.CircleGeometry(Math.max(FIELD_X, FIELD_Y) / 2 + 9, 64),
    new THREE.MeshStandardMaterial({ color: 0x8fd07e, roughness: 1 })
  );
  pad.rotation.x = -Math.PI / 2;
  pad.position.y = GROUND_Y + 0.012;
  pad.receiveShadow = true;
  worldGroup.add(pad);

  const plateMat = new THREE.MeshStandardMaterial({ color: 0xa9d6a2, roughness: 0.55, metalness: 0 });
  plateMesh = new THREE.Mesh(new RoundedBoxGeometry(FIELD_X * STUD + 0.7, 0.7, FIELD_Y * STUD + 0.7, 4, 0.28), plateMat);
  plateMesh.position.y = -0.35;
  plateMesh.castShadow = true;
  plateMesh.receiveShadow = true;
  worldGroup.add(plateMesh);

  const studGeo = new THREE.CylinderGeometry(STUD_R, STUD_R, 0.14, 20);
  const studMat = new THREE.MeshStandardMaterial({ color: 0xb8e0b0, roughness: 0.5 });
  const studs = new THREE.InstancedMesh(studGeo, studMat, FIELD_X * FIELD_Y);
  const m4 = new THREE.Matrix4();
  let idx = 0;
  for (let x = 0; x < FIELD_X; x++) {
    for (let z = 0; z < FIELD_Y; z++) {
      m4.makeTranslation((x + 0.5 - FIELD_X / 2) * STUD, 0.07, (z + 0.5 - FIELD_Y / 2) * STUD);
      studs.setMatrixAt(idx++, m4);
    }
  }
  studs.receiveShadow = true;
  studs.castShadow = false;
  worldGroup.add(studs);

  buildFence(worldGroup);
  addTrees(worldGroup);
  addSlide(worldGroup);
  addBalls(worldGroup);
  addBushes(worldGroup);
}

function disposeGroup(group) {
  group.traverse((obj) => {
    if (obj.geometry) obj.geometry.dispose();
    if (obj.material) {
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const m of mats) m.dispose();
    }
  });
}

function updateFieldSettings() {
  const span = Math.max(FIELD_X, FIELD_Y);
  if (controls) {
    controls.maxDistance = Math.max(90, span * 4);
    controls.minDistance = Math.max(6, span * 0.28);
  }
  if (scene && scene.fog) {
    scene.fog.near = span * 3.2;
    scene.fog.far = span * 8;
  }
  if (sunLight) {
    const k = Math.max(1, span / 28);
    sunLight.position.set(-24 * k, 38 * k, 20 * k);
    const d = Math.max(20, span * 0.9);
    Object.assign(sunLight.shadow.camera, { left: -d, right: d, top: d, bottom: -d, near: 1, far: Math.max(110, span * 4) });
    sunLight.shadow.camera.updateProjectionMatrix();
  }
}

function rebuildWorld() {
  if (!worldGroup) return;
  disposeGroup(worldGroup);
  scene.remove(worldGroup);
  worldGroup = new THREE.Group();
  scene.add(worldGroup);
  buildWorld();
  updateFieldSettings();
}

function applyField(x, y) {
  const f = normalizeField(x, y);
  if (f.x === FIELD_X && f.y === FIELD_Y) return f;
  FIELD_X = f.x;
  FIELD_Y = f.y;
  if (worldGroup) rebuildWorld();
  else updateFieldSettings();
  return f;
}

function initScene() {
  renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance', preserveDrawingBuffer: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(window.innerWidth, window.innerHeight, false);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.08;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;

  scene = new THREE.Scene();
  scene.fog = new THREE.Fog(0xe8f7ff, 90, 220);

  camera = new THREE.PerspectiveCamera(42, window.innerWidth / window.innerHeight, 0.1, 400);
  camera.position.copy(viewPos('iso'));

  controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.dampingFactor = 0.075;
  controls.minDistance = 8;
  controls.maxDistance = 90;
  controls.maxPolarAngle = Math.PI * 0.495;
  controls.target.set(0, 2, 0);
  controls.autoRotateSpeed = 0.9;
  controls.update();

  const pmrem = new THREE.PMREMGenerator(renderer);
  const room = new RoomEnvironment();
  scene.environment = pmrem.fromScene(room, 0.04).texture;
  if (room.dispose) room.dispose();
  pmrem.dispose();

  bricksGroup = new THREE.Group();
  scene.add(bricksGroup);

  const ghostMat = new THREE.MeshStandardMaterial({
    color: 0x35d07f,
    transparent: true,
    opacity: 0.45,
    depthWrite: false,
    emissive: 0x0a3d24,
    emissiveIntensity: 0.4
  });
  ghost = new THREE.Mesh(brickGeometry(state.shape), ghostMat);
  ghost.visible = false;
  ghost.castShadow = false;
  ghost.receiveShadow = false;
  ghost.renderOrder = 5;
  scene.add(ghost);

  initStaticScene();
  worldGroup = new THREE.Group();
  scene.add(worldGroup);
  buildWorld();
  updateFieldSettings();
  window.addEventListener('resize', onResize);
}

function onResize() {
  if (!renderer) return;
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(window.innerWidth, window.innerHeight, false);
}

function setRay(e) {
  const r = canvas.getBoundingClientRect();
  pointer.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
  raycaster.setFromCamera(pointer, camera);
}

function rayTargets() {
  return plateMesh ? brickList.concat([plateMesh]) : brickList.slice();
}

function applyGhost(p) {
  if (!p || !p.valid) {
    ghost.visible = false;
    return;
  }
  ghost.geometry = brickGeometry(state.shape);
  ghost.rotation.y = state.rot * Math.PI / 2;
  const [cx, cz] = worldCenter(p.i, p.j, p.fw, p.fd);
  ghost.position.set(cx, p.layer * BRICK_H + 0.008, cz);
  ghost.visible = true;
  ghost.userData.placement = p;
}

function updateGhost(e) {
  if (!e || state.tool !== 'build' || !bricksGroup) {
    if (ghost) ghost.visible = false;
    return;
  }
  setRay(e);
  const hits = raycaster.intersectObjects(rayTargets(), false);
  if (!hits.length) {
    ghost.visible = false;
    return;
  }
  const pt = hits[0].point;
  applyGhost(computePlacement(pt.x, pt.z));
}

function refreshGhostAtLast() {
  if (!ghost) return;
  if (lastPointerEvent && state.tool === 'build') updateGhost(lastPointerEvent);
  else ghost.visible = false;
}

function placeFromEvent(e) {
  if (!e) return;
  setRay(e);
  const hits = raycaster.intersectObjects(rayTargets(), false);
  if (!hits.length) return;
  const pt = hits[0].point;
  const placement = computePlacement(pt.x, pt.z);
  if (!placement.valid) return;
  const brick = { shape: state.shape, color: state.color, i: placement.i, j: placement.j, layer: placement.layer, rot: state.rot };
  snapshot();
  if (!addBrick(brick)) past.pop();
  updateStats();
  saveActiveSoon();
  refreshGhostAtLast();
}

function eraseAt(e) {
  if (!e) return;
  setRay(e);
  const hits = raycaster.intersectObjects(brickList, false);
  if (!hits.length) return;
  const brick = hits[0].object.userData.brick;
  if (!brick) return;
  snapshot();
  removeBrick(brick);
  updateStats();
  saveActiveSoon();
  refreshGhostAtLast();
}

const VIEW_BASE = {
  iso: [30, 26, 34],
  front: [0, 16, 42],
  back: [0, 16, -42],
  left: [-42, 16, 0],
  right: [42, 16, 0],
  top: [0.01, 58, 0.01]
};

function viewPos(name) {
  const v = VIEW_BASE[name] || VIEW_BASE.iso;
  const k = Math.max(0.7, Math.max(FIELD_X, FIELD_Y) / 28);
  return new THREE.Vector3(v[0] * k, v[1] * k, v[2] * k);
}

function setCamera(pos, target, dur = 0.65) {
  if (dur <= 0) {
    camera.position.copy(pos);
    controls.target.copy(target);
    controls.update();
    tween = null;
    return;
  }
  tween = {
    fromPos: camera.position.clone(),
    toPos: pos.clone(),
    fromTarget: controls.target.clone(),
    toTarget: target.clone(),
    t: 0,
    dur
  };
}

function goToView(name) {
  const target = name === 'top' ? new THREE.Vector3(0, 0, 0) : new THREE.Vector3(0, 2, 0);
  setCamera(viewPos(name), target, 0.65);
}

function buildBounds() {
  if (!bricks.length) return null;
  const box = new THREE.Box3();
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  for (const brick of bricks) {
    const [fw, fd] = dims(brick.shape, brick.rot);
    const [cx, cz] = worldCenter(brick.i, brick.j, fw, fd);
    const hx = fw * STUD / 2;
    const hz = fd * STUD / 2;
    a.set(cx - hx, brick.layer * BRICK_H, cz - hz);
    b.set(cx + hx, (brick.layer + 1) * BRICK_H, cz + hz);
    box.expandByPoint(a);
    box.expandByPoint(b);
  }
  return box;
}

function frameBuild(instant = false) {
  const box = buildBounds();
  if (!box) {
    setCamera(viewPos('iso'), new THREE.Vector3(0, 2, 0), instant ? 0 : 0.6);
    return;
  }
  const center = box.getCenter(new THREE.Vector3());
  const size = box.getSize(new THREE.Vector3());
  const radius = Math.max(size.x, size.z, size.y * 1.4, 5) * 0.5;
  const dist = radius * 2.4 + 11;
  const pos = center.clone().add(new THREE.Vector3(dist * 0.66, dist * 0.72, dist * 0.66));
  const target = center.clone();
  target.y = Math.max(1.2, center.y * 0.7);
  setCamera(pos, target, instant ? 0 : 0.6);
}

function safeName(s) {
  return String(s || 'build').replace(/[^\w\-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'build';
}

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

function downloadScreenshot() {
  if (!renderer) return;
  const wasVisible = ghost.visible;
  ghost.visible = false;
  tween = null;
  controls.update();
  renderer.render(scene, camera);
  let url;
  try {
    url = renderer.domElement.toDataURL('image/png');
  } catch (err) {
    ghost.visible = wasVisible;
    toast('Could not capture the screenshot');
    return;
  }
  ghost.visible = wasVisible;
  const build = currentBuild();
  const a = document.createElement('a');
  a.href = url;
  a.download = safeName(build ? build.name : 'build') + '-' + Date.now() + '.png';
  document.body.appendChild(a);
  a.click();
  a.remove();
  toast('Screenshot downloaded');
}

function exportJSON() {
  const build = currentBuild();
  if (!build) return;
  const f = ensureField(build);
  const payload = {
    app: 'lego-kindergarten',
    version: 1,
    name: build.name,
    field: { x: f.x, y: f.y },
    bricks: serializeBricks(),
    exportedAt: new Date().toISOString()
  };
  downloadBlob(new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' }), safeName(build.name) + '.json');
  toast('Exported JSON');
}

function importJSON(file) {
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const parsed = JSON.parse(String(reader.result));
      const arr = Array.isArray(parsed) ? parsed : (parsed && Array.isArray(parsed.bricks) ? parsed.bricks : null);
      if (!arr) throw new Error('No bricks array found');
      const field = normalizeField(parsed && parsed.field ? parsed.field.x : undefined, parsed && parsed.field ? parsed.field.y : undefined);
      applyField(field.x, field.y);
      registerShapesFromBricks(arr);
      const normalized = [];
      for (const raw of arr) {
        const b = normalizeBrick(raw);
        if (b) normalized.push(b);
      }
      if (!normalized.length && arr.length) throw new Error('No valid pieces');
      saveActive();
      const name = (parsed && typeof parsed.name === 'string' && parsed.name.trim()) || 'Imported build';
      const build = createBuild(name, normalized, field);
      buildId = build.id;
      loadBricks(normalized);
      renderShapes();
      historyReset();
      syncNameInput();
      updateStats();
      frameBuild(false);
      closeModal();
      toast('Imported ' + normalized.length + ' pieces');
    } catch (err) {
      toast('Import failed: ' + err.message);
    }
  };
  reader.readAsText(file);
}

function timeAgo(ts) {
  const s = (Date.now() - ts) / 1000;
  if (s < 60) return 'just now';
  if (s < 3600) return Math.floor(s / 60) + ' min ago';
  if (s < 86400) return Math.floor(s / 3600) + ' h ago';
  return new Date(ts).toLocaleDateString();
}

function renderBuildList() {
  const list = document.getElementById('buildList');
  list.innerHTML = '';
  const builds = Object.values(store.builds).sort((a, b) => b.updatedAt - a.updatedAt);
  if (!builds.length) {
    const p = document.createElement('p');
    p.textContent = 'No builds yet.';
    p.style.cssText = 'padding:16px;color:#5d6b7a;font-weight:600;text-align:center';
    list.appendChild(p);
    return;
  }
  for (const build of builds) {
    const row = document.createElement('div');
    row.className = 'build-row' + (build.id === buildId ? ' active' : '');
    const title = document.createElement('input');
    title.className = 'build-title';
    title.value = build.name;
    title.maxLength = 40;
    title.spellcheck = false;
    title.addEventListener('change', () => {
      build.name = title.value.trim() || 'Untitled build';
      title.value = build.name;
      build.updatedAt = Date.now();
      if (build.id === buildId) syncNameInput();
      saveStore();
      renderBuildList();
    });
    const meta = document.createElement('span');
    meta.className = 'build-meta';
    const bf = ensureField(build);
    meta.textContent = build.bricks.length + ' pcs · ' + bf.x + '×' + bf.y + ' · ' + timeAgo(build.updatedAt);
    const actions = document.createElement('div');
    actions.className = 'row-actions';
    const openBtn = document.createElement('button');
    openBtn.textContent = 'Open';
    openBtn.addEventListener('click', () => switchBuild(build.id));
    const copyBtn = document.createElement('button');
    copyBtn.textContent = 'Copy';
    copyBtn.addEventListener('click', () => duplicateBuild(build.id));
    const delBtn = document.createElement('button');
    delBtn.className = 'danger';
    delBtn.textContent = 'Delete';
    delBtn.addEventListener('click', () => deleteBuild(build.id));
    actions.append(openBtn, copyBtn, delBtn);
    row.append(title, meta, actions);
    list.appendChild(row);
  }
}

const modal = document.getElementById('modal');

function openModal() {
  renderBuildList();
  modal.hidden = false;
}

function closeModal() {
  modal.hidden = true;
}

function switchBuild(id) {
  const target = store.builds[id];
  if (!target) return;
  if (id !== buildId) {
    saveActive();
    buildId = id;
    store.activeId = id;
    const f = ensureField(target);
    applyField(f.x, f.y);
    saveStore();
    loadBricks(target.bricks);
    historyReset();
    syncNameInput();
    updateStats();
    frameBuild(false);
    refreshGhostAtLast();
    toast('Opened “' + target.name + '”');
  }
  closeModal();
}

function newBuild() {
  saveActive();
  const n = Object.keys(store.builds).length + 1;
  const build = createBuild(uniqueName('Build ' + n), [], { x: FIELD_X, y: FIELD_Y });
  buildId = build.id;
  loadBricks([]);
  historyReset();
  syncNameInput();
  updateStats();
  frameBuild(false);
  refreshGhostAtLast();
  closeModal();
  toast('New build created');
}

function duplicateBuild(id) {
  const src = store.builds[id];
  if (!src) return;
  saveActive();
  const f = ensureField(src);
  const build = createBuild(uniqueName(src.name + ' copy'), JSON.parse(JSON.stringify(src.bricks)), { x: f.x, y: f.y });
  buildId = build.id;
  applyField(f.x, f.y);
  loadBricks(build.bricks);
  historyReset();
  syncNameInput();
  updateStats();
  frameBuild(false);
  refreshGhostAtLast();
  closeModal();
  toast('Build duplicated');
}

function deleteBuild(id) {
  if (Object.keys(store.builds).length <= 1) {
    toast('Keep at least one build');
    return;
  }
  const wasActive = id === buildId;
  delete store.builds[id];
  if (wasActive) {
    const next = Object.values(store.builds).sort((a, b) => b.updatedAt - a.updatedAt)[0];
    buildId = next.id;
    store.activeId = next.id;
    const f = ensureField(next);
    applyField(f.x, f.y);
    saveStore();
    loadBricks(next.bricks);
    historyReset();
    syncNameInput();
    updateStats();
    frameBuild(false);
    refreshGhostAtLast();
  } else {
    saveStore();
  }
  renderBuildList();
  toast('Build deleted');
}

function updateStats() {
  const el = document.getElementById('pieceCount');
  if (el) el.textContent = String(bricks.length);
}

function toast(message) {
  const box = document.getElementById('toasts');
  if (!box) return;
  const el = document.createElement('div');
  el.className = 'toast';
  el.textContent = message;
  box.appendChild(el);
  setTimeout(() => {
    el.classList.add('out');
    setTimeout(() => el.remove(), 320);
  }, 2200);
}

function setTool(tool) {
  state.tool = tool;
  document.getElementById('toolBuild').classList.toggle('sel', tool === 'build');
  document.getElementById('toolErase').classList.toggle('sel', tool === 'erase');
  document.body.classList.toggle('tool-erase', tool === 'erase');
  if (tool !== 'build') ghost.visible = false;
  else refreshGhostAtLast();
}

function renderShapes() {
  const el = document.getElementById('shapes');
  el.innerHTML = '';
  for (const [key, s] of Object.entries(SHAPES)) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'shape-card' + (state.shape === key ? ' sel' : '');
    btn.title = s.label;
    const dots = document.createElement('span');
    dots.className = 'shape-dots';
    const maxDim = Math.max(s.w, s.d);
    const gap = maxDim > 14 ? 0 : maxDim > 8 ? 1 : maxDim > 4 ? 2 : 3;
    const cell = Math.max(1, Math.min(8, Math.floor((48 - (s.w - 1) * gap) / s.w), Math.floor((40 - (s.d - 1) * gap) / s.d)));
    dots.style.gridTemplateColumns = 'repeat(' + s.w + ', ' + cell + 'px)';
    dots.style.gridTemplateRows = 'repeat(' + s.d + ', ' + cell + 'px)';
    dots.style.gap = gap + 'px';
    dots.style.setProperty('--dot', cell + 'px');
    for (let i = 0; i < s.w * s.d; i++) dots.appendChild(document.createElement('i'));
    const label = document.createElement('b');
    label.textContent = s.label;
    btn.append(dots, label);
    btn.addEventListener('click', () => {
      state.shape = key;
      state.rot = 0;
      renderShapes();
      refreshGhostAtLast();
    });
    el.appendChild(btn);
  }
}

function renderColors() {
  const el = document.getElementById('colors');
  el.innerHTML = '';
  for (const key of COLOR_ORDER) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'swatch' + (state.color === key ? ' sel' : '');
    btn.title = key.charAt(0).toUpperCase() + key.slice(1);
    btn.setAttribute('aria-label', key);
    btn.style.background = '#' + COLORS[key].toString(16).padStart(6, '0');
    btn.addEventListener('click', () => {
      state.color = key;
      renderColors();
      refreshGhostAtLast();
    });
    el.appendChild(btn);
  }
}

function onKeyDown(e) {
  const t = e.target;
  if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA')) return;
  const k = e.key.toLowerCase();
  if (k === 'r') {
    state.rot ^= 1;
    refreshGhostAtLast();
  } else if ((e.ctrlKey || e.metaKey) && k === 'z') {
    e.preventDefault();
    if (e.shiftKey) redo();
    else undo();
  } else if ((e.ctrlKey || e.metaKey) && k === 'y') {
    e.preventDefault();
    redo();
  } else if (k === 'escape') {
    closeModal();
  } else if (k === 'b') {
    setTool('build');
  } else if (k === 'e') {
    setTool('erase');
  } else if (k === 'f') {
    frameBuild(false);
  }
}

function initUI() {
  const topbar = document.getElementById('topbar');
  const syncTopbarHeight = () => document.documentElement.style.setProperty('--topbar-h', topbar.offsetHeight + 'px');
  syncTopbarHeight();
  if (window.ResizeObserver) new ResizeObserver(syncTopbarHeight).observe(topbar);

  const panelToggle = document.getElementById('panelToggle');
  const applyPanel = (collapsed) => {
    document.body.classList.toggle('ui-collapsed', collapsed);
    panelToggle.setAttribute('aria-expanded', String(!collapsed));
    panelToggle.textContent = collapsed ? 'Show pieces' : 'Hide pieces';
  };
  applyPanel(window.innerWidth <= 820);
  panelToggle.addEventListener('click', () => applyPanel(!document.body.classList.contains('ui-collapsed')));

  document.querySelectorAll('[data-act]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const act = btn.dataset.act;
      if (act === 'undo') undo();
      else if (act === 'redo') redo();
      else if (act === 'shot') downloadScreenshot();
      else if (act === 'save') {
        saveActive();
        toast('Saved to this browser');
      } else if (act === 'builds') openModal();
      else if (act === 'closeModal') closeModal();
      else if (act === 'newBuild') newBuild();
      else if (act === 'import') document.getElementById('importFile').click();
      else if (act === 'export') exportJSON();
    });
  });

  modal.addEventListener('click', (e) => {
    if (e.target === modal) closeModal();
  });

  document.getElementById('importFile').addEventListener('change', (e) => {
    const file = e.target.files && e.target.files[0];
    if (file) importJSON(file);
    e.target.value = '';
  });

  const nameInput = document.getElementById('buildName');
  nameInput.addEventListener('input', (e) => {
    const build = currentBuild();
    if (!build) return;
    build.name = e.target.value.slice(0, 40);
    build.updatedAt = Date.now();
    saveStore();
  });
  nameInput.addEventListener('blur', (e) => {
    const build = currentBuild();
    if (!build) return;
    if (!build.name.trim()) build.name = 'Untitled build';
    e.target.value = build.name;
    saveStore();
  });

  const shapeW = document.getElementById('shapeW');
  const shapeH = document.getElementById('shapeH');
  const submitShape = () => {
    const w = Number(shapeW.value);
    const d = Number(shapeH.value);
    if (addCustomShape(w, d)) {
      shapeW.value = '';
      shapeH.value = '';
    }
  };
  document.getElementById('addShapeBtn').addEventListener('click', submitShape);
  [shapeW, shapeH].forEach((input) => {
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        submitShape();
      }
    });
  });

  document.getElementById('rotateBtn').addEventListener('click', () => {
    state.rot ^= 1;
    refreshGhostAtLast();
  });

  document.querySelectorAll('[data-tool]').forEach((btn) => {
    btn.addEventListener('click', () => setTool(btn.dataset.tool));
  });

  document.querySelectorAll('[data-view]').forEach((btn) => {
    btn.addEventListener('click', () => goToView(btn.dataset.view));
  });

  document.querySelectorAll('[data-move]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const dir = btn.dataset.move;
      if (dir === 'left') moveBuild(-1, 0);
      else if (dir === 'right') moveBuild(1, 0);
      else if (dir === 'up') moveBuild(0, -1);
      else if (dir === 'down') moveBuild(0, 1);
    });
  });

  document.getElementById('autoRotate').addEventListener('click', (e) => {
    controls.autoRotate = !controls.autoRotate;
    e.currentTarget.classList.toggle('on', controls.autoRotate);
  });

  canvas.addEventListener('pointermove', (e) => {
    lastPointerEvent = e;
    if (e.buttons !== 0) {
      ghost.visible = false;
      return;
    }
    if (state.tool === 'build') updateGhost(e);
  });

  canvas.addEventListener('pointerleave', () => {
    ghost.visible = false;
  });

  canvas.addEventListener('pointerdown', (e) => {
    tween = null;
    activePointers.add(e.pointerId);
    if (activePointers.size > 1) {
      press = null;
      return;
    }
    press = { x: e.clientX, y: e.clientY, t: e.timeStamp, button: e.button };
  });

  canvas.addEventListener('pointerup', (e) => {
    lastPointerEvent = e;
    activePointers.delete(e.pointerId);
    const p = press;
    if (!p) return;
    if (activePointers.size > 0) {
      press = null;
      return;
    }
    press = null;
    const moved = Math.hypot(e.clientX - p.x, e.clientY - p.y);
    const elapsed = e.timeStamp - p.t;
    if (moved > 7 || elapsed > 700) return;
    if (p.button === 2) eraseAt(e);
    else if (p.button === 0) {
      if (state.tool === 'erase') eraseAt(e);
      else placeFromEvent(e);
    }
  });

  canvas.addEventListener('pointercancel', (e) => {
    activePointers.delete(e.pointerId);
    press = null;
  });

  canvas.addEventListener('contextmenu', (e) => e.preventDefault());

  window.addEventListener('beforeunload', () => saveActive());
  window.addEventListener('keydown', onKeyDown);
}

const SIZE_PRESETS = [16, 28, 40];
const gate = { x: FIELD_DEFAULT, y: FIELD_DEFAULT, custom: false };

function gateField() {
  return normalizeField(gate.x, gate.y);
}

function gateOutOfBounds(field) {
  const build = currentBuild();
  if (!build) return 0;
  let n = 0;
  for (const raw of build.bricks || []) {
    if (!raw || typeof raw !== 'object') { n++; continue; }
    if (!SHAPES[String(raw.shape || '')]) { n++; continue; }
    const rot = raw.rot ? 1 : 0;
    const b = { shape: raw.shape, i: Math.round(Number(raw.i)), j: Math.round(Number(raw.j)), rot };
    if (!Number.isFinite(b.i) || !Number.isFinite(b.j) || !fitsField(b, field.x, field.y)) n++;
  }
  return n;
}

function renderGate() {
  const options = document.getElementById('sizeOptions');
  if (!options) return;
  options.querySelectorAll('.size-opt').forEach((btn) => {
    const size = btn.dataset.size;
    const active = size === 'custom' ? gate.custom : (!gate.custom && gate.x === Number(size) && gate.y === Number(size));
    btn.classList.toggle('sel', active);
  });
  const custom = document.getElementById('sizeCustom');
  if (custom) custom.hidden = !gate.custom;
  const sx = document.getElementById('sizeX');
  const sy = document.getElementById('sizeY');
  if (sx && document.activeElement !== sx) sx.value = String(gate.x);
  if (sy && document.activeElement !== sy) sy.value = String(gate.y);
  const note = document.getElementById('sizeNote');
  if (note) {
    const f = gateField();
    const n = gateOutOfBounds(f);
    note.textContent = n > 0
      ? n + ' piece' + (n === 1 ? '' : 's') + ' outside ' + f.x + ' × ' + f.y + ' will be removed.'
      : 'Baseplate ' + f.x + ' × ' + f.y + ' studs.';
    note.classList.toggle('warn', n > 0);
  }
}

function openSizeGate() {
  const build = currentBuild();
  const f = build ? ensureField(build) : { x: FIELD_DEFAULT, y: FIELD_DEFAULT };
  gate.x = f.x;
  gate.y = f.y;
  gate.custom = !(f.x === f.y && SIZE_PRESETS.includes(f.x));
  renderGate();
  const el = document.getElementById('sizeGate');
  if (el) el.hidden = false;
}

function startFromGate() {
  const f = gateField();
  FIELD_X = f.x;
  FIELD_Y = f.y;
  const build = currentBuild();
  let removed = 0;
  if (build) {
    build.field = { x: f.x, y: f.y };
    const kept = [];
    for (const raw of build.bricks || []) {
      const b = normalizeBrick(raw);
      if (b) kept.push(b);
      else removed++;
    }
    build.bricks = kept;
    saveStore();
  }
  const el = document.getElementById('sizeGate');
  if (el) el.hidden = true;
  startScene();
  if (removed > 0) toast(removed + ' piece' + (removed === 1 ? '' : 's') + ' removed (outside the new size)');
}

function initGate() {
  const options = document.getElementById('sizeOptions');
  if (options) {
    options.addEventListener('click', (e) => {
      const btn = e.target.closest('.size-opt');
      if (!btn) return;
      const size = btn.dataset.size;
      if (size === 'custom') {
        gate.custom = true;
      } else {
        gate.custom = false;
        gate.x = Number(size);
        gate.y = Number(size);
      }
      renderGate();
    });
  }
  const sx = document.getElementById('sizeX');
  const sy = document.getElementById('sizeY');
  [sx, sy].forEach((input) => {
    if (!input) return;
    input.addEventListener('input', () => {
      gate.custom = true;
      gate.x = Number(sx.value);
      gate.y = Number(sy.value);
      renderGate();
    });
  });
  const start = document.getElementById('sizeStart');
  if (start) start.addEventListener('click', startFromGate);
}

function startScene() {
  const loading = document.getElementById('loading');
  if (loading) loading.hidden = false;
  initScene();
  renderShapes();
  renderColors();
  setTool('build');
  loadBricks(currentBuild() ? currentBuild().bricks : []);
  syncNameInput();
  updateStats();
  initUI();
  frameBuild(true);

  requestAnimationFrame(() => {
    if (!loading) return;
    loading.classList.add('gone');
    setTimeout(() => loading.remove(), 500);
  });

  const clock = new THREE.Clock();

  function animate() {
    const dt = Math.min(clock.getDelta(), 0.05);

    if (tween) {
      tween.t = Math.min(1, tween.t + dt / tween.dur);
      const t = tween.t;
      const e = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
      camera.position.lerpVectors(tween.fromPos, tween.toPos, e);
      controls.target.lerpVectors(tween.fromTarget, tween.toTarget, e);
      if (t >= 1) tween = null;
    }

    controls.update();

    for (const cloud of clouds) {
      cloud.position.x += cloud.userData.speed * dt;
      if (cloud.position.x > 160) cloud.position.x = -160;
    }

    renderer.render(scene, camera);
  }

  renderer.setAnimationLoop(animate);
}

function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js', { scope: './' }).catch(() => {});
  });
}

function boot() {
  ensureBuild();
  initGate();
  openSizeGate();
  registerServiceWorker();
}

boot();
