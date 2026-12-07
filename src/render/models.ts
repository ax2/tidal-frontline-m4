/** 程序化模型：防御塔（随等级/分支变化）与机械海兽。 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { TOWERS, type BranchId, type TowerId } from '../config/towers';
import type { EnemyId } from '../config/enemies';
import { PALETTE, glowMat, mat } from './palette';

/**
 * 把 root 下所有「静态」网格按材质合并成少量网格，显著降低绘制调用。
 * exclude 中的对象（及其子树）会被原样保留，用于需要单独做动画 / 显隐的部件。
 */
export function mergeStatic(root: THREE.Object3D, exclude: Set<THREE.Object3D> = new Set()) {
  root.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(root.matrixWorld).invert();
  const rel = new THREE.Matrix4();
  const buckets = new Map<THREE.Material, { geos: THREE.BufferGeometry[]; cast: boolean; receive: boolean }>();
  const remove: THREE.Mesh[] = [];
  const walk = (o: THREE.Object3D) => {
    if (exclude.has(o)) return;
    const mesh = o as THREE.Mesh;
    if (mesh.isMesh && !Array.isArray(mesh.material) && mesh.geometry) {
      let g = mesh.geometry.clone();
      if (g.index) g = g.toNonIndexed();
      for (const name of Object.keys(g.attributes)) {
        if (name !== 'position' && name !== 'normal' && name !== 'uv') g.deleteAttribute(name);
      }
      if (!g.attributes.normal) g.computeVertexNormals();
      if (!g.attributes.uv) {
        g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
      }
      g.applyMatrix4(rel.multiplyMatrices(inv, mesh.matrixWorld));
      const b = buckets.get(mesh.material as THREE.Material) ?? { geos: [], cast: false, receive: false };
      b.geos.push(g);
      b.cast = b.cast || mesh.castShadow;
      b.receive = b.receive || mesh.receiveShadow;
      buckets.set(mesh.material as THREE.Material, b);
      remove.push(mesh);
    }
    for (const c of [...o.children]) walk(c);
  };
  for (const c of [...root.children]) walk(c);
  for (const m of remove) m.parent?.remove(m);
  for (const [material, b] of buckets) {
    const merged = b.geos.length === 1 ? b.geos[0] : mergeGeometries(b.geos, false);
    if (!merged) continue;
    const mesh = new THREE.Mesh(merged, material);
    mesh.castShadow = b.cast;
    mesh.receiveShadow = b.receive;
    root.add(mesh);
  }
}

/* ------------------------------ 几何缓存 ------------------------------ */
const geoCache = new Map<string, THREE.BufferGeometry>();
const cached = (key: string, make: () => THREE.BufferGeometry) => {
  let g = geoCache.get(key);
  if (!g) { g = make(); geoCache.set(key, g); }
  return g;
};
export const G = {
  box: (w: number, h: number, d: number) => cached(`b${w},${h},${d}`, () => new THREE.BoxGeometry(w, h, d)),
  cyl: (rt: number, rb: number, h: number, seg = 12) => cached(`c${rt},${rb},${h},${seg}`, () => new THREE.CylinderGeometry(rt, rb, h, seg)),
  sph: (r: number, ws = 12, hs = 8) => cached(`s${r},${ws},${hs}`, () => new THREE.SphereGeometry(r, ws, hs)),
  cone: (r: number, h: number, seg = 10) => cached(`k${r},${h},${seg}`, () => new THREE.ConeGeometry(r, h, seg)),
  ico: (r: number, d = 0) => cached(`i${r},${d}`, () => new THREE.IcosahedronGeometry(r, d)),
  torus: (r: number, t: number, seg = 20) => cached(`t${r},${t},${seg}`, () => new THREE.TorusGeometry(r, t, 6, seg))
};

function M(geo: THREE.BufferGeometry, material: THREE.Material, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0): THREE.Mesh {
  const m = new THREE.Mesh(geo, material);
  m.position.set(x, y, z);
  m.rotation.set(rx, ry, rz);
  return m;
}

const shadow = (o: THREE.Object3D) => {
  o.traverse((c) => { if ((c as THREE.Mesh).isMesh) { c.castShadow = true; } });
};

/* ==================================================================== */
/* 防御塔                                                                */
/* ==================================================================== */

export interface TowerModel {
  group: THREE.Group;
  turret: THREE.Group;
  /** 需要做后坐力的部件 */
  recoilParts: THREE.Object3D[];
  /** 旋转部件（雷达/线圈） */
  spinners: THREE.Object3D[];
  /** 蓄能发光部件 */
  glowParts: THREE.Mesh[];
  muzzleY: number;
  level: number;
  branch: BranchId | null;
}

const DARK = () => mat(PALETTE.metalDark, { rough: 0.5, metal: 0.6, flat: true });
const MID = () => mat(PALETTE.metal, { rough: 0.55, metal: 0.55, flat: true });
const LIGHT = () => mat(PALETTE.metalLight, { rough: 0.45, metal: 0.65, flat: true });

function pedestal(color: number, radius = 1.15, h = 0.55): THREE.Group {
  const g = new THREE.Group();
  g.add(M(G.cyl(radius, radius * 1.18, h, 8), DARK(), 0, h / 2, 0));
  g.add(M(G.cyl(radius * 0.78, radius * 0.9, 0.18, 8), MID(), 0, h + 0.09, 0));
  const ring = M(G.torus(radius * 0.82, 0.06, 20), glowMat(color, 1.4), 0, h + 0.2, 0, Math.PI / 2);
  g.add(ring);
  return g;
}

export function buildTowerModel(type: TowerId, level: number, branch: BranchId | null): TowerModel {
  const def = TOWERS[type];
  const color = def.color;
  const group = new THREE.Group();
  const turret = new THREE.Group();
  const recoilParts: THREE.Object3D[] = [];
  const spinners: THREE.Object3D[] = [];
  const glowParts: THREE.Mesh[] = [];
  const energy = () => glowMat(color, 1.7);
  let muzzleY = 1.6;

  group.add(pedestal(color, type === 'radar' ? 1.25 : 1.15));

  if (type === 'rapid') {
    const housing = M(G.cyl(0.62, 0.72, 0.6, 10), MID(), 0, 0.35, 0);
    turret.add(housing);
    turret.add(M(G.box(1.0, 0.5, 1.1), LIGHT(), 0, 0.8, -0.1));
    const n = level >= 3 ? 3 : 2;
    const len = 1.1 + level * 0.12;
    const barrelGroup = new THREE.Group();
    for (let i = 0; i < n; i++) {
      const off = (i - (n - 1) / 2) * 0.32;
      barrelGroup.add(M(G.cyl(0.085, 0.085, len, 8), DARK(), off, 0.82, len / 2 + 0.2, Math.PI / 2));
      barrelGroup.add(M(G.cyl(0.11, 0.11, 0.14, 8), energy(), off, 0.82, len + 0.18, Math.PI / 2));
    }
    turret.add(barrelGroup);
    recoilParts.push(barrelGroup);
    if (level >= 2) turret.add(M(G.box(1.25, 0.34, 0.5), DARK(), 0, 0.82, -0.55));
    if (level >= 3) {
      turret.add(M(G.box(0.28, 0.28, 0.9), DARK(), 0.55, 1.1, -0.1));
      turret.add(M(G.box(0.28, 0.28, 0.9), DARK(), -0.55, 1.1, -0.1));
    }
    if (branch === 'A') {
      // 穿甲：加长炮管 + 装甲护盾
      turret.add(M(G.box(1.35, 0.7, 0.2), LIGHT(), 0, 0.85, 0.75));
      turret.add(M(G.cyl(0.13, 0.13, 0.5, 8), energy(), 0, 1.15, 0.9, Math.PI / 2));
      if (level >= 5) {
        const core = M(G.sph(0.24, 10, 8), glowMat(0xfff2b0, 2.2), 0, 1.35, -0.3);
        turret.add(core); glowParts.push(core);
        turret.add(M(G.box(0.2, 0.5, 1.2), LIGHT(), 0.72, 0.9, 0.1), M(G.box(0.2, 0.5, 1.2), LIGHT(), -0.72, 0.9, 0.1));
      }
    } else if (branch === 'B') {
      // 弹幕：多联装发射器
      for (const s of [-1, 1]) {
        const pod = new THREE.Group();
        pod.add(M(G.box(0.5, 0.5, 0.9), LIGHT(), 0, 0, 0));
        for (let i = 0; i < 4; i++) pod.add(M(G.cyl(0.07, 0.07, 0.2, 6), energy(), ((i % 2) - 0.5) * 0.24, (Math.floor(i / 2) - 0.5) * 0.24, 0.5, Math.PI / 2));
        pod.position.set(s * 0.85, 0.85, 0.05);
        turret.add(pod);
        recoilParts.push(pod);
      }
      if (level >= 5) {
        const ring = M(G.torus(0.9, 0.07, 24), glowMat(0xffe08a, 2.0), 0, 0.9, 0.2, 0);
        turret.add(ring); spinners.push(ring); glowParts.push(ring);
      }
    }
    muzzleY = 1.45;
  } else if (type === 'mortar') {
    turret.add(M(G.cyl(0.85, 0.95, 0.45, 10), MID(), 0, 0.3, 0));
    const tube = new THREE.Group();
    const tilt = 0.75;
    tube.add(M(G.cyl(0.34, 0.4, 1.7 + level * 0.1, 12), DARK(), 0, 0, 0.5, Math.PI / 2 - tilt));
    tube.add(M(G.cyl(0.42, 0.42, 0.22, 12), LIGHT(), 0, 0.28, 0.95, Math.PI / 2 - tilt));
    tube.add(M(G.cyl(0.2, 0.2, 0.1, 10), glowMat(color, 1.8), 0, 0.58, 1.22, Math.PI / 2 - tilt));
    tube.position.set(0, 0.75, 0);
    turret.add(tube);
    recoilParts.push(tube);
    if (level >= 2) turret.add(M(G.box(0.3, 0.9, 0.3), LIGHT(), 0.85, 0.6, -0.2), M(G.box(0.3, 0.9, 0.3), LIGHT(), -0.85, 0.6, -0.2));
    if (level >= 3) {
      turret.add(M(G.box(1.5, 0.25, 0.7), DARK(), 0, 0.5, -0.55));
      turret.add(M(G.cyl(0.16, 0.16, 0.5, 8), energy(), 0.55, 1.0, -0.5));
    }
    if (branch === 'A') {
      const blast = M(G.cyl(0.55, 0.55, 0.2, 12), glowMat(0xffb36b, 2.0), 0, 1.15, 1.05, Math.PI / 2 - tilt);
      turret.add(blast); glowParts.push(blast);
      if (level >= 5) {
        for (const s of [-1, 1]) turret.add(M(G.box(0.22, 0.7, 1.1), LIGHT(), s * 0.75, 0.95, 0.3, 0.3));
        const ring = M(G.torus(0.62, 0.06, 20), glowMat(0xffd27a, 2.2), 0, 0.95, 0.75, Math.PI / 2 - tilt);
        turret.add(ring); spinners.push(ring);
      }
    } else if (branch === 'B') {
      for (const s of [-1, 1]) {
        const tank = M(G.cyl(0.24, 0.24, 0.8, 10), mat(0x8a2f1c, { rough: 0.5, metal: 0.4 }), s * 0.75, 0.85, -0.25);
        turret.add(tank);
        const cap = M(G.sph(0.2, 8, 6), glowMat(0xff8a3d, 1.9), s * 0.75, 1.28, -0.25);
        turret.add(cap); glowParts.push(cap);
      }
      if (level >= 5) {
        const nozzle = M(G.cone(0.3, 0.5, 8), glowMat(0xffb36b, 2.2), 0, 1.3, 1.15, -0.7);
        turret.add(nozzle); glowParts.push(nozzle);
      }
    }
    muzzleY = 1.9;
  } else if (type === 'frost') {
    turret.add(M(G.sph(0.7, 12, 8), MID(), 0, 0.45, 0));
    const tank = M(G.cyl(0.34, 0.34, 1.0, 12), mat(0xd8f4ff, { rough: 0.3, metal: 0.2 }), 0, 1.15, -0.35);
    turret.add(tank);
    const nozzle = new THREE.Group();
    nozzle.add(M(G.cone(0.26, 0.9, 10), LIGHT(), 0, 0, 0.6, Math.PI / 2));
    nozzle.add(M(G.torus(0.22, 0.05, 16), energy(), 0, 0, 0.95));
    nozzle.add(M(G.sph(0.16, 8, 6), glowMat(0xd8f8ff, 2.2), 0, 0, 1.02));
    nozzle.position.set(0, 0.8, 0.25);
    turret.add(nozzle);
    recoilParts.push(nozzle);
    if (level >= 2) for (const s of [-1, 1]) turret.add(M(G.cyl(0.12, 0.12, 0.9, 8), mat(0xbfe9ff, { rough: 0.3 }), s * 0.55, 0.9, -0.2));
    if (level >= 3) {
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2;
        const cr = M(G.cone(0.1, 0.5, 5), glowMat(0xbff3ff, 1.9), Math.cos(a) * 0.72, 0.55, Math.sin(a) * 0.72);
        turret.add(cr);
      }
    }
    if (branch === 'A') {
      // 深度冻结：巨型冰晶核心
      const crystal = M(G.ico(0.5, 0), glowMat(0x9be8ff, 2.0), 0, 1.75, -0.35);
      crystal.scale.set(0.7, 1.4, 0.7);
      turret.add(crystal); spinners.push(crystal); glowParts.push(crystal);
      if (level >= 5) for (let i = 0; i < 5; i++) {
        const a = (i / 5) * Math.PI * 2;
        const c2 = M(G.ico(0.22, 0), glowMat(0xd8f8ff, 2.2), Math.cos(a) * 0.75, 1.5, -0.35 + Math.sin(a) * 0.75);
        c2.scale.set(0.7, 1.5, 0.7);
        turret.add(c2); spinners.push(c2);
      }
    } else if (branch === 'B') {
      // 广域寒潮：环形发射环
      const ring = M(G.torus(1.0, 0.1, 28), glowMat(0x9be8ff, 1.9), 0, 0.95, 0, Math.PI / 2);
      turret.add(ring); spinners.push(ring); glowParts.push(ring);
      if (level >= 5) {
        const ring2 = M(G.torus(1.25, 0.07, 28), glowMat(0xd8f8ff, 2.2), 0, 0.7, 0, Math.PI / 2);
        turret.add(ring2); spinners.push(ring2);
      }
    }
    muzzleY = 1.35;
  } else if (type === 'tesla') {
    turret.add(M(G.cyl(0.7, 0.85, 0.5, 10), MID(), 0, 0.3, 0));
    const coilCount = 2 + level;
    for (let i = 0; i < coilCount; i++) {
      const y = 0.7 + i * 0.28;
      turret.add(M(G.torus(0.55 - i * 0.05, 0.07, 20), LIGHT(), 0, y, 0, Math.PI / 2));
      turret.add(M(G.torus(0.5 - i * 0.05, 0.03, 20), energy(), 0, y + 0.1, 0, Math.PI / 2));
    }
    const topY = 0.8 + coilCount * 0.28;
    const ball = M(G.sph(0.34 + level * 0.03, 14, 10), glowMat(0xd9c2ff, 2.2), 0, topY, 0);
    turret.add(ball); glowParts.push(ball); spinners.push(ball);
    turret.add(M(G.cyl(0.12, 0.2, 0.5, 8), DARK(), 0, topY - 0.35, 0));
    if (branch === 'A') {
      for (const s of [-1, 1]) {
        const rod = M(G.cyl(0.06, 0.06, 1.2, 6), DARK(), s * 0.85, topY - 0.3, 0, 0, 0, s * 0.25);
        const tip = M(G.sph(0.14, 8, 6), glowMat(0xd9c2ff, 2.2), s * 1.0, topY + 0.3, 0);
        turret.add(rod, tip); glowParts.push(tip);
      }
      if (level >= 5) {
        const arc = M(G.torus(0.95, 0.05, 28), glowMat(0xe8d8ff, 2.4), 0, topY + 0.1, 0, Math.PI / 2);
        turret.add(arc); spinners.push(arc);
      }
    } else if (branch === 'B') {
      const prong = M(G.cone(0.22, 1.0, 8), DARK(), 0, topY + 0.5, 0);
      turret.add(prong);
      const focus = M(G.sph(0.2, 10, 8), glowMat(0xffffff, 2.6), 0, topY + 1.0, 0);
      turret.add(focus); glowParts.push(focus);
      if (level >= 5) for (const s of [-1, 1]) {
        const p2 = M(G.cone(0.14, 0.8, 6), LIGHT(), s * 0.5, topY + 0.4, 0, 0, 0, -s * 0.5);
        turret.add(p2);
      }
    }
    muzzleY = topY;
  } else if (type === 'rail') {
    turret.add(M(G.box(1.1, 0.6, 1.3), MID(), 0, 0.45, 0));
    const len = 1.8 + level * 0.25 + (branch === 'A' ? 0.9 : 0);
    const gun = new THREE.Group();
    for (const s of [-1, 1]) {
      gun.add(M(G.box(0.14, 0.34, len), LIGHT(), s * 0.2, 0, len / 2 + 0.1));
      gun.add(M(G.box(0.06, 0.2, len), DARK(), s * 0.1, 0, len / 2 + 0.1));
    }
    gun.add(M(G.box(0.26, 0.08, len), glowMat(color, 1.6), 0, 0, len / 2 + 0.1));
    for (let i = 0; i < 3 + level; i++) {
      gun.add(M(G.box(0.62, 0.5, 0.1), DARK(), 0, 0, 0.5 + (i * len) / (3 + level)));
    }
    gun.position.set(0, 0.95, 0);
    turret.add(gun);
    recoilParts.push(gun);
    if (level >= 2) turret.add(M(G.box(0.3, 0.7, 0.6), LIGHT(), 0.7, 0.7, -0.35), M(G.box(0.3, 0.7, 0.6), LIGHT(), -0.7, 0.7, -0.35));
    if (level >= 3) {
      const cap = M(G.cyl(0.3, 0.3, 0.9, 10), energy(), 0, 1.45, -0.45, Math.PI / 2);
      turret.add(cap); glowParts.push(cap);
    }
    if (branch === 'A') {
      const scope = M(G.cyl(0.14, 0.14, 0.9, 8), DARK(), 0.35, 1.4, 0.3, Math.PI / 2);
      const lens = M(G.sph(0.16, 8, 6), glowMat(0xff6b6b, 2.2), 0.35, 1.4, 0.78);
      turret.add(scope, lens); glowParts.push(lens);
      if (level >= 5) {
        for (const s of [-1, 1]) {
          const fin = M(G.box(0.08, 0.6, 1.4), LIGHT(), s * 0.42, 0.2, len * 0.7);
          gun.add(fin);
        }
        const core = M(G.ico(0.26, 0), glowMat(0xd8fbff, 2.4), 0, 1.5, -0.45);
        turret.add(core); spinners.push(core);
      }
    } else if (branch === 'B') {
      for (const s of [-1, 1]) {
        const rail2 = M(G.box(0.1, 0.26, len * 0.9), LIGHT(), s * 0.42, 0, len * 0.5);
        gun.add(rail2);
      }
      if (level >= 5) {
        const ring = M(G.torus(0.5, 0.07, 20), glowMat(0xd8fbff, 2.2), 0, 0, len * 0.95);
        gun.add(ring); glowParts.push(ring);
      }
    }
    muzzleY = 1.55;
  } else {
    // 雷达支援塔
    turret.add(M(G.cyl(0.55, 0.75, 0.9, 8), MID(), 0, 0.55, 0));
    const dishGroup = new THREE.Group();
    const dish = M(new THREE.SphereGeometry(1.05 + level * 0.08, 16, 10, 0, Math.PI * 2, 0, Math.PI / 2.6), mat(PALETTE.white, { rough: 0.35, metal: 0.3, flat: true }), 0, 0.2, 0, -Math.PI / 2.4);
    const feed = M(G.cyl(0.05, 0.05, 0.9, 6), LIGHT(), 0, 0.45, 0.35, Math.PI / 2.4);
    dishGroup.add(dish, feed);
    dishGroup.position.set(0, 1.55, 0);
    turret.add(dishGroup);
    spinners.push(dishGroup);
    if (level >= 2) for (const s of [-1, 1]) turret.add(M(G.box(0.2, 0.8, 0.2), LIGHT(), s * 0.75, 0.7, 0));
    if (level >= 3) {
      const ant = M(G.cyl(0.04, 0.04, 1.3, 6), LIGHT(), 0, 1.7, -0.7);
      const tip = M(G.sph(0.12, 8, 6), energy(), 0, 2.4, -0.7);
      turret.add(ant, tip); glowParts.push(tip);
    }
    if (branch === 'A') {
      const dish2 = M(new THREE.SphereGeometry(0.7, 12, 8, 0, Math.PI * 2, 0, Math.PI / 2.6), mat(PALETTE.white, { rough: 0.35, flat: true }), 0, 0.2, 0, -Math.PI / 2.4);
      const g2 = new THREE.Group();
      g2.add(dish2);
      g2.position.set(0, 1.25, 0.85);
      g2.rotation.y = 0.6;
      turret.add(g2); spinners.push(g2);
      if (level >= 5) {
        const halo = M(G.torus(1.5, 0.06, 30), glowMat(0xbfffe0, 2.0), 0, 1.2, 0, Math.PI / 2);
        turret.add(halo); spinners.push(halo);
      }
    } else if (branch === 'B') {
      const eye = M(G.sph(0.3, 12, 10), glowMat(0xff8a8a, 2.2), 0, 2.35, 0);
      turret.add(eye); glowParts.push(eye);
      if (level >= 5) {
        const beamRing = M(G.torus(1.7, 0.05, 30), glowMat(0xffb0b0, 2.0), 0, 0.95, 0, Math.PI / 2);
        turret.add(beamRing); spinners.push(beamRing);
      }
    }
    muzzleY = 2.2;
  }

  // 等级灯条
  for (let i = 0; i < level; i++) {
    const a = (i / 5) * Math.PI * 2 + 0.6;
    const pip = M(G.box(0.14, 0.14, 0.14), glowMat(0xffffff, 1.8), Math.cos(a) * 1.02, 0.42, Math.sin(a) * 1.02);
    group.add(pip);
  }

  turret.position.y = 0.75;
  group.add(turret);
  shadow(group);
  // 合并静态部件（保留需要单独动画的后坐 / 旋转 / 发光部件）
  const keep = new Set<THREE.Object3D>([...recoilParts, ...spinners, ...glowParts]);
  mergeStatic(turret, keep);
  mergeStatic(group, new Set<THREE.Object3D>([...keep, turret]));
  return { group, turret, recoilParts, spinners, glowParts, muzzleY, level, branch };
}

/* ==================================================================== */
/* 敌人                                                                  */
/* ==================================================================== */

export interface EnemyModel {
  group: THREE.Group;
  body: THREE.Group;
  /** 需要做动画的部件 */
  parts: { obj: THREE.Object3D; kind: 'leg' | 'rotor' | 'tentacle' | 'wing' | 'bob' | 'claw'; phase: number }[];
  /** 血条高度 */
  barY: number;
  /** 护盾罩 */
  shield: THREE.Mesh;
  /** 冰封外壳 */
  ice: THREE.Mesh;
  /** 标记/减速光环 */
  ring: THREE.Mesh;
  ringMat: THREE.MeshBasicMaterial;
  /** 弱点核心（Boss） */
  core: THREE.Mesh | null;
  type: EnemyId;
}

function indicators(g: THREE.Group, radius: number): Pick<EnemyModel, 'shield' | 'ice' | 'ring' | 'ringMat'> {
  const shield = new THREE.Mesh(G.sph(1, 16, 12), new THREE.MeshBasicMaterial({ color: 0x6fe0ff, transparent: true, opacity: 0.28, depthWrite: false, blending: THREE.AdditiveBlending }));
  shield.scale.setScalar(radius * 1.75);
  shield.position.y = radius * 0.9;
  shield.visible = false;
  const ice = new THREE.Mesh(G.ico(1, 0), new THREE.MeshStandardMaterial({ color: 0xbfefff, transparent: true, opacity: 0.55, roughness: 0.1, metalness: 0.2, flatShading: true, emissive: 0x4fb8e8, emissiveIntensity: 0.4 }));
  ice.scale.set(radius * 1.5, radius * 1.7, radius * 1.5);
  ice.position.y = radius * 0.85;
  ice.visible = false;
  const ringMat = new THREE.MeshBasicMaterial({ color: 0xff5a5a, transparent: true, opacity: 0.85, side: THREE.DoubleSide, depthWrite: false });
  const ring = new THREE.Mesh(G.torus(1, 0.06, 24), ringMat);
  ring.rotation.x = Math.PI / 2;
  ring.scale.setScalar(radius * 1.7);
  ring.position.y = 0.12;
  ring.visible = false;
  g.add(shield, ice, ring);
  return { shield, ice, ring, ringMat };
}

export function buildEnemyModel(type: EnemyId, elite: boolean): EnemyModel {
  const group = new THREE.Group();
  const body = new THREE.Group();
  group.add(body);
  const parts: EnemyModel['parts'] = [];
  const r = { grunt: 0.55, crab: 0.5, turtle: 0.85, shield: 0.6, repair: 0.6, drone: 0.5, jelly: 0.7, mini: 0.36, raider: 0.75, bossCrab: 2.0, bossManta: 2.2, bossLeviathan: 2.8 }[type];
  const add = (obj: THREE.Object3D, kind: EnemyModel['parts'][number]['kind'], phase = 0) => { parts.push({ obj, kind, phase }); return obj; };
  let core: THREE.Mesh | null = null;
  const shell = mat(0x9db0c8, { rough: 0.55, metal: 0.15, flat: true });
  const dark = mat(0x55637a, { rough: 0.6, metal: 0.2, flat: true });

  if (type === 'grunt') {
    const torso = M(G.box(0.62, 0.6, 0.42), shell, 0, 0.95, 0);
    const head = M(G.box(0.4, 0.32, 0.38), dark, 0, 1.42, 0.02);
    const visor = M(G.box(0.32, 0.1, 0.06), glowMat(0xff5a3d, 2.2), 0, 1.44, 0.2);
    const gun = M(G.cyl(0.07, 0.07, 0.7, 6), dark, 0.4, 0.95, 0.25, Math.PI / 2);
    const legL = M(G.box(0.18, 0.62, 0.2), dark, -0.18, 0.33, 0);
    const legR = M(G.box(0.18, 0.62, 0.2), dark, 0.18, 0.33, 0);
    body.add(torso, head, visor, gun, add(legL, 'leg', 0), add(legR, 'leg', Math.PI));
  } else if (type === 'crab') {
    const carapace = M(G.sph(0.45, 10, 6), mat(0xff9a6c, { rough: 0.55, metal: 0.15, flat: true }), 0, 0.45, 0);
    carapace.scale.set(1.25, 0.55, 1.0);
    body.add(carapace);
    body.add(M(G.sph(0.08, 6, 5), glowMat(0xffffff, 2.2), -0.18, 0.6, 0.38), M(G.sph(0.08, 6, 5), glowMat(0xffffff, 2.2), 0.18, 0.6, 0.38));
    for (let i = 0; i < 6; i++) {
      const side = i % 2 === 0 ? -1 : 1;
      const leg = M(G.box(0.5, 0.08, 0.1), dark, side * 0.55, 0.28, (Math.floor(i / 2) - 1) * 0.3, 0, 0, side * -0.5);
      body.add(add(leg, 'leg', i * 1.1));
    }
    for (const s of [-1, 1]) {
      const claw = M(G.box(0.26, 0.2, 0.36), mat(0xff9a6c, { rough: 0.55, metal: 0.15, flat: true }), s * 0.5, 0.45, 0.5);
      body.add(add(claw, 'claw', s));
    }
  } else if (type === 'turtle') {
    const shellM = M(G.sph(0.9, 12, 8), mat(0x7fae8c, { rough: 0.6, metal: 0.15, flat: true }), 0, 0.7, 0);
    shellM.scale.set(1.0, 0.7, 1.25);
    body.add(shellM);
    body.add(M(G.box(1.3, 0.25, 1.6), dark, 0, 0.45, 0));
    for (let i = 0; i < 4; i++) {
      const plate = M(G.box(0.55, 0.14, 0.6), mat(0xb4cbb8, { rough: 0.5, metal: 0.2, flat: true }), (i % 2 ? 1 : -1) * 0.45, 1.2, (i < 2 ? 1 : -1) * 0.5);
      body.add(plate);
    }
    const head = M(G.box(0.5, 0.4, 0.5), dark, 0, 0.7, 1.15);
    body.add(head, M(G.box(0.36, 0.1, 0.06), glowMat(0xff5a3d, 2.0), 0, 0.78, 1.42));
    for (let i = 0; i < 4; i++) {
      const leg = M(G.cyl(0.2, 0.24, 0.5, 8), dark, (i % 2 ? 1 : -1) * 0.75, 0.25, (i < 2 ? 1 : -1) * 0.75);
      body.add(add(leg, 'leg', i * 1.6));
    }
  } else if (type === 'shield') {
    const torso = M(G.box(0.6, 0.7, 0.45), shell, 0, 0.95, 0);
    const head = M(G.sph(0.24, 10, 8), dark, 0, 1.5, 0);
    const eye = M(G.sph(0.1, 8, 6), glowMat(0x6fe0ff, 2.4), 0, 1.5, 0.2);
    body.add(torso, head, eye);
    const emitter = M(G.cyl(0.12, 0.2, 0.4, 8), glowMat(0x6fe0ff, 1.8), 0, 1.95, 0);
    body.add(add(emitter, 'bob', 0));
    for (const s of [-1, 1]) {
      const leg = M(G.box(0.2, 0.6, 0.22), dark, s * 0.2, 0.3, 0);
      body.add(add(leg, 'leg', s > 0 ? 0 : Math.PI));
    }
  } else if (type === 'repair') {
    const pod = M(G.sph(0.45, 12, 8), mat(0x6f9c86, { rough: 0.5, metal: 0.15, flat: true }), 0, 0.9, 0);
    const cross1 = M(G.box(0.5, 0.14, 0.08), glowMat(0x7dffb0, 2.2), 0, 0.9, 0.42);
    const cross2 = M(G.box(0.14, 0.5, 0.08), glowMat(0x7dffb0, 2.2), 0, 0.9, 0.42);
    body.add(add(pod, 'bob', 0), cross1, cross2);
    const arm = M(G.box(0.1, 0.1, 0.7), dark, 0.3, 0.7, 0.35);
    body.add(add(arm, 'claw', 0));
    const ringM = M(G.torus(0.75, 0.05, 20), glowMat(0x7dffb0, 1.6), 0, 0.5, 0, Math.PI / 2);
    body.add(add(ringM, 'rotor', 0));
  } else if (type === 'drone') {
    const hub = M(G.sph(0.3, 10, 8), dark, 0, 0, 0);
    hub.scale.set(1, 0.6, 1);
    body.add(hub, M(G.sph(0.12, 8, 6), glowMat(0xb38bff, 2.4), 0, -0.05, 0.25));
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
      const arm = M(G.box(0.5, 0.05, 0.08), dark, Math.cos(a) * 0.32, 0, Math.sin(a) * 0.32, 0, -a, 0);
      const rotor = M(G.cyl(0.24, 0.24, 0.03, 10), mat(0xe6edf5, { rough: 0.3, metal: 0.2, transparent: true, opacity: 0.7 }), Math.cos(a) * 0.55, 0.08, Math.sin(a) * 0.55);
      body.add(arm, add(rotor, 'rotor', i));
    }
  } else if (type === 'jelly' || type === 'mini') {
    const k = type === 'mini' ? 0.5 : 1;
    const dome = M(new THREE.SphereGeometry(0.6 * k, 14, 10, 0, Math.PI * 2, 0, Math.PI / 2), mat(0xff7ad9, { rough: 0.3, metal: 0.2, transparent: true, opacity: 0.85 }), 0, 0.9 * k, 0);
    body.add(add(dome, 'bob', 0));
    body.add(M(G.sph(0.22 * k, 8, 6), glowMat(0xffffff, 2.2), 0, 1.05 * k, 0));
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      const t = M(G.cyl(0.05 * k, 0.02 * k, 0.9 * k, 5), mat(0xffb0e8, { rough: 0.4 }), Math.cos(a) * 0.38 * k, 0.45 * k, Math.sin(a) * 0.38 * k);
      body.add(add(t, 'tentacle', i));
    }
  } else if (type === 'raider') {
    const hull = M(G.box(0.9, 0.45, 1.7), mat(0x4a9cc0, { rough: 0.5, metal: 0.2, flat: true }), 0, 0.4, 0);
    const bow = M(G.cone(0.5, 0.8, 4), mat(0x4a9cc0, { rough: 0.5, metal: 0.2, flat: true }), 0, 0.4, 1.2, Math.PI / 2, 0, Math.PI / 4);
    const cabin = M(G.box(0.6, 0.35, 0.6), dark, 0, 0.8, -0.2);
    const light = M(G.sph(0.1, 8, 6), glowMat(0x4de3ff, 2.4), 0, 1.05, -0.2);
    body.add(hull, bow, cabin, light);
    const gun = M(G.cyl(0.07, 0.07, 0.7, 6), dark, 0, 0.9, 0.35, Math.PI / 2);
    body.add(add(gun, 'claw', 0));
    body.add(M(G.box(1.1, 0.1, 0.2), glowMat(0x4de3ff, 1.5), 0, 0.25, -0.85));
  } else if (type === 'bossCrab') {
    const carapace = M(G.sph(1.5, 14, 10), mat(0xf08a48, { rough: 0.55, metal: 0.2, flat: true }), 0, 1.3, 0.2);
    carapace.scale.set(1.3, 0.7, 1.1);
    const spiral = M(G.cone(1.3, 2.2, 10), mat(0xb9744a, { rough: 0.7, metal: 0.15, flat: true }), 0, 2.3, -0.5, -0.35);
    body.add(carapace, spiral);
    core = M(G.sph(0.45, 12, 10), glowMat(0xffe08a, 2.4), 0, 1.9, 1.25);
    body.add(core);
    for (const s of [-1, 1]) {
      const eye = M(G.sph(0.16, 8, 6), glowMat(0xff5a3d, 2.4), s * 0.5, 1.75, 1.35);
      const claw = new THREE.Group();
      claw.add(M(G.box(0.9, 0.7, 1.2), mat(0xf08a48, { rough: 0.55, metal: 0.2, flat: true }), 0, 0, 0.3));
      claw.add(M(G.box(0.5, 0.3, 0.9), dark, 0, 0.25, 1.1));
      claw.position.set(s * 1.9, 1.0, 0.9);
      body.add(eye, add(claw, 'claw', s));
    }
    for (let i = 0; i < 6; i++) {
      const s = i % 2 === 0 ? -1 : 1;
      const leg = M(G.box(1.6, 0.22, 0.28), dark, s * 1.7, 0.6, (Math.floor(i / 2) - 1) * 0.9, 0, 0, s * -0.45);
      body.add(add(leg, 'leg', i * 1.1));
    }
  } else if (type === 'bossManta') {
    const hull = M(G.sph(1.2, 14, 10), mat(0xb49bff, { rough: 0.4, metal: 0.2, flat: true }), 0, 0, 0);
    hull.scale.set(1.0, 0.35, 1.5);
    body.add(hull);
    for (const s of [-1, 1]) {
      const wing = new THREE.Group();
      const w1 = M(G.box(2.4, 0.14, 1.5), mat(0x9478f0, { rough: 0.4, metal: 0.2, flat: true }), s * 1.3, 0, 0);
      const w2 = M(G.cone(0.8, 1.6, 4), mat(0x9478f0, { rough: 0.4, metal: 0.2, flat: true }), s * 2.7, 0, -0.1, 0, 0, -s * Math.PI / 2);
      wing.add(w1, w2);
      wing.position.set(s * 0.4, 0, 0);
      body.add(add(wing, 'wing', s));
    }
    const tail = M(G.cyl(0.08, 0.02, 2.6, 6), dark, 0, 0, -2.3, Math.PI / 2);
    body.add(add(tail, 'tentacle', 0));
    core = M(G.sph(0.5, 12, 10), glowMat(0xe8d8ff, 2.4), 0, -0.2, 0.9);
    body.add(core);
    for (const s of [-1, 1]) body.add(M(G.sph(0.14, 8, 6), glowMat(0xff5a3d, 2.4), s * 0.45, 0.18, 1.5));
  } else {
    // 深海战争巨兽：多节海蛇
    const head = M(G.box(2.4, 1.6, 3.0), mat(0x4a9cc0, { rough: 0.5, metal: 0.2, flat: true }), 0, 1.4, 1.6);
    body.add(head);
    const jaw = M(G.box(2.0, 0.4, 1.2), dark, 0, 0.7, 2.6);
    body.add(jaw);
    core = M(G.sph(0.7, 12, 10), glowMat(0xff8a4d, 2.6), 0, 2.1, 1.9);
    body.add(core);
    for (const s of [-1, 1]) {
      body.add(M(G.sph(0.24, 8, 6), glowMat(0xff3d3d, 2.6), s * 0.9, 1.9, 2.9));
      const fin = M(G.box(1.6, 0.2, 1.4), mat(0x3b7fa0, { rough: 0.5, metal: 0.2, flat: true }), s * 1.7, 1.2, 0.6, 0, 0, s * 0.4);
      body.add(fin);
    }
    for (let i = 0; i < 5; i++) {
      const seg = M(G.box(2.0 - i * 0.2, 1.4 - i * 0.12, 1.7), mat(0x4289ab, { rough: 0.5, metal: 0.2, flat: true }), 0, 1.2 - i * 0.05, -0.4 - i * 1.6);
      body.add(add(seg, 'tentacle', i));
      const spike = M(G.cone(0.3, 0.9, 5), glowMat(0x4de3ff, 1.6), 0, 2.2 - i * 0.1, -0.4 - i * 1.6);
      body.add(spike);
    }
    const cannon = M(G.cyl(0.35, 0.45, 2.2, 10), dark, 0, 2.6, 0.4, Math.PI / 2);
    body.add(add(cannon, 'claw', 0));
  }

  const ind = indicators(group, r);
  shadow(body);
  if (elite && type !== 'bossCrab' && type !== 'bossManta' && type !== 'bossLeviathan') {
    const aura = M(G.torus(r * 1.3, 0.07, 20), glowMat(0xffd24a, 2.0), 0, 0.1, 0, Math.PI / 2);
    group.add(aura);
    body.scale.setScalar(1.25);
  }
  // 合并静态部件（保留做动画的部件与状态指示）
  const keep = new Set<THREE.Object3D>([...parts.map((p) => p.obj), ind.shield, ind.ice, ind.ring]);
  if (core) keep.add(core);
  mergeStatic(body, keep);
  mergeStatic(group, new Set<THREE.Object3D>([...keep, body]));
  return { group, body, parts, barY: (type.startsWith('boss') ? r * 2.6 : r * 2.4) + 0.4, ...ind, core, type } as EnemyModel;
}

/** 敌人动画。 */
export function animateEnemy(m: EnemyModel, e: { wobble: number; hitFlash: number; slowAmt: number; frozen: boolean; stunned: boolean; moving: boolean; speed: number }, time: number, dt: number) {
  const sp = e.moving ? Math.max(0.4, e.speed) : 0;
  for (const p of m.parts) {
    const o = p.obj;
    switch (p.kind) {
      case 'leg': o.rotation.x = Math.sin(e.wobble * 6 * sp + p.phase) * 0.5; break;
      case 'rotor': o.rotation.y += dt * 30; break;
      case 'tentacle': o.rotation.x = Math.sin(e.wobble * 3 + p.phase) * 0.25; o.rotation.z = Math.cos(e.wobble * 2.3 + p.phase) * 0.2; break;
      case 'wing': o.rotation.z = Math.sin(time * 3.2) * 0.35 * Math.sign(p.phase); break;
      case 'bob': o.position.y = (o.userData.y0 ?? (o.userData.y0 = o.position.y)) + Math.sin(time * 3 + p.phase) * 0.08; break;
      case 'claw': o.rotation.y = Math.sin(time * 4 + p.phase) * 0.3; break;
    }
  }
  if (m.core) {
    const s = 1 + 0.15 * Math.sin(time * 6);
    m.core.scale.setScalar(s);
  }
  // 受击闪光
  const flash = e.hitFlash;
  m.body.position.y = e.stunned ? 0 : Math.abs(Math.sin(e.wobble * 6 * sp)) * 0.04;
  void flash;
}
