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
const ENV_DEFAULT = 'yard';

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
let staticGroup;
let sunLight;
let plateMesh;
let ghost;
let bricksGroup;
let brickList = [];
let bricks = [];
let brickSeq = 0;
let buildId = null;
let currentEnv = ENV_DEFAULT;
let sceneReady = false;
let uiReady = false;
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

function normalizeEnv(env) {
  return env === 'classroom' ? 'classroom' : ENV_DEFAULT;
}

function ensureField(build) {
  const f = normalizeField(build && build.field ? build.field.x : undefined, build && build.field ? build.field.y : undefined);
  if (build) build.field = { x: f.x, y: f.y };
  return f;
}

function ensureEnv(build) {
  const env = normalizeEnv(build && build.env);
  if (build) build.env = env;
  return env;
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

function createBuild(name, bricksData = [], field, env = ENV_DEFAULT) {
  const f = normalizeField(field && field.x, field && field.y);
  const build = { id: uid(), name: uniqueName(name), bricks: bricksData.slice(), field: f, env: normalizeEnv(env), createdAt: Date.now(), updatedAt: Date.now() };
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
    const build = { id: uid(), name: 'First build', bricks: [], field: { x: FIELD_DEFAULT, y: FIELD_DEFAULT }, env: ENV_DEFAULT, createdAt: Date.now(), updatedAt: Date.now() };
    store.builds[build.id] = build;
    store.activeId = build.id;
    buildId = build.id;
    saveStore();
  }
  ensureField(store.builds[buildId]);
  ensureEnv(store.builds[buildId]);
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
  build.field = { x: FIELD_X, y: FIELD_Y };
  build.env = normalizeEnv(currentEnv);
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


function box(w, h, d, color, opts = {}) {
  const mat = new THREE.MeshStandardMaterial({ color, roughness: opts.roughness ?? 0.82, metalness: opts.metalness ?? 0, flatShading: !!opts.flat, emissive: opts.emissive || 0x000000, emissiveIntensity: opts.emissiveIntensity || 0 });
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  if (opts.cast !== false) mesh.castShadow = true;
  if (opts.receive !== false) mesh.receiveShadow = true;
  return mesh;
}

function placeBox(parent, w, h, d, color, x, y, z, opts = {}) {
  const m = box(w, h, d, color, opts);
  m.position.set(x, y + h / 2, z);
  parent.add(m);
  return m;
}

function makeLabelTexture(text, bg, fg) {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, 128, 128);
  ctx.strokeStyle = 'rgba(0,0,0,0.12)';
  ctx.lineWidth = 8;
  ctx.strokeRect(4, 4, 120, 120);
  ctx.fillStyle = fg;
  ctx.font = 'bold 78px "Segoe UI", Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, 64, 70);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function addCubicBlocks(parent) {
  const hx = FIELD_X / 2;
  const hz = FIELD_Y / 2;
  const items = [
    ['A', '#f4d44a', '#c43a2f'], ['B', '#4fa3ff', '#ffffff'], ['C', '#7ed957', '#1f5f2a'],
    ['1', '#ff8fb2', '#ffffff'], ['2', '#f5c518', '#7a3d10'], ['3', '#8fd3ff', '#1a4f8a'],
    ['4', '#b18cff', '#ffffff']
  ];
  const spots = [
    [-hx - 4.2, hz * 0.35], [-hx - 6.2, hz * 0.72], [-hx - 3.6, -hz * 0.25],
    [hx + 4.0, hz * 0.55], [hx + 6.0, hz * 0.1], [hx + 4.4, -hz * 0.55], [-hx - 5.4, -hz * 0.7]
  ];
  const size = 1.8;
  items.forEach((it, i) => {
    const sp = spots[i % spots.length];
    const group = new THREE.Group();
    const tex = makeLabelTexture(it[0], it[1], it[2]);
    const mats = [1, 2, 3, 4, 5, 6].map(() => new THREE.MeshStandardMaterial({ color: new THREE.Color(it[1]), roughness: 0.72 }));
    mats[4] = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.72 });
    mats[5] = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.72 });
    const cube = new THREE.Mesh(new THREE.BoxGeometry(size, size, size), mats);
    cube.position.y = size / 2;
    cube.castShadow = true;
    cube.receiveShadow = true;
    cube.rotation.y = (i * 0.35) - 0.5;
    group.add(cube);
    group.position.set(sp[0], GROUND_Y, sp[1]);
    parent.add(group);
  });
}

function addBlockTree(parent, x, z, s) {
  const g = new THREE.Group();
  const trunkMat = 0x8a5a34;
  const leafMat = 0x4ea84a;
  const leafDark = 0x3f8e3f;
  const t = s * 0.9;
  for (let i = 0; i < 3; i++) placeBox(g, t, t, t, trunkMat, 0, GROUND_Y + i * t, 0);
  const topY = GROUND_Y + 3 * t;
  const b = s * 0.95;
  for (let dx = -1; dx <= 1; dx++) {
    for (let dz = -1; dz <= 1; dz++) {
      for (let dy = 0; dy < 2; dy++) {
        if (Math.abs(dx) === 1 && Math.abs(dz) === 1 && dy === 1) continue;
        placeBox(g, b, b, b, (dx + dz + dy) % 2 === 0 ? leafMat : leafDark, dx * b, topY + dy * b, dz * b, { roughness: 0.95 });
      }
    }
  }
  placeBox(g, b, b, b, leafMat, 0, topY + 2 * b, 0, { roughness: 0.95 });
  g.position.set(x, 0, z);
  parent.add(g);
}

function addBlockSlide(parent) {
  const g = new THREE.Group();
  const blue = 0x4fa3ff;
  const yellow = 0xffd23f;
  const pink = 0xff8fb2;
  for (let i = 0; i < 4; i++) placeBox(g, 2.4, 0.35, 2.4, yellow, 0, GROUND_Y + i * 0.9, 0);
  placeBox(g, 2.8, 0.35, 2.8, yellow, 0, GROUND_Y + 3.6, 0);
  for (let i = 0; i < 5; i++) placeBox(g, 1.2, 0.35, 0.8, blue, 0, GROUND_Y + 0.35 + i * 0.72, -1.8);
  for (let i = 0; i < 8; i++) placeBox(g, 2.2, 0.3, 0.8, pink, 0, GROUND_Y + 3.1 - i * 0.38, 1.6 + i * 0.75);
  for (const [x, z] of [[-1.1, -1.1], [1.1, -1.1], [-1.1, 1.1], [1.1, 1.1]]) placeBox(g, 0.35, 3.8, 0.35, blue, x, GROUND_Y, z);
  g.position.set(FIELD_X / 2 + 7, 0, 0);
  g.rotation.y = -Math.PI / 2;
  parent.add(g);
}

function addBlockFence(parent) {
  const hx = FIELD_X / 2 + 1.9;
  const hz = FIELD_Y / 2 + 1.9;
  const post = 0xffcf8a;
  const rail = 0xfff1d8;
  const step = 3.4;
  const nx = Math.max(1, Math.round((hx * 2) / step));
  const nz = Math.max(1, Math.round((hz * 2) / step));
  const posts = [];
  for (let i = 0; i <= nx; i++) { const x = -hx + (i / nx) * hx * 2; posts.push([x, hz], [x, -hz]); }
  for (let i = 1; i < nz; i++) { const z = -hz + (i / nz) * hz * 2; posts.push([hx, z], [-hx, z]); }
  for (const [x, z] of posts) placeBox(parent, 0.35, 2.2, 0.35, post, x, GROUND_Y, z);
  for (const y of [0.75, 1.55]) {
    placeBox(parent, hx * 2 + 0.4, 0.2, 0.18, rail, 0, GROUND_Y + y, hz);
    placeBox(parent, hx * 2 + 0.4, 0.2, 0.18, rail, 0, GROUND_Y + y, -hz);
    placeBox(parent, 0.18, 0.2, hz * 2 + 0.4, rail, hx, GROUND_Y + y, 0);
    placeBox(parent, 0.18, 0.2, hz * 2 + 0.4, rail, -hx, GROUND_Y + y, 0);
  }
}

function addYardProps(parent) {
  addBlockFence(parent);
  const hx = FIELD_X / 2;
  const hz = FIELD_Y / 2;
  const spots = [[-hx - 9, -hz + 2, 1.2], [-hx - 7, hz + 4, 1.0], [hx + 8, hz + 4, 1.15], [hx + 9, -hz - 2, 0.95], [-hx * 0.2, -hz - 10, 1.1], [-hx - 11, 2, 0.85]];
  spots.forEach(([x, z, s]) => addBlockTree(parent, x, z, s));
  addBlockSlide(parent);
  addCubicBlocks(parent);
  for (const [x, z] of [[-hx - 2, hz + 2], [hx + 2, hz + 2], [-hx - 2, -hz - 2], [hx + 2, -hz - 2]]) {
    placeBox(parent, 1.1, 0.7, 1.1, 0x5da85a, x, GROUND_Y, z, { roughness: 0.95 });
    placeBox(parent, 0.8, 0.5, 0.8, 0x76bf6e, x, GROUND_Y + 0.7, z, { roughness: 0.95 });
  }
}

function createSky() {
  const geo = new THREE.SphereGeometry(260, 32, 20);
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

function addClouds(parent) {
  clouds.length = 0;
  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, flatShading: true });
  for (let i = 0; i < 8; i++) {
    const group = new THREE.Group();
    const n = 4 + Math.floor(Math.random() * 4);
    for (let j = 0; j < n; j++) {
      const puff = box(2.2 + Math.random() * 1.8, 1.1 + Math.random() * 0.8, 1.6 + Math.random() * 1.2, 0xffffff, { roughness: 1, flat: true, cast: false, receive: false });
      puff.material = mat;
      puff.position.set((Math.random() - 0.5) * 5.5, (Math.random() - 0.5) * 0.6, (Math.random() - 0.5) * 2.2);
      group.add(puff);
    }
    group.position.set((Math.random() - 0.5) * 180, 28 + Math.random() * 12, (Math.random() - 0.5) * 180);
    group.userData.speed = 0.35 + Math.random() * 0.45;
    clouds.push(group);
    parent.add(group);
  }
}

function addWindow(parent, x, y, z, w, h, axis) {
  const frame = 0xd8c6a8;
  const glassMat = new THREE.MeshStandardMaterial({ color: 0xcfeaff, roughness: 0.08, metalness: 0.05, transparent: true, opacity: 0.45, emissive: 0xdff4ff, emissiveIntensity: 0.55, side: THREE.DoubleSide });
  const depth = 0.25;
  const make = (bw, bh, bd, cx, cy, cz) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(bw, bh, bd), new THREE.MeshStandardMaterial({ color: frame, roughness: 0.7 }));
    m.position.set(cx, cy, cz);
    m.castShadow = false; m.receiveShadow = true;
    parent.add(m);
  };
  if (axis === 'x') {
    make(depth, h, w, x, y, z);
    const glass = new THREE.Mesh(new THREE.BoxGeometry(0.06, h - 0.35, w - 0.35), glassMat);
    glass.position.set(x, y, z); parent.add(glass);
    make(depth + 0.04, h, 0.18, x, y, z);
    make(depth + 0.04, 0.18, w, x, y, z);
  } else {
    make(w, h, depth, x, y, z);
    const glass = new THREE.Mesh(new THREE.BoxGeometry(w - 0.35, h - 0.35, 0.06), glassMat);
    glass.position.set(x, y, z); parent.add(glass);
    make(0.18, h, depth + 0.04, x, y, z);
    make(w, 0.18, depth + 0.04, x, y, z);
  }
  const sun = new THREE.Mesh(new THREE.BoxGeometry(axis === 'x' ? 0.2 : w * 0.9, h * 0.8, axis === 'x' ? w * 0.9 : 0.2), new THREE.MeshBasicMaterial({ color: 0xfff4bf, transparent: true, opacity: 0.18 }));
  sun.position.set(axis === 'x' ? x + (x > 0 ? -0.5 : 0.5) : x, y - 0.2, axis === 'x' ? z : z + (z > 0 ? -0.5 : 0.5));
  parent.add(sun);
}

function addChalkboard(parent, x, y, z) {
  placeBox(parent, 0.25, 4.2, 10.5, 0x7a4e2e, x, y, z);
  placeBox(parent, 0.08, 3.7, 9.8, 0x2f5a3a, x - 0.16, y + 0.22, z, { roughness: 0.95 });
  placeBox(parent, 0.32, 0.18, 10.0, 0xcaa36a, x - 0.14, y - 0.1, z, { roughness: 0.8 });
  placeBox(parent, 0.02, 0.14, 2.2, 0xf4f4ef, x - 0.28, y + 0.9, z - 1.5, { roughness: 0.6, cast: false });
  placeBox(parent, 0.02, 0.14, 1.4, 0xf4f4ef, x - 0.28, y + 0.3, z + 1.2, { roughness: 0.6, cast: false });
  placeBox(parent, 0.02, 0.14, 2.8, 0xf4f4ef, x - 0.28, y - 0.4, z - 0.2, { roughness: 0.6, cast: false });
}

function addTeacherDesk(parent, x, z) {
  placeBox(parent, 5.2, 0.25, 2.4, 0xc58a55, x, GROUND_Y + 2.1, z);
  for (const [dx, dz] of [[-2.2, -0.9], [2.2, -0.9], [-2.2, 0.9], [2.2, 0.9]]) placeBox(parent, 0.28, 2.1, 0.28, 0xa96f42, x + dx, GROUND_Y, z + dz);
  placeBox(parent, 1.2, 0.9, 1.2, 0xd8b07a, x - 3.6, GROUND_Y, z, { roughness: 0.85 });
  placeBox(parent, 1.2, 0.18, 1.2, 0xd8b07a, x - 3.6, GROUND_Y + 1.2, z, { roughness: 0.85 });
  placeBox(parent, 0.16, 1.2, 0.16, 0xa96f42, x - 4.05, GROUND_Y, z - 0.45);
  placeBox(parent, 0.16, 1.2, 0.16, 0xa96f42, x - 3.15, GROUND_Y, z - 0.45);
}

function addStudentDesk(parent, x, z) {
  placeBox(parent, 3.2, 0.2, 1.8, 0xd2a06a, x, GROUND_Y + 1.7, z);
  for (const [dx, dz] of [[-1.3, -0.7], [1.3, -0.7], [-1.3, 0.7], [1.3, 0.7]]) placeBox(parent, 0.2, 1.7, 0.2, 0xb07a4e, x + dx, GROUND_Y, z + dz);
  placeBox(parent, 1.2, 0.16, 1.2, 0xc48a56, x, GROUND_Y + 1.1, z + 1.8);
  placeBox(parent, 0.16, 1.1, 0.16, 0xb07a4e, x - 0.45, GROUND_Y, z + 1.35);
  placeBox(parent, 0.16, 1.1, 0.16, 0xb07a4e, x + 0.45, GROUND_Y, z + 1.35);
  placeBox(parent, 0.16, 1.1, 0.16, 0xb07a4e, x - 0.45, GROUND_Y, z + 2.25);
  placeBox(parent, 0.16, 1.1, 0.16, 0xb07a4e, x + 0.45, GROUND_Y, z + 2.25);
  placeBox(parent, 1.2, 0.9, 0.16, 0xc48a56, x, GROUND_Y + 1.3, z + 2.35);
}

function addAlphabetBlocksClassroom(parent) {
  const hx = FIELD_X / 2;
  const hz = FIELD_Y / 2;
  const items = [['A', '#f2cf4a', '#c43a2f'], ['B', '#6db8ff', '#ffffff'], ['C', '#8bd96a', '#245f2a'], ['1', '#ff9fbe', '#ffffff'], ['2', '#ffd24f', '#7a3d10'], ['3', '#9ad9ff', '#1a4f8a']];
  const spots = [[-hx - 3.2, hz * 0.2], [-hx - 5.0, hz * 0.55], [-hx - 3.8, -hz * 0.3], [hx + 3.2, -hz * 0.1], [hx + 5.0, hz * 0.35], [hx + 3.8, hz * 0.75]];
  const size = 1.6;
  items.forEach((it, i) => {
    const [x, z] = spots[i % spots.length];
    const tex = makeLabelTexture(it[0], it[1], it[2]);
    const mats = [0, 1, 2, 3, 4, 5].map(() => new THREE.MeshStandardMaterial({ color: new THREE.Color(it[1]), roughness: 0.72 }));
    mats[4] = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.72 });
    mats[5] = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.72 });
    const cube = new THREE.Mesh(new THREE.BoxGeometry(size, size, size), mats);
    cube.position.set(x, GROUND_Y + size / 2, z);
    cube.rotation.y = i * 0.4;
    cube.castShadow = true; cube.receiveShadow = true;
    parent.add(cube);
  });
}

function addClassroomProps(parent) {
  const margin = 10;
  const roomW = FIELD_X + margin * 2;
  const roomD = FIELD_Y + margin * 2;
  const wallH = Math.max(16, FIELD_Y * 0.5, 14);
  const wallT = 0.6;
  const floorY = GROUND_Y;
  const hx = roomW / 2;
  const hz = roomD / 2;

  const floor = box(roomW, 0.5, roomD, 0xdabf94, { roughness: 0.95, cast: false });
  floor.position.set(0, floorY - 0.25, 0); floor.receiveShadow = true; parent.add(floor);

  const wallMatColor = 0xefe3c8;
  placeBox(parent, roomW, wallH, wallT, wallMatColor, 0, floorY, -hz);
  placeBox(parent, roomW * 0.62, wallH, wallT, wallMatColor, -roomW * 0.19, floorY, hz);
  placeBox(parent, roomW * 0.18, wallH, wallT, wallMatColor, roomW * 0.41, floorY, hz);
  placeBox(parent, roomW * 0.2, wallH - 7.2, wallT, wallMatColor, roomW * 0.23, floorY + 7.2, hz);
  placeBox(parent, 3.2, 7.0, 0.25, 0x9a623c, roomW * 0.23, floorY, hz - 0.05, { roughness: 0.75 });
  placeBox(parent, 0.3, 0.3, 0.35, 0xf2cf7a, roomW * 0.23 + 1.1, floorY + 3.2, hz + 0.05, { roughness: 0.4, metalness: 0.2, cast: false });

  placeBox(parent, wallT, wallH, roomD, wallMatColor, -hx, floorY, 0);
  placeBox(parent, wallT, wallH, roomD, wallMatColor, hx, floorY, 0);

  const trimY = floorY + wallH - 0.35;
  placeBox(parent, roomW + 0.2, 0.35, 0.35, 0xd8c6a8, 0, trimY, -hz + 0.1, { cast: false });
  placeBox(parent, roomW + 0.2, 0.35, 0.35, 0xd8c6a8, 0, trimY, hz - 0.1, { cast: false });
  placeBox(parent, 0.35, 0.35, roomD + 0.2, 0xd8c6a8, -hx + 0.1, trimY, 0, { cast: false });
  placeBox(parent, 0.35, 0.35, roomD + 0.2, 0xd8c6a8, hx - 0.1, trimY, 0, { cast: false });

  const winY = floorY + wallH * 0.52;
  const winZs = [-roomD * 0.22, roomD * 0.22];
  for (const wz of winZs) {
    addWindow(parent, -hx + 0.02, winY, wz, 5.2, 4.2, 'x');
    addWindow(parent, hx - 0.02, winY, wz, 5.2, 4.2, 'x');
  }
  addWindow(parent, 0, winY + 0.4, -hz + 0.02, 6.5, 3.8, 'z');

  const shaftMat = new THREE.MeshBasicMaterial({ color: 0xfff3b0, transparent: true, opacity: 0.08 });
  for (const [sx, sz, ry] of [[-hx + 2.2, -roomD * 0.22, 0.35], [-hx + 2.2, roomD * 0.22, 0.35], [hx - 2.2, -roomD * 0.22, -0.35], [hx - 2.2, roomD * 0.22, -0.35]]) {
    const shaft = new THREE.Mesh(new THREE.BoxGeometry(4.2, 0.12, 10), shaftMat);
    shaft.position.set(sx, floorY + 0.06, sz);
    shaft.rotation.y = ry;
    parent.add(shaft);
  }

  addChalkboard(parent, -hx + 2.2, floorY + 3.2, -roomD * 0.05);
  addTeacherDesk(parent, -hx + 5.0, -roomD * 0.25);

  const deskX0 = -Math.min(hx - 7, FIELD_X * 0.35);
  const deskX1 = Math.min(hx - 7, FIELD_X * 0.35);
  const deskZs = [roomD * 0.05, roomD * 0.28];
  for (const dz of deskZs) {
    for (let i = 0; i < 3; i++) {
      const t = i / 2;
      const x = deskX0 + (deskX1 - deskX0) * t;
      if (Math.abs(x) < FIELD_X * 0.28 && Math.abs(dz) < FIELD_Y * 0.28) continue;
      addStudentDesk(parent, x, dz);
    }
  }

  addAlphabetBlocksClassroom(parent);

  for (const [lx, lz] of [[-roomW * 0.2, -roomD * 0.1], [roomW * 0.2, -roomD * 0.1], [0, roomD * 0.2]]) {
    placeBox(parent, 3.2, 0.25, 1.0, 0xf7f1d8, lx, floorY + wallH - 0.5, lz, { cast: false, emissive: 0xfff2bf, emissiveIntensity: 0.8 });
    const pl = new THREE.PointLight(0xfff1cc, 0.28, roomW * 0.9, 2);
    pl.position.set(lx, floorY + wallH - 1.2, lz);
    parent.add(pl);
  }
}

function buildStaticScene() {
  staticGroup = new THREE.Group();
  scene.add(staticGroup);
  initStaticScene();
}

function initStaticScene() {
  clouds.length = 0;
  const isClass = currentEnv === 'classroom';
  scene.background = new THREE.Color(isClass ? 0xded6c4 : 0xd7efff);
  scene.fog = isClass ? new THREE.Fog(0xded6c4, 40, 180) : new THREE.Fog(0xe8f7ff, 90, 260);

  if (isClass) {
    const hemi = new THREE.HemisphereLight(0xfff3d8, 0xb89a72, 0.85);
    staticGroup.add(hemi);
    sunLight = new THREE.DirectionalLight(0xffe6a8, 1.9);
    sunLight.position.set(-26, 34, 18);
  } else {
    staticGroup.add(createSky());
    const hemi = new THREE.HemisphereLight(0xe8f6ff, 0x6fb56a, 0.9);
    staticGroup.add(hemi);
    sunLight = new THREE.DirectionalLight(0xfff2d0, 2.4);
    sunLight.position.set(-24, 38, 20);
    addClouds(staticGroup);
  }
  sunLight.castShadow = true;
  sunLight.shadow.mapSize.set(2048, 2048);
  sunLight.shadow.bias = -0.00035;
  sunLight.shadow.normalBias = 0.045;
  staticGroup.add(sunLight);
  staticGroup.add(sunLight.target);

  const fill = new THREE.DirectionalLight(isClass ? 0xfff0cc : 0xbfe0ff, isClass ? 0.35 : 0.5);
  fill.position.set(20, 16, -24);
  staticGroup.add(fill);

  const groundColor = isClass ? 0xcaa97a : 0x74bd68;
  const groundSize = isClass ? 420 : 500;
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(groundSize, groundSize), new THREE.MeshStandardMaterial({ color: groundColor, roughness: 0.96, metalness: 0 }));
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = isClass ? GROUND_Y - 0.02 : GROUND_Y;
  ground.receiveShadow = true;
  staticGroup.add(ground);

  if (isClass) addClassroomProps(staticGroup);
}

function buildWorld() {
  const isClass = currentEnv === 'classroom';
  const padColor = isClass ? 0xcfae84 : 0x8fd07e;
  const plateColor = isClass ? 0xdcc7a1 : 0xa9d6a2;
  const studColor = isClass ? 0xe8d7b8 : 0xb8e0b0;

  const pad = new THREE.Mesh(
    new THREE.BoxGeometry(Math.max(FIELD_X, FIELD_Y) + 18, 0.3, Math.max(FIELD_X, FIELD_Y) + 18),
    new THREE.MeshStandardMaterial({ color: padColor, roughness: 1 })
  );
  pad.position.y = GROUND_Y - 0.15;
  pad.receiveShadow = true;
  pad.castShadow = false;
  worldGroup.add(pad);

  const plateMat = new THREE.MeshStandardMaterial({ color: plateColor, roughness: 0.62, metalness: 0 });
  plateMesh = new THREE.Mesh(new RoundedBoxGeometry(FIELD_X * STUD + 0.7, 0.7, FIELD_Y * STUD + 0.7, 4, 0.16), plateMat);
  plateMesh.position.y = -0.35;
  plateMesh.castShadow = true;
  plateMesh.receiveShadow = true;
  worldGroup.add(plateMesh);

  const studGeo = new THREE.CylinderGeometry(STUD_R, STUD_R, 0.14, 20);
  const studMat = new THREE.MeshStandardMaterial({ color: studColor, roughness: 0.5 });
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

  if (!isClass) addYardProps(worldGroup);
}

function updateFieldSettings() {
  const span = Math.max(FIELD_X, FIELD_Y);
  if (controls) {
    controls.maxDistance = Math.max(120, span * 4.5);
    controls.minDistance = Math.max(6, span * 0.28);
  }
  if (scene && scene.fog) {
    if (currentEnv === 'classroom') {
      scene.fog.near = Math.max(50, span * 2.2);
      scene.fog.far = Math.max(180, span * 6.5);
    } else {
      scene.fog.near = span * 3.2;
      scene.fog.far = Math.max(220, span * 8);
    }
  }
  if (sunLight) {
    const k = Math.max(1, span / 28);
    if (currentEnv === 'classroom') {
      sunLight.position.set(-26 * k, 34 * k, 18 * k);
    } else {
      sunLight.position.set(-24 * k, 38 * k, 20 * k);
    }
    const d = Math.max(24, span * 1.1);
    Object.assign(sunLight.shadow.camera, { left: -d, right: d, top: d, bottom: -d, near: 1, far: Math.max(140, span * 5) });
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

function disposeGroup(group) {
  if (!group) return;
  group.traverse((obj) => {
    if (obj.isMesh) {
      if (obj.geometry) obj.geometry.dispose();
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      mats.forEach((m) => {
        if (!m) return;
        for (const k of ['map', 'emissiveMap', 'roughnessMap', 'normalMap']) {
          if (m[k] && m[k].dispose) m[k].dispose();
        }
        if (m.dispose) m.dispose();
      });
    }
  });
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

function refreshSceneForBuild() {
  if (!scene) return;
  if (staticGroup) {
    disposeGroup(staticGroup);
    scene.remove(staticGroup);
  }
  buildStaticScene();
  if (worldGroup) {
    disposeGroup(worldGroup);
    scene.remove(worldGroup);
  }
  worldGroup = new THREE.Group();
  scene.add(worldGroup);
  buildWorld();
  updateFieldSettings();
}

function initScene() {
  if (sceneReady) {
    refreshSceneForBuild();
    return;
  }
  renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance', preserveDrawingBuffer: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(window.innerWidth, window.innerHeight, false);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.08;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;

  scene = new THREE.Scene();

  camera = new THREE.PerspectiveCamera(42, window.innerWidth / window.innerHeight, 0.1, 600);
  camera.position.copy(viewPos('iso'));

  controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.dampingFactor = 0.075;
  controls.minDistance = 8;
  controls.maxDistance = 120;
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

  buildStaticScene();
  worldGroup = new THREE.Group();
  scene.add(worldGroup);
  buildWorld();
  updateFieldSettings();
  if (!window.__legoResizeBound) {
    window.addEventListener('resize', onResize);
    window.__legoResizeBound = true;
  }
  sceneReady = true;
  sceneReady = true;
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
    env: ensureEnv(build),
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
      const env = normalizeEnv(parsed && parsed.env);
      const build = createBuild(name, normalized, field, env);
      buildId = build.id;
      if (scene) applyEnvironment(env, true);
      else currentEnv = env;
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

function applyEnvironment(env, rebuildStatic = true) {
  currentEnv = normalizeEnv(env);
  if (!scene) return;
  if (rebuildStatic) {
    if (staticGroup) {
      disposeGroup(staticGroup);
      scene.remove(staticGroup);
    }
    buildStaticScene();
  }
  if (worldGroup) rebuildWorld();
}

function switchBuild(id) {
  const target = store.builds[id];
  if (!target) return;
  if (id !== buildId) {
    saveActive();
    buildId = id;
    store.activeId = id;
    const f = ensureField(target);
    const env = ensureEnv(target);
    saveStore();
    FIELD_X = f.x;
    FIELD_Y = f.y;
    applyEnvironment(env, true);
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
  const build = createBuild(uniqueName('Build ' + n), [], { x: FIELD_X, y: FIELD_Y }, currentEnv);
  buildId = build.id;
  store.activeId = build.id;
  saveStore();
  loadBricks([]);
  historyReset();
  syncNameInput();
  updateStats();
  closeModal();
  openSizeGate();
}

function duplicateBuild(id) {
  const src = store.builds[id];
  if (!src) return;
  saveActive();
  const f = ensureField(src);
  const env = ensureEnv(src);
  const build = createBuild(uniqueName(src.name + ' copy'), JSON.parse(JSON.stringify(src.bricks)), { x: f.x, y: f.y }, env);
  buildId = build.id;
  applyField(f.x, f.y);
  if (scene) applyEnvironment(env, true);
  else currentEnv = env;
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
    const env = ensureEnv(next);
    FIELD_X = f.x;
    FIELD_Y = f.y;
    if (scene) applyEnvironment(env, true);
    else currentEnv = env;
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
const gate = { x: FIELD_DEFAULT, y: FIELD_DEFAULT, custom: false, env: ENV_DEFAULT };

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
  const envOptions = document.getElementById('envOptions');
  if (envOptions) {
    envOptions.querySelectorAll('.env-opt').forEach((btn) => {
      btn.classList.toggle('sel', normalizeEnv(btn.dataset.env) === normalizeEnv(gate.env));
    });
  }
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
  gate.env = build ? ensureEnv(build) : currentEnv || ENV_DEFAULT;
  gate.custom = !(f.x === f.y && SIZE_PRESETS.includes(f.x));
  renderGate();
  const el = document.getElementById('sizeGate');
  if (el) el.hidden = false;
}

function startFromGate() {
  const f = gateField();
  FIELD_X = f.x;
  FIELD_Y = f.y;
  currentEnv = normalizeEnv(gate.env);
  const build = currentBuild();
  let removed = 0;
  if (build) {
    build.field = { x: f.x, y: f.y };
    build.env = currentEnv;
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
  const envOptions = document.getElementById('envOptions');
  if (envOptions) {
    envOptions.addEventListener('click', (e) => {
      const btn = e.target.closest('.env-opt');
      if (!btn) return;
      gate.env = normalizeEnv(btn.dataset.env);
      renderGate();
    });
  }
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
  if (loading) { loading.hidden = false; loading.classList.remove('gone'); }
  initScene();
  renderShapes();
  renderColors();
  setTool('build');
  loadBricks(currentBuild() ? currentBuild().bricks : []);
  syncNameInput();
  updateStats();
  if (!uiReady) { initUI(); uiReady = true; }
  frameBuild(true);

  requestAnimationFrame(() => {
    if (!loading) return;
    loading.classList.add('gone');
    setTimeout(() => { if (loading.classList.contains('gone')) loading.hidden = true; }, 500);
  });

  if (!renderer._legoLoopStarted) {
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
    renderer._legoLoopStarted = true;
  }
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
