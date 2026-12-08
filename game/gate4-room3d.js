/* ============================================================
   闸 4 · 档案室（忆）· 直接内嵌 3D 微缩模型
   - 与闸1/闸2/闸3 同一套嵌入方式：ES 模块直接渲染进调用方提供的容器，
     不再使用 <iframe> + postMessage，也不单独维护一套离线预览工具。
   - 布局采用已选定的 V3「四象限枢纽」：中央 hub 四向直通 north/east/west/south，
     不设断口（与闸3的十字错乱不同）。几何/材质/镜头逻辑风格沿用闸1/闸3的写法
     （RoundedBoxGeometry 倒角 + MeshToonMaterial 工具色板 + UnrealBloomPass 柔光）。
   - 设计依据：《房间设计_闸4档案室.md》《房间模型提示词_闸4档案室.md》，
     锚点 id 与 game/flow.js 的 e_archive 节点保持一致，不改动剧情与密码逻辑。
   对外接口：window.Gate4Room3D.init(container) / setView / setActive / resize
             .ready / .view / .settled / .positions / .frames / .camera
   ============================================================ */

import * as THREE from "./lib/three.module.min.js";
import { RoundedBoxGeometry } from "./lib/RoundedBoxGeometry.js";
import { EffectComposer } from "./lib/EffectComposer.js";
import { RenderPass } from "./lib/RenderPass.js";
import { UnrealBloomPass } from "./lib/UnrealBloomPass.js";
import { OutputPass } from "./lib/OutputPass.js";
import { Reflector } from "./lib/Reflector.js";

const POSES = {
  hub: { position: [4.9, 12.6, 11.9], target: [0, 0.6, 0], half: 5.3, width: 5.4 },
  north: { position: [1.1, 8.0, 3.1], target: [0, 0.8, -8.2], half: 4.0, width: 4.9 },
  east: { position: [-0.9, 7.0, 3.0], target: [7.9, 1.3, -0.2], half: 4.1, width: 4.8 },
  west: { position: [-0.2, 8.4, 1.9], target: [-7.9, 0.8, 0.1], half: 4.0, width: 4.7 },
  south: { position: [0.7, 9.4, 2.6], target: [0, 0.7, 8.2], half: 3.85, width: 5.0 },
};

let renderer, scene, camera, composer, container;
let root;
let reducedMotion;
let ready = false;
let active = false;
let view = "hub";
let settled = false;
let transition = null;
let currentHalf = POSES.hub.half;
let currentWidth = POSES.hub.width;
let positions = {};
const targetVec = new THREE.Vector3(0, 1, 0);
let rooms = {}, anchors = {};
const floaters = [];
let particlesN = 0, particleArray = null, origins = [], particleGeo = null;
const haze = [];
let elapsed = 0;
let frames = 0;
let lastPosted = 0;

function buildScene() {
  scene = new THREE.Scene();
  scene.background = new THREE.Color('#1c1a22');
  scene.fog = new THREE.FogExp2('#1c1a22', 0.0115);
  camera = new THREE.OrthographicCamera(-17, 17, 17, -17, 0.1, 180);
  camera.position.set(...POSES.hub.position);

  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.0;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.info.autoReset = false;
  renderer.domElement.style.cssText = "width:100%;height:100%;display:block;touch-action:none;";
  renderer.domElement.setAttribute("aria-hidden", "true");
  container.appendChild(renderer.domElement);
  renderer.domElement.addEventListener("contextmenu", (e) => e.preventDefault());

  const target = new THREE.WebGLRenderTarget(1024, 768, { type: THREE.HalfFloatType, samples: Math.min(4, renderer.capabilities.maxSamples) });
  composer = new EffectComposer(renderer, target);
  composer.addPass(new RenderPass(scene, camera));
  composer.addPass(new UnrealBloomPass(new THREE.Vector2(1024, 768), 0.38, 0.55, 0.92));
  composer.addPass(new OutputPass());

  root = new THREE.Group(); root.name = 'Gate4_Archive_Room'; scene.add(root);
  let seed = 3801;
  const random = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  const gradient = new THREE.DataTexture(new Uint8Array([70, 132, 182, 228]), 4, 1, THREE.RedFormat);
  gradient.minFilter = gradient.magFilter = THREE.NearestFilter; gradient.needsUpdate = true;
  const toon = color => new THREE.MeshToonMaterial({ color, gradientMap: gradient });
  const luminous = (color, level = 1) => new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(level), toneMapped: false });
  const M = {
    ink: toon('#221c29'), black: toon('#100e15'), plum: toon('#463f58'), wall: toon('#766c61'),
    trim: toon('#948a7c'), floor: toon('#5c5247'), navy: toon('#3a3249'),
    brass: toon('#b59c73'), wood: toon('#8e7054'), crate: toon('#b29878'), paper: toon('#cdbd96'),
    ivory: toon('#d7d2c1'), folder: toon('#a9794f'), red: toon('#99535a'), blue: toon('#6c8a9d'),
    rubber: toon('#302c31'),
    warm: luminous('#f0cf9d', 1.02), cold: luminous('#b9d4dd', 0.95),
    glassOff: new THREE.MeshStandardMaterial({ color: '#485665', metalness: 0.2, roughness: 0.34 }),
    metal: new THREE.MeshStandardMaterial({ color: '#aab9ba', roughness: 0.25, metalness: 0.68 }),
  };
  const geoCache = new Map();
  const outlineMat = new THREE.LineBasicMaterial({ color: '#0f0d16', transparent: true, opacity: 0.45 });
  function group(parent, name, x = 0, y = 0, z = 0, ry = 0) {
    const g = new THREE.Group(); g.name = name; g.position.set(x, y, z); g.rotation.y = ry; parent.add(g); return g;
  }
  function cubeGeo(w, h, d, radius = 0.035) {
    const r = Math.min(radius, w / 3, h / 3, d / 3), key = [w, h, d, r].join('|');
    if (!geoCache.has(key)) geoCache.set(key, new RoundedBoxGeometry(w, h, d, 1, r));
    return geoCache.get(key);
  }
  function box(p, w, h, d, x, y, z, mat, radius = 0.035, outline = false) {
    const m = new THREE.Mesh(cubeGeo(w, h, d, radius), mat);
    m.position.set(x, y, z); m.castShadow = m.receiveShadow = true; p.add(m);
    if (outline) m.add(new THREE.LineSegments(new THREE.EdgesGeometry(m.geometry, 35), outlineMat));
    return m;
  }
  function cylinder(p, r, h, x, y, z, mat, segments = 20) {
    const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, h, segments), mat);
    m.position.set(x, y, z); m.castShadow = m.receiveShadow = true; p.add(m); return m;
  }
  function ball(p, r, x, y, z, mat) {
    const m = new THREE.Mesh(new THREE.SphereGeometry(r, 12, 8), mat); m.position.set(x, y, z); p.add(m); return m;
  }
  function rod(p, a, b, r, mat = M.trim) {
    const av = new THREE.Vector3(...a), bv = new THREE.Vector3(...b);
    const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, av.distanceTo(bv), 10), mat);
    m.position.copy(av).add(bv).multiplyScalar(0.5);
    m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), bv.sub(av).normalize());
    m.castShadow = true; p.add(m); return m;
  }
  function texture(w, h, draw) {
    const c = document.createElement('canvas'); c.width = w; c.height = h; draw(c.getContext('2d'), w, h);
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy()); return t;
  }
  function plane(p, w, h, x, y, z, tex, color = '#ffffff') {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map: tex, color, side: THREE.DoubleSide, toneMapped: false }));
    m.position.set(x, y, z); p.add(m); return m;
  }
  function plaque(p, text, sub, w, h, x, y, z, warm = false) {
    const tex = texture(768, 240, (c, cw, ch) => {
      c.fillStyle = warm ? '#36332b' : '#262330'; c.fillRect(0, 0, cw, ch);
      c.strokeStyle = warm ? '#ab9470' : '#8f82a6'; c.lineWidth = 3; c.strokeRect(12, 12, cw - 24, ch - 24);
      c.fillStyle = warm ? '#e3d2ad' : '#d6cce8'; c.textAlign = 'center'; c.textBaseline = 'middle';
      c.font = '600 60px "Microsoft YaHei", sans-serif'; c.fillText(text, cw / 2, sub ? 95 : 125);
      if (sub) { c.font = '23px monospace'; c.fillText(sub, cw / 2, 176); }
    });
    box(p, w + 0.09, h + 0.08, 0.065, x, y, z - 0.035, M.brass, 0.025);
    return plane(p, w, h, x, y, z + 0.003, tex);
  }
  const glowTex = texture(128, 128, c => {
    const g = c.createRadialGradient(64, 64, 0, 64, 64, 64);
    g.addColorStop(0, '#ffffffc0'); g.addColorStop(0.18, '#ffffff48'); g.addColorStop(1, '#ffffff00');
    c.fillStyle = g; c.fillRect(0, 0, 128, 128);
  });
  function glow(p, color, x, y, z, size, opacity = 0.18) {
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color, transparent: true, opacity, depthWrite: false, blending: THREE.AdditiveBlending }));
    s.position.set(x, y, z); s.scale.set(size, size, 1); p.add(s); return s;
  }
  function light(p, color, intensity, range, x, y, z) {
    const l = new THREE.PointLight(color, intensity, range, 2); l.position.set(x, y, z); p.add(l); return l;
  }
  function float(object, amplitude = 0.05, tilt = 0.008) {
    floaters.push({ object, y: object.position.y, z: object.rotation.z, phase: random() * 6.28, amplitude, tilt });
  }
  function anchor(room, id, x, y, z) { anchors[room.name][id] = group(room, 'Anchor_' + id, x, y, z); }
  function fluorescent(p, x, y, z, length = 2.0, warm = false, withLight = true) {
    box(p, length + 0.2, 0.18, 0.32, x, y, z, M.ink, 0.04, true);
    box(p, length, 0.065, 0.09, x, y - 0.115, z + 0.11, warm ? M.warm : M.cold, 0.02);
    if (!withLight) return;
    glow(p, warm ? '#edc591' : '#b4d2d8', x, y - 0.25, z + 0.1, length * 0.72, 0.045);
    light(p, warm ? '#efd0a0' : '#c0dde4', 10, 6.2, x, y - 0.75, z + 0.65);
  }
  function lantern(p, x, z, scale = 1) {
    const g = group(p, 'Emergency_work_lamp', x, 0.4, z); g.scale.setScalar(scale);
    box(g, 0.42, 0.12, 0.35, 0, 0.04, 0, M.brass, 0.045);
    box(g, 0.32, 0.36, 0.27, 0, 0.27, 0, M.ink, 0.02);
    box(g, 0.21, 0.27, 0.02, 0, 0.29, 0.146, M.warm, 0.025);
    glow(g, '#edb578', 0, 0.3, 0.18, 1.55, 0.065);
    light(g, '#f1bd82', 6, 4.8, 0, 0.5, 0.28); return g;
  }
  function railing(p, a, b) {
    rod(p, [a[0], 1.1, a[1]], [b[0], 1.1, b[1]], 0.036, M.brass);
    rod(p, [a[0], 0.74, a[1]], [b[0], 0.74, b[1]], 0.021, M.trim);
    const distance = Math.hypot(b[0] - a[0], b[1] - a[1]);
    for (let i = 0; i <= Math.ceil(distance / 1.1); i++) {
      const f = i / Math.ceil(distance / 1.1), x = THREE.MathUtils.lerp(a[0], b[0], f), z = THREE.MathUtils.lerp(a[1], b[1], f);
      cylinder(p, 0.045, 0.75, x, 0.72, z, M.trim, 10);
      cylinder(p, 0.11, 0.06, x, 0.37, z, M.ink, 12);
    }
  }
  function tiledFloor(p, w, d, y, mat = M.floor) {
    box(p, w + 0.22, 0.3, d + 0.22, 0, y - 0.15, 0, M.navy, 0.04, true);
    const temp = new THREE.Object3D();
    const cells = Math.floor(w) * Math.floor(d), inst = new THREE.InstancedMesh(cubeGeo(0.97, 0.085, 0.97, 0.013), mat, cells);
    let i = 0;
    for (let x = 0; x < Math.floor(w); x++) for (let z = 0; z < Math.floor(d); z++) {
      temp.position.set(x - (Math.floor(w) - 1) / 2, y + 0.03, z - (Math.floor(d) - 1) / 2); temp.updateMatrix(); inst.setMatrixAt(i, temp.matrix);
      inst.setColorAt(i++, new THREE.Color(random() < 0.12 ? '#8d8498' : '#efeade'));
    }
    inst.receiveShadow = true; p.add(inst);
    for (const x of [-w / 2, w / 2]) box(p, 0.07, 0.045, d, x, y + 0.06, 0, M.brass, 0.015);
  }
  function cabinetRow(p, count, x0, spacing, z, inverted = false) {
    for (let i = 0; i < count; i++) {
      const x = x0 + i * spacing;
      const g = group(p, 'Archive_cabinet_' + i, x, inverted ? 3.06 : 0.42, z, inverted ? Math.PI : 0);
      box(g, 0.78, 2.1, 0.62, 0, 1.05, 0, M.folder, 0.045, true);
      for (let j = 0; j < 4; j++) {
        box(g, 0.68, 0.42, 0.045, 0, 0.26 + j * 0.49, 0.335, j % 2 ? M.ivory : M.paper, 0.012);
        box(g, 0.12, 0.03, 0.05, 0, 0.26 + j * 0.49, 0.36, M.brass, 0.006);
      }
      box(g, 0.8, 0.08, 0.64, 0, 2.14, 0, M.trim, 0.015);
    }
  }
  function paperScatter(p, cx, cz, count) {
    const pieces = [];
    for (let i = 0; i < count; i++) {
      const x = cx + (random() - 0.5) * 2.6, z = cz + (random() - 0.5) * 2.0;
      const m = box(p, 0.34 + random() * 0.18, 0.012, 0.44 + random() * 0.16, x, 0.435 + i * 0.004, z, random() < 0.3 ? M.folder : M.paper, 0.004);
      m.rotation.y = random() * Math.PI; pieces.push(m);
    }
    return pieces;
  }
  function doorway(p, x, z, ry, text, closed = false, shade = M.plum) {
    const g = group(p, text, x, 0.39, z, ry);
    for (const side of [-1, 1]) box(g, 0.2, 2.66, 0.37, side * 0.83, 1.33, 0, shade, 0.035, true);
    box(g, 1.87, 0.23, 0.4, 0, 2.73, 0, shade, 0.025, true);
    box(g, 1.86, 0.085, 0.9, 0, -0.006, 0, M.brass, 0.025);
    if (closed) {
      box(g, 1.46, 2.54, 0.12, 0, 1.30, -0.07, M.navy, 0.035);
      box(g, 0.34, 0.05, 0.07, 0.44, 1.17, 0.06, M.brass, 0.013);
      const keypad = group(g, 'Four_digit_keypad', 0.85, 1.05, 0.16);
      box(keypad, 0.30, 0.46, 0.14, 0, 0, 0, M.ink, 0.04);
      const blankDigits = texture(256, 128, c => { c.fillStyle = '#2d2838'; c.fillRect(0, 0, 256, 128); c.fillStyle = '#b7aec6'; c.font = '46px monospace'; c.fillText('– – – –', 10, 78); });
      plane(keypad, 0.23, 0.10, 0, 0.11, 0.072, blankDigits);
      for (let i = 0; i < 9; i++) box(keypad, 0.044, 0.044, 0.03, -0.075 + (i % 3) * 0.075, -0.03 - Math.floor(i / 3) * 0.07, 0.078, M.trim, 0.008);
    }
    if (text) plaque(g, text, '', 1.38, 0.30, 0, 2.73, 0.223);
    return g;
  }
  scene.add(new THREE.HemisphereLight('#d6c9e8', '#4a4160', 2.55));
  const key = new THREE.DirectionalLight('#e6d5b4', 2.65); key.position.set(-4, 22, 12);
  key.castShadow = true; key.shadow.mapSize.set(2048, 2048);
  Object.assign(key.shadow.camera, { left: -17, right: 17, top: 17, bottom: -17, near: 1, far: 55 });
  key.shadow.bias = -0.00025; key.shadow.normalBias = 0.04; key.shadow.radius = 3; scene.add(key);
  const rim = new THREE.DirectionalLight('#ac96d8', 2.0); rim.position.set(-10, 7, -10); scene.add(rim);
  const fill = new THREE.DirectionalLight('#c9d6e8', 1.15); fill.position.set(9, 6, 11); scene.add(fill);
  // 主光在西北上方，朝南的墙面会全落在阴影里，补一盏低强度反向光把南侧提亮
  const bounce = new THREE.DirectionalLight('#d8cbee', 0.85); bounce.position.set(3, 5, 16); scene.add(bounce);
  // 视角在东南上方，朝镜头的外墙只吃到极弱的掠射光，单独补一盏低角度正面光
  const front = new THREE.DirectionalLight('#cfc2e6', 0.7); front.position.set(6, 3.2, 20); scene.add(front);
  scene.add(new THREE.AmbientLight('#8f87a8', 0.9));
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(200, 200), new THREE.MeshStandardMaterial({ color: '#2b2438', roughness: 1 }));
  ground.rotation.x = -Math.PI / 2; ground.position.y = -1.3; ground.receiveShadow = true; scene.add(ground);

  const base = group(root, 'Square_collectible_plinth');
  box(base, 25, 0.35, 25, 0, -1.1, 0, M.ink, 0.2, true);
  box(base, 24.65, 0.75, 24.65, 0, -0.55, 0, M.plum, 0.15, true);
  box(base, 24.7, 0.045, 24.7, 0, -0.25, 0, M.brass, 0.015);
  box(base, 24.5, 0.24, 24.5, 0, -0.07, 0, M.black, 0.07);
  plaque(base, '紙の迷宮', 'B7 / THE PAPER LABYRINTH / GATE 04', 5.6, 0.62, 0, -0.57, 12.34, true);
  plaque(base, '憶 × 4', 'MEMORY DEPOSIT', 1.65, 0.52, 9.2, -0.56, 12.35);

  // ---- 五个房间：hub 四向直通，north/east/west/south 各单开口朝向 hub ----
  const HUB_HALF = 3, GAP = 1.9;
  const WALL_T = 0.26, WALL_H = 3.6, WALL_Y = 3.6 / 2 + 0.28;
  const DOOR_HW = GAP / 2, DOOR_H = 2.44;

  // 一段直墙：a..b 是该段沿墙方向的起止坐标，axis='x' 表示墙沿 X 方向延伸
  function wallRun(g, axis, fixed, a, b, mat = M.plum) {
    const len = Math.abs(b - a), mid = (a + b) / 2;
    if (len < 0.005) return;
    const segW = axis === 'x' ? len : WALL_T;
    const segD = axis === 'x' ? WALL_T : len;
    const put = (w, h, d, along, y, radius) => axis === 'x'
      ? box(g, w, h, d, along, y, fixed, mat, radius, true)
      : box(g, w, h, d, fixed, y, along, mat, radius, true);
    put(segW, WALL_H, segD, mid, WALL_Y, 0.018);
    // 踢脚线 + 顶檐：压住墙脚与墙头，让墙读作「建筑」而不是「浮着的板」
    put(segW + (axis === 'x' ? 0 : 0.07), 0.3, segD + (axis === 'x' ? 0.07 : 0), mid, 0.44, 0.02);
    put(segW + (axis === 'x' ? 0 : 0.09), 0.11, segD + (axis === 'x' ? 0.09 : 0), mid, WALL_Y + WALL_H / 2 - 0.055, 0.02);
  }
  // 带一个居中开口的墙：两段侧墙 + 门楣
  function wallGap(g, axis, fixed, half, mat = M.plum) {
    wallRun(g, axis, fixed, -half, -DOOR_HW, mat);
    wallRun(g, axis, fixed, DOOR_HW, half, mat);
    const ym = DOOR_H + (WALL_Y + WALL_H / 2 - DOOR_H) / 2;
    if (axis === 'x') box(g, DOOR_HW * 2, (WALL_Y + WALL_H / 2) - DOOR_H, WALL_T, 0, ym, fixed, mat, 0.018, true);
    else box(g, WALL_T, (WALL_Y + WALL_H / 2) - DOOR_H, DOOR_HW * 2, fixed, ym, 0, mat, 0.018, true);
  }
  function cornerPost(g, x, z) {
    box(g, WALL_T + 0.1, WALL_H + 0.12, WALL_T + 0.1, x, WALL_Y, z, M.navy, 0.022, true);
  }

  function hub() {
    const g = group(root, 'hub', 0, 0, 0); rooms.hub = g; anchors.hub = {};
    tiledFloor(g, 6, 6, 0.34, M.floor);
    for (const s of [-1, 1]) {
      wallGap(g, 'x', s * HUB_HALF, HUB_HALF);
      wallGap(g, 'z', s * HUB_HALF, HUB_HALF);
    }
    for (const [x, z] of [[-HUB_HALF, -HUB_HALF], [HUB_HALF, -HUB_HALF], [-HUB_HALF, HUB_HALF], [HUB_HALF, HUB_HALF]]) cornerPost(g, x, z);
    doorway(g, 0, -HUB_HALF, 0, '空白档案', false);
    doorway(g, 0, HUB_HALF, Math.PI, '错乱散页', false);
    doorway(g, -HUB_HALF, 0, Math.PI / 2, '镜中档案', false);
    doorway(g, HUB_HALF, 0, -Math.PI / 2, '倒置档案', false);
    const employeeDoor = doorway(g, 0, -0.9, 0, '員工通道', true, M.navy);
    anchor(g, 'door', 0, 1.1, -0.9);
    const rug = box(g, 2.0, 0.025, 1.4, 0, 0.40, 1.6, M.plum, 0.04);
    lantern(g, -2.3, 2.3, 0.95); lantern(g, 2.3, -2.3, 0.95);
    // 记忆衰减的档案堆：贴着东西两墙逐渐变淡
    for (let i = 0; i < 3; i++) {
      const h = 1.45 - i * 0.22;
      for (const sx of [-1, 1]) {
        const c = box(g, 0.5, h, 0.42, sx * (HUB_HALF - 0.55), 0.34 + h / 2, -1.5 + i * 1.4, M.folder, 0.04);
        c.material = c.material.clone();
        c.material.transparent = true; c.material.opacity = Math.max(0.22, 0.82 - i * 0.2);
      }
    }
    return g;
  }
  function leaf(id, cx, cz, w, d, openSide, name, number, bright = false) {
    const g = group(root, id, cx, 0, cz); rooms[id] = g; anchors[id] = {};
    tiledFloor(g, w, d, 0.34, bright ? M.wall : M.navy);
    const hw = w / 2, hd = d / 2;
    for (const side of ['north', 'south', 'west', 'east']) {
      if (side === 'north') side === openSide ? wallGap(g, 'x', -hd, hw) : wallRun(g, 'x', -hd, -hw, hw);
      if (side === 'south') side === openSide ? wallGap(g, 'x', hd, hw) : wallRun(g, 'x', hd, -hw, hw);
      if (side === 'west') side === openSide ? wallGap(g, 'z', -hw, hd) : wallRun(g, 'z', -hw, -hd, hd);
      if (side === 'east') side === openSide ? wallGap(g, 'z', hw, hd) : wallRun(g, 'z', hw, -hd, hd);
    }
    for (const [x, z] of [[-hw, -hd], [hw, -hd], [-hw, hd], [hw, hd]]) cornerPost(g, x, z);
    // 通往枢纽的开口也加一道门套，避免墙头断开处像被切开
    if (openSide === 'south') doorway(g, 0, hd, Math.PI, '', false);
    if (openSide === 'north') doorway(g, 0, -hd, 0, '', false);
    if (openSide === 'east') doorway(g, hw, 0, -Math.PI / 2, '', false);
    if (openSide === 'west') doorway(g, -hw, 0, Math.PI / 2, '', false);
    // 房间铭牌贴在背光墙的内侧
    const inner = WALL_T / 2;
    if (openSide === 'south') plaque(g, name, number, 2.2, 0.46, 0, 2.86, -hd + inner + 0.02, bright);
    if (openSide === 'north') plaque(g, name, number, 2.2, 0.46, 0, 2.86, hd - inner - 0.02, bright);
    if (openSide === 'east') {
      const p = plaque(g, name, number, 2.2, 0.46, -hw + inner + 0.02, 2.86, 0, bright);
      p.rotation.y = Math.PI / 2;
    }
    if (openSide === 'west') {
      const p = plaque(g, name, number, 2.2, 0.46, hw - inner - 0.02, 2.86, 0, bright);
      p.rotation.y = -Math.PI / 2;
    }
    return g;
  }

  hub();
  const north = leaf('north', 0, -7.5, 7, 5, 'south', '白紙の档案', '01 / BLANK FILES');
  const east = leaf('east', 7.5, 0, 5, 6, 'west', '倒吊の棚', '02 / INVERTED SHELF');
  const west = leaf('west', -7.5, 0, 5, 6, 'east', '鏡の档案', '03 / MIRROR ARCHIVE', true);
  const south = leaf('south', 0, 7.5, 7, 5, 'north', '錯乱の日付', '04 / SCATTERED DATES');
  // ---- 枢纽 <-> 四房 连接栈道 ----
  const links = group(root, 'Hub_connectors');
  box(links, 2.0, 0.32, GAP + 0.3, 0, 0.2, -(HUB_HALF + GAP / 2), M.floor, 0.045, true);
  box(links, 2.0, 0.32, GAP + 0.3, 0, 0.2, (HUB_HALF + GAP / 2), M.floor, 0.045, true);
  box(links, GAP + 0.3, 0.32, 2.0, -(HUB_HALF + GAP / 2), 0.2, 0, M.floor, 0.045, true);
  box(links, GAP + 0.3, 0.32, 2.0, (HUB_HALF + GAP / 2), 0.2, 0, M.floor, 0.045, true);

  // ---- north：漂浮空白档案 ----
  cabinetRow(north, 4, -2.55, 1.35, -2.28);
  fluorescent(north, 0, 3.52, -2.1, 2.4);
  const folder = group(north, 'Blank_floating_folder', 0.3, 2.15, -0.6, 0.12);
  box(folder, 0.72, 0.9, 0.06, 0, 0, 0, M.folder, 0.02, true);
  for (const [fx, fy] of [[-0.18, 0.2], [0.05, -0.05], [0.2, 0.18]]) box(folder, 0.16, 0.16, 0.075, fx, fy, 0, M.black, 0.01);
  box(folder, 0.5, 0.1, 0.07, 0, 0.36, 0, M.brass, 0.012);
  float(folder, 0.09, 0.02);
  const pages = group(north, 'Drifting_pages', -1.0, 1.4, 0.4);
  for (let i = 0; i < 3; i++) { const pg = box(pages, 0.32, 0.01, 0.42, (random() - 0.5) * 0.6, i * 0.22, (random() - 0.5) * 0.4, M.paper, 0.005); pg.rotation.y = random() * 2; float(pg, 0.05, 0.015); }
  paperScatter(north, 1.6, 1.4, 4);
  anchor(north, 'mech1', 0.3, 1.9, -0.6);
  anchor(north, 'npc_shiori_n', -2.2, 0.6, 1.5);
  anchor(north, 'npc_lu_n', 2.2, 0.6, 1.5);

  // ---- east：倒吊档案柜（以下坐标均为 east 房间局部坐标，房间组自身已平移到 cx=7.5） ----
  cabinetRow(east, 2, 0.2, 1.3, -1.9);
  fluorescent(east, 0.2, 3.5, -1.3, 2.0);
  // 东区镜头压低后房间内壁偏暗，补一盏靠近开口的暖光
  glow(east, '#edc591', 1.4, 2.5, 1.5, 3.0, 0.05);
  light(east, '#f0d3aa', 11, 6.0, 1.4, 2.7, 1.5);
  const hung = group(east, 'Inverted_cabinet', 0.2, 2.98, 0.9, 0);
  rod(hung, [-0.3, 0.3, -0.25], [-0.3, -0.05, -0.25], 0.028, M.trim);
  rod(hung, [0.3, 0.3, -0.25], [0.3, -0.05, -0.25], 0.028, M.trim);
  const invBody = group(hung, 'Inverted_cabinet_body', 0, -0.4, -0.25, Math.PI);
  box(invBody, 0.86, 1.3, 0.58, 0, 0.65, 0, M.folder, 0.045, true);
  for (let j = 0; j < 3; j++) box(invBody, 0.74, 0.36, 0.05, 0, 0.26 + j * 0.42, 0.295, j % 2 ? M.ivory : M.paper, 0.012);
  plaque(invBody, '水無瀬', '倒置編号', 0.7, 0.26, 0, 1.22, 0.30);
  anchor(east, 'mech2', 0.2, 2.7, 0.9);
  anchor(east, 'npc_qing_e', -1.2, 0.6, 1.9);
  anchor(east, 'npc_lan_e', 1.6, 0.6, 1.9);

  // ---- west：镜中档案室（以下坐标均为 west 房间局部坐标，房间组自身已平移到 cx=-7.5） ----
  const mirrorFrame = group(west, 'Mirror_frame', -2.35, 1.85, 0);
  box(mirrorFrame, 0.12, 3.05, 4.7, 0, 0, 0, M.brass, 0.02, true);
  const mirror = new Reflector(new THREE.PlaneGeometry(4.5, 2.85), { color: '#5b6c86', textureWidth: 768, textureHeight: 768, clipBias: 0.004 });
  mirror.rotation.y = Math.PI / 2;
  mirror.position.set(-2.28, 1.85, 0);
  west.add(mirror);
  // 正交远景里纯反射面会读成一块暗洞，覆一层极淡的玻璃斜光让它看起来是镜子
  const sheen = new THREE.Mesh(
    new THREE.PlaneGeometry(4.5, 2.85),
    new THREE.MeshBasicMaterial({
      map: texture(256, 256, (c, cw, ch) => {
        c.clearRect(0, 0, cw, ch);
        const g = c.createLinearGradient(0, 0, cw, ch);
        g.addColorStop(0, 'rgba(232,238,252,0.85)');
        g.addColorStop(0.28, 'rgba(198,212,240,0.30)');
        g.addColorStop(0.55, 'rgba(170,188,222,0.10)');
        g.addColorStop(1, 'rgba(158,176,212,0.34)');
        c.fillStyle = g; c.fillRect(0, 0, cw, ch);
      }),
      transparent: true, opacity: 0.85, depthWrite: false, toneMapped: false,
    })
  );
  sheen.rotation.y = Math.PI / 2;
  sheen.position.set(-2.26, 1.85, 0);
  sheen.renderOrder = 2;
  west.add(sheen);
  fluorescent(west, -0.5, 3.5, -1.6, 2.0, true);
  const digitPlate = group(west, 'Mirrored_digit_plate', -0.1, 1.1, 1.0, 0.2);
  digitPlate.scale.x = -1;
  plaque(digitPlate, '0', '镜像数字', 0.55, 0.42, 0, 0, 0);
  cabinetRow(west, 2, -1.1, 1.3, 1.9);
  light(west, '#e8d6ff', 12, 6.0, 0.6, 2.6, 0.4);
  glow(west, '#b7a6dd', -1.9, 1.9, 0, 3.0, 0.08);
  // 镜中的「另一间档案室」：在镜面之后放一组左右反转的虚影柜体，让镜面里始终有东西可反射
  const ghost = group(west, 'Mirror_ghost_archive', -2.55, 0, 0);
  ghost.scale.x = -1;
  cabinetRow(ghost, 2, -0.7, 1.3, -1.6);
  box(ghost, 0.1, 2.9, 4.4, -0.42, 1.6, 0, M.navy, 0.02);
  box(ghost, 1.5, 0.08, 0.5, -1.15, 2.1, 1.7, M.trim, 0.02);
  anchor(west, 'mech3', -1.8, 1.85, 0);
  anchor(west, 'npc_shiori_w', 1.1, 0.6, -1.8);

  // ---- south：错乱散页（以下坐标均为 south 房间局部坐标，房间组自身已平移到 cz=7.5） ----
  paperScatter(south, 0, 1.5, 14);
  const dateTag = box(south, 0.5, 0.05, 0.3, 1.2, 0.46, 0.8, M.brass, 0.012);
  cabinetRow(south, 2, -2.6, 1.3, 2.2);
  fluorescent(south, 0, 3.5, 2.3, 2.6, true);
  // 南区正对镜头，顶灯只照到远端，补一盏靠前的中性补光让地面与散页读得出来
  glow(south, '#e6d3b4', 0, 2.6, 1.0, 3.6, 0.04);
  light(south, '#efdcbe', 14, 6.6, -1.0, 2.5, 1.2);
  anchor(south, 'mech4', 0, 0.6, 1.5);
  anchor(south, 'npc_sanae_s', -2.3, 0.6, -0.9);
  anchor(south, 'npc_lu_s', 0, 0.6, -1.1);
  anchor(south, 'npc_lan_s', 2.4, 0.6, -0.9);

  particlesN = 140; particleArray = new Float32Array(particlesN * 3); origins = [];
  for (let i = 0; i < particlesN; i++) {
    const p = [(random() - 0.5) * 20, 0.45 + random() * 4.6, (random() - 0.5) * 24]; origins.push(p); particleArray.set(p, i * 3);
  }
  particleGeo = new THREE.BufferGeometry(); particleGeo.setAttribute('position', new THREE.BufferAttribute(particleArray, 3));
  const particles = new THREE.Points(particleGeo, new THREE.PointsMaterial({ color: '#cdbfe0', map: glowTex, size: 0.057, transparent: true, opacity: 0.44, depthWrite: false, blending: THREE.AdditiveBlending })); root.add(particles);
  for (let i = 0; i < 6; i++) { const s = glow(root, '#8376ab', (random() - 0.5) * 17, 0.15, (random() - 0.5) * 20, 4.0, 0.06); s.scale.y = 0.7; haze.push(s); }
}

// ---------------- 相机（视角切换 / 剖切可见性 / 锚点投影），直接调用，无 postMessage ----------------

function frustum() {
  const w = Math.max(1, container.clientWidth), h = Math.max(1, container.clientHeight);
  const ratio = w / h;
  const half = Math.max(currentHalf, currentWidth / ratio);
  camera.left = -half * ratio; camera.right = half * ratio; camera.top = half; camera.bottom = -half;
  camera.updateProjectionMatrix();
}
function cutaway() {
  for (const [id, roomObj] of Object.entries(rooms)) {
    roomObj.visible = id === view || !!transition;
  }
}
function setView(id, immediate = false) {
  if (!ready || !Object.hasOwn(POSES, id) || (id === view && (transition || settled) && !immediate)) return;
  view = id; settled = false;
  const pose = POSES[id];
  transition = {
    elapsed: 0, duration: immediate || reducedMotion.matches ? 0 : 0.92,
    from: camera.position.clone(), to: new THREE.Vector3(...pose.position),
    targetFrom: targetVec.clone(), targetTo: new THREE.Vector3(...pose.target),
    halfFrom: currentHalf, widthFrom: currentWidth,
  };
  camera.zoom = 1; cutaway(); tick(0);
}
function project() {
  root.updateWorldMatrix(true, true); camera.updateMatrixWorld(true); positions = {};
  for (const [id, object] of Object.entries(anchors[view])) {
    const p = object.getWorldPosition(new THREE.Vector3()).project(camera);
    positions[id] = { x: (p.x + 1) * 50, y: (1 - p.y) * 50, visible: p.z > -1 && p.z < 1 && Math.abs(p.x) < 0.97 && Math.abs(p.y) < 0.91 };
  }
}
function tick(dt) {
  if (!transition) return;
  transition.elapsed += dt;
  const t = transition.duration ? Math.min(1, transition.elapsed / transition.duration) : 1;
  const eased = t * t * (3 - 2 * t);
  camera.position.lerpVectors(transition.from, transition.to, eased);
  targetVec.lerpVectors(transition.targetFrom, transition.targetTo, eased);
  currentHalf = THREE.MathUtils.lerp(transition.halfFrom, POSES[view].half, eased);
  currentWidth = THREE.MathUtils.lerp(transition.widthFrom, POSES[view].width, eased);
  frustum(); camera.lookAt(targetVec);
  if (t === 1) { transition = null; settled = true; cutaway(); }
}

// ---------------- 渲染循环 ----------------

let clock3d = null;
function animate() {
  requestAnimationFrame(animate);
  if (!renderer) return;
  const dt = Math.min(clock3d.getDelta(), 0.08);
  if (document.hidden || !active) return;
  tick(dt);
  elapsed += dt;
  if (!reducedMotion.matches) {
    for (const f of floaters) {
      f.object.position.y = f.y + Math.sin(elapsed * 0.43 + f.phase) * f.amplitude;
      f.object.rotation.z = f.z + Math.cos(elapsed * 0.29 + f.phase) * f.tilt;
    }
    for (let i = 0; i < particlesN; i++) {
      particleArray[i * 3] = origins[i][0] + Math.sin(elapsed * 0.12 + i) * 0.08;
      particleArray[i * 3 + 1] = 0.45 + ((origins[i][1] + elapsed * 0.021) % 4.6);
    }
    particleGeo.attributes.position.needsUpdate = true;
    haze.forEach((s, i) => { s.material.opacity = 0.045 + Math.sin(elapsed * 0.18 + i) * 0.014; });
  }
  renderer.info.reset();
  composer.render();
  // 与闸2/闸3一致：锚点投影限流到约 50ms 一次，避免漂浮锚点每帧抖动导致调查标记定位不稳。
  if (performance.now() - lastPosted > 50) { lastPosted = performance.now(); project(); }
  frames++;
}

// ---------------- 对外接口 ----------------

function init(el) {
  if (renderer) return true; // 已初始化过，场景只建一次
  container = el;
  reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
  try {
    renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
  } catch (e) {
    renderer = null;
    return false;
  }
  buildScene();
  frustum();
  const w = Math.max(1, container.clientWidth), h = Math.max(1, container.clientHeight);
  renderer.setSize(w, h, false);
  composer.setSize(w, h);
  setView("hub", true);
  clock3d = new THREE.Clock();
  if (window.ResizeObserver) new ResizeObserver(resize).observe(container);
  window.addEventListener("resize", resize);
  animate();
  ready = true;
  return true;
}
function setActive(v) {
  active = !!v;
  if (active && ready) { frustum(); project(); }
}
function resize() {
  if (!renderer) return;
  frustum();
  const w = Math.max(1, container.clientWidth), h = Math.max(1, container.clientHeight);
  renderer.setSize(w, h, false);
  composer.setSize(w, h);
}

window.Gate4Room3D = {
  init, setView, setActive, resize,
  get ready() { return ready; },
  get active() { return active; },
  get view() { return view; },
  get settled() { return settled; },
  get positions() { return positions; },
  get frames() { return frames; },
  get camera() { return { position: camera.position.toArray(), target: targetVec.toArray(), zoom: camera.zoom }; },
};
