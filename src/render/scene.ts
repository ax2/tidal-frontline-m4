/** 场景：海岛地形、海面、路线、建造平台、基地与环境装饰。 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { HILLS, PATHS, REEFS, SHOAL, SLOTS, WADE_PATHS, WORLD, groundHeight, landMask, padHeight, terrainHeight, type Tide } from '../config/map';
import { PALETTE, glowMat, mat } from './palette';
import { mergeStatic } from './models';

const C = (hex: number) => new THREE.Color(hex);

export interface Quality {
  level: 'low' | 'medium' | 'high';
  shadows: boolean;
  pixelRatio: number;
  particles: number;
  bloom: boolean;
  waterDetail: number;
}

export const QUALITY: Record<Quality['level'], Quality> = {
  low: { level: 'low', shadows: false, pixelRatio: 1, particles: 0.4, bloom: false, waterDetail: 0 },
  medium: { level: 'medium', shadows: true, pixelRatio: 1.5, particles: 0.75, bloom: false, waterDetail: 1 },
  high: { level: 'high', shadows: true, pixelRatio: 2, particles: 1, bloom: true, waterDetail: 2 }
};

/* ------------------------------------------------------------------ */
/* 地形                                                                */
/* ------------------------------------------------------------------ */

export function buildTerrain(): THREE.Mesh {
  const w = WORLD.maxX - WORLD.minX;
  const d = WORLD.maxZ - WORLD.minZ;
  const nx = 196, nz = 136;
  const pos = new Float32Array((nx + 1) * (nz + 1) * 3);
  const col = new Float32Array((nx + 1) * (nz + 1) * 3);
  const cSand = C(PALETTE.sand), cWet = C(PALETTE.sandWet), cDark = C(PALETTE.sandDark);
  const cGrass = C(PALETTE.grass), cRock = C(PALETTE.rock), cRockDark = C(PALETTE.rockDark);
  const cSea = C(0x2c7f8f);
  const tmp = new THREE.Color();
  let p = 0, q = 0;
  for (let j = 0; j <= nz; j++) {
    for (let i = 0; i <= nx; i++) {
      const x = WORLD.minX + (w * i) / nx;
      const z = WORLD.minZ + (d * j) / nz;
      const h = groundHeight(x, z);
      pos[p++] = x; pos[p++] = h; pos[p++] = z;
      // 坡度
      const hx = groundHeight(x + 0.6, z) - groundHeight(x - 0.6, z);
      const hz = groundHeight(x, z + 0.6) - groundHeight(x, z - 0.6);
      const slope = Math.hypot(hx, hz) / 1.2;
      const e = landMask(x, z);
      if (h < -0.4) tmp.copy(cSea).lerp(cWet, THREE.MathUtils.smoothstep(h, -1.6, -0.4));
      else if (h < 0.12) tmp.copy(cWet).lerp(cSand, THREE.MathUtils.smoothstep(h, -0.2, 0.12));
      else tmp.copy(cSand);
      // 内陆草色
      const grassK = THREE.MathUtils.smoothstep(h, 0.75, 1.5) * THREE.MathUtils.smoothstep(e, 0.2, 0.5);
      const patch = 0.5 + 0.5 * Math.sin(x * 0.45 + 1.7) * Math.cos(z * 0.5 - 0.8);
      tmp.lerp(cGrass, grassK * (0.45 + 0.4 * patch));
      // 陡坡 → 岩石
      const rockK = THREE.MathUtils.smoothstep(slope, 0.42, 0.85);
      tmp.lerp(h < 0 ? cRockDark : cRock, rockK * 0.85);
      // 高地顶部略亮
      if (h > 1.9) tmp.lerp(cSand, 0.18);
      // 细微噪点
      const n = 0.94 + 0.06 * Math.sin(x * 3.1 + z * 2.3) + 0.04 * Math.sin(x * 7.7 - z * 5.1);
      col[q++] = tmp.r * n; col[q++] = tmp.g * n; col[q++] = tmp.b * n;
      void cDark;
    }
  }
  const idx: number[] = [];
  for (let j = 0; j < nz; j++) {
    for (let i = 0; i < nx; i++) {
      const a = j * (nx + 1) + i;
      const b = a + 1;
      const c = a + nx + 1;
      const d2 = c + 1;
      idx.push(a, c, b, b, c, d2);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0 }));
  mesh.receiveShadow = true;
  mesh.name = 'terrain';
  return mesh;
}

/* ------------------------------------------------------------------ */
/* 海面                                                                */
/* ------------------------------------------------------------------ */

export class Water {
  readonly mesh: THREE.Mesh;
  private uniforms: Record<string, THREE.IUniform>;

  constructor(q: Quality) {
    const tw = 256, th = 192;
    const data = new Uint8Array(tw * th);
    const w = WORLD.maxX - WORLD.minX, d = WORLD.maxZ - WORLD.minZ;
    for (let j = 0; j < th; j++) {
      for (let i = 0; i < tw; i++) {
        const x = WORLD.minX + (w * (i + 0.5)) / tw;
        const z = WORLD.minZ + (d * (j + 0.5)) / th;
        const h = terrainHeight(x, z);
        data[j * tw + i] = Math.round(THREE.MathUtils.clamp((h + 3.2) / 4.4, 0, 1) * 255);
      }
    }
    const tex = new THREE.DataTexture(data, tw, th, THREE.RedFormat, THREE.UnsignedByteType);
    tex.magFilter = THREE.LinearFilter;
    tex.minFilter = THREE.LinearFilter;
    tex.needsUpdate = true;

    this.uniforms = {
      uTime: { value: 0 },
      uLevel: { value: 0 },
      uHeight: { value: tex },
      uMin: { value: new THREE.Vector2(WORLD.minX, WORLD.minZ) },
      uSize: { value: new THREE.Vector2(w, d) },
      uDeep: { value: C(PALETTE.waterDeep) },
      uMid: { value: C(PALETTE.waterMid) },
      uShallow: { value: C(PALETTE.waterShallow) },
      uFoam: { value: C(PALETTE.foam) },
      uDetail: { value: q.waterDetail }
    };
    const mat2 = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      transparent: true,
      depthWrite: false,
      vertexShader: /* glsl */ `
        uniform float uTime;
        uniform float uLevel;
        varying vec3 vWorld;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          float w = sin(wp.x * 0.55 + uTime * 1.3) * 0.05 + sin(wp.z * 0.7 + uTime * 1.05) * 0.04
                  + sin((wp.x + wp.z) * 1.3 + uTime * 2.1) * 0.02;
          wp.y = uLevel + w;
          vWorld = wp.xyz;
          gl_Position = projectionMatrix * viewMatrix * wp;
        }`,
      fragmentShader: /* glsl */ `
        uniform sampler2D uHeight;
        uniform vec2 uMin; uniform vec2 uSize;
        uniform float uTime; uniform float uLevel; uniform float uDetail;
        uniform vec3 uDeep; uniform vec3 uMid; uniform vec3 uShallow; uniform vec3 uFoam;
        varying vec3 vWorld;
        float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float noise(vec2 p){
          vec2 i = floor(p); vec2 f = fract(p);
          f = f*f*(3.0-2.0*f);
          return mix(mix(hash(i), hash(i+vec2(1,0)), f.x), mix(hash(i+vec2(0,1)), hash(i+vec2(1,1)), f.x), f.y);
        }
        void main() {
          vec2 uv = (vWorld.xz - uMin) / uSize;
          float th = -3.0;
          if (uv.x > 0.0 && uv.x < 1.0 && uv.y > 0.0 && uv.y < 1.0) {
            th = texture2D(uHeight, uv).r * 4.4 - 3.2;
          }
          float depth = uLevel - th;
          if (depth < -0.03) discard;
          vec3 col = mix(uShallow, uMid, smoothstep(0.0, 0.75, depth));
          col = mix(col, uDeep, smoothstep(0.6, 2.3, depth));
          // 深海完全不透明：避免地形网格边界之外透出背景色
          float alpha = mix(0.5, 1.0, smoothstep(0.0, 1.3, depth));
          // 岸线泡沫带
          float wob = sin(vWorld.x * 0.8 + uTime * 0.7) * 0.5 + sin(vWorld.z * 0.6 - uTime * 0.5) * 0.5;
          float band = sin(depth * 24.0 - uTime * 1.7 + wob * 1.4);
          float foam = smoothstep(0.6, 0.95, band) * (1.0 - smoothstep(0.02, 0.5, depth));
          foam += 1.0 - smoothstep(0.0, 0.1, depth);
          // 高光
          float sp = 0.0;
          if (uDetail > 0.5) {
            float n = noise(vWorld.xz * 0.9 + vec2(uTime * 0.35, -uTime * 0.22));
            float n2 = noise(vWorld.xz * 2.3 - vec2(uTime * 0.5, uTime * 0.3));
            sp = smoothstep(0.72, 0.95, n * 0.6 + n2 * 0.4) * 0.35 * smoothstep(0.2, 1.0, depth);
          }
          col = mix(col, uFoam, clamp(foam, 0.0, 1.0) * 0.92);
          col += sp;
          alpha = max(alpha, clamp(foam, 0.0, 1.0) * 0.95);
          gl_FragColor = vec4(col, alpha);
        }`
    });
    const geo = new THREE.PlaneGeometry(260, 200, 96, 72);
    geo.rotateX(-Math.PI / 2);
    this.mesh = new THREE.Mesh(geo, mat2);
    this.mesh.position.set((WORLD.minX + WORLD.maxX) / 2, 0, 0);
    this.mesh.renderOrder = 2;
    this.mesh.name = 'water';
  }

  update(time: number, level: number) {
    this.uniforms.uTime.value = time;
    this.uniforms.uLevel.value = level;
    this.mesh.position.y = 0;
  }
}

/* ------------------------------------------------------------------ */
/* 路线                                                                */
/* ------------------------------------------------------------------ */

export class RouteRibbon {
  readonly mesh: THREE.Mesh;
  private geo: THREE.BufferGeometry;
  private samples: { x: number; z: number; nx: number; nz: number; d: number }[] = [];
  private halfWidth: number;
  private uniforms: Record<string, THREE.IUniform>;
  private lastLevel = NaN;

  constructor(readonly key: string, readonly color: number, halfWidth = 1.15, flying = false) {
    const path = PATHS[key];
    const step = 0.6;
    const tmp = { x: 0, z: 0, dirX: 1, dirZ: 0 };
    for (let d = 0; d <= path.length; d += step) {
      path.at(d, tmp);
      this.samples.push({ x: tmp.x, z: tmp.z, nx: -tmp.dirZ, nz: tmp.dirX, d });
    }
    const n = this.samples.length;
    const pos = new Float32Array(n * 2 * 3);
    const uv = new Float32Array(n * 2 * 2);
    const idx: number[] = [];
    for (let i = 0; i < n; i++) {
      const s = this.samples[i];
      for (let k = 0; k < 2; k++) {
        const sgn = k === 0 ? -1 : 1;
        pos[(i * 2 + k) * 3] = s.x + s.nx * halfWidth * sgn;
        pos[(i * 2 + k) * 3 + 2] = s.z + s.nz * halfWidth * sgn;
        uv[(i * 2 + k) * 2] = k;
        uv[(i * 2 + k) * 2 + 1] = s.d;
      }
      if (i < n - 1) {
        const a = i * 2;
        idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
      }
    }
    this.halfWidth = halfWidth;
    this.geo = new THREE.BufferGeometry();
    this.geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    this.geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    this.geo.setIndex(idx);
    this.uniforms = {
      uTime: { value: 0 },
      uAlpha: { value: 0 },
      uColor: { value: C(color) },
      uFlying: { value: flying ? 1 : 0 }
    };
    const m = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
      fragmentShader: /* glsl */ `
        uniform float uTime; uniform float uAlpha; uniform vec3 uColor; uniform float uFlying;
        varying vec2 vUv;
        void main(){
          float x = abs(vUv.x - 0.5) * 2.0;           // 0 中线 → 1 边缘
          float d = vUv.y - uTime * 2.4;
          float cell = fract(d / 2.6);
          // 箭头：中间靠前，两侧靠后
          float arrow = smoothstep(0.0, 0.08, cell - x * 0.42) * (1.0 - smoothstep(0.42, 0.5, cell - x * 0.42));
          float edge = 1.0 - smoothstep(0.75, 1.0, x);
          float a = (arrow * 0.85 + 0.12) * edge;
          if (uFlying > 0.5) a = (1.0 - smoothstep(0.0, 0.35, x)) * (0.35 + 0.4 * step(0.5, fract(d / 1.3)));
          gl_FragColor = vec4(uColor * 1.25, a * uAlpha);
        }`
    });
    this.mesh = new THREE.Mesh(this.geo, m);
    this.mesh.renderOrder = 3;
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
  }

  /** 根据当前水位重新贴合地面。 */
  private refit(waterY: number) {
    if (Math.abs(waterY - this.lastLevel) < 0.01) return;
    this.lastLevel = waterY;
    const pos = this.geo.getAttribute('position') as THREE.BufferAttribute;
    for (let i = 0; i < this.samples.length; i++) {
      const s = this.samples[i];
      const base = Math.max(groundHeight(s.x, s.z), waterY);
      for (let k = 0; k < 2; k++) {
        const sgn = k === 0 ? -1 : 1;
        const x = s.x + s.nx * this.halfWidth * sgn;
        const z = s.z + s.nz * this.halfWidth * sgn;
        pos.setY(i * 2 + k, Math.max(groundHeight(x, z), base) + 0.09);
      }
    }
    pos.needsUpdate = true;
  }

  update(time: number, waterY: number, alpha: number) {
    this.uniforms.uTime.value = time;
    this.uniforms.uAlpha.value = alpha;
    this.mesh.visible = alpha > 0.01;
    if (this.mesh.visible) this.refit(waterY);
  }
}

/**
 * 把一组已经摆好位置的网格按材质合并（烘焙世界矩阵），用于跨对象的静态合批。
 */
export function mergeWorld(meshes: THREE.Mesh[], parent: THREE.Object3D) {
  const buckets = new Map<THREE.Material, { geos: THREE.BufferGeometry[]; cast: boolean; receive: boolean }>();
  for (const m of meshes) {
    m.updateWorldMatrix(true, false);
    let g = m.geometry.clone();
    if (g.index) g = g.toNonIndexed();
    for (const name of Object.keys(g.attributes)) {
      if (name !== 'position' && name !== 'normal' && name !== 'uv') g.deleteAttribute(name);
    }
    if (!g.attributes.normal) g.computeVertexNormals();
    if (!g.attributes.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
    g.applyMatrix4(m.matrixWorld);
    const mat0 = m.material as THREE.Material;
    const b = buckets.get(mat0) ?? { geos: [], cast: false, receive: false };
    b.geos.push(g);
    b.cast = b.cast || m.castShadow;
    b.receive = b.receive || m.receiveShadow;
    buckets.set(mat0, b);
    m.parent?.remove(m);
  }
  for (const [material, b] of buckets) {
    const merged = b.geos.length === 1 ? b.geos[0] : mergeGeometries(b.geos, false);
    if (!merged) continue;
    const mesh = new THREE.Mesh(merged, material);
    mesh.castShadow = b.cast;
    mesh.receiveShadow = b.receive;
    parent.add(mesh);
  }
}

/* ------------------------------------------------------------------ */
/* 建造平台                                                            */
/* ------------------------------------------------------------------ */

export class BuildPad {
  readonly group = new THREE.Group();
  readonly ring: THREE.Mesh;
  readonly holo: THREE.Mesh;
  readonly pick: THREE.Mesh;
  /** 静态部件（基座 / 面板 / 高地光圈），可跨平台合并以减少绘制调用 */
  readonly statics: THREE.Mesh[] = [];
  constructor(readonly slotId: number, x: number, z: number, elevated: boolean) {
    const top = padHeight({ x, z });
    const bottom = Math.min(terrainHeight(x, z), top) - 0.6;
    const h = top - bottom;
    const base = new THREE.Mesh(new THREE.CylinderGeometry(1.75, 2.05, h, 8), mat(PALETTE.metal, { rough: 0.6, metal: 0.5, flat: true }));
    base.position.y = bottom + h / 2;
    base.castShadow = true;
    base.receiveShadow = true;
    const plate = new THREE.Mesh(new THREE.CylinderGeometry(1.5, 1.5, 0.12, 8), mat(PALETTE.metalLight, { rough: 0.5, metal: 0.6, flat: true }));
    plate.position.y = top + 0.02;
    plate.receiveShadow = true;
    this.ring = new THREE.Mesh(new THREE.TorusGeometry(1.42, 0.09, 6, 28), glowMat(PALETTE.coral, 1.5));
    this.ring.rotation.x = Math.PI / 2;
    this.ring.position.y = top + 0.12;
    this.holo = new THREE.Mesh(new THREE.RingGeometry(1.0, 1.25, 24), new THREE.MeshBasicMaterial({ color: PALETTE.coral, transparent: true, opacity: 0.5, side: THREE.DoubleSide, depthWrite: false }));
    this.holo.rotation.x = -Math.PI / 2;
    this.holo.position.y = top + 0.14;
    this.pick = new THREE.Mesh(new THREE.CylinderGeometry(2.3, 2.3, 3.2, 8), new THREE.MeshBasicMaterial({ visible: false }));
    this.pick.position.y = top + 1.2;
    this.pick.userData.slotId = slotId;
    this.group.add(base, plate, this.ring, this.holo, this.pick);
    this.statics.push(base, plate);
    if (elevated) {
      const beam = new THREE.Mesh(new THREE.CylinderGeometry(1.9, 1.9, 0.08, 8), glowMat(0xffd27a, 1.2));
      beam.position.y = top - 0.1;
      this.group.add(beam);
      this.statics.push(beam);
    }
    this.group.position.set(x, 0, z);
  }

  update(time: number, occupied: boolean, selected: boolean, canAfford: boolean) {
    this.holo.visible = !occupied;
    this.ring.visible = true;
    const pulse = 0.5 + 0.5 * Math.sin(time * 3 + this.slotId);
    const m = this.holo.material as THREE.MeshBasicMaterial;
    m.opacity = selected ? 0.9 : 0.28 + 0.3 * pulse;
    m.color.setHex(canAfford ? PALETTE.coral : 0x8a8f98);
    this.holo.scale.setScalar(selected ? 1.15 : 1 + 0.05 * pulse);
  }
}

/* ------------------------------------------------------------------ */
/* 基地                                                                */
/* ------------------------------------------------------------------ */

export class BaseModel {
  readonly group = new THREE.Group();
  private radar: THREE.Object3D;
  private beacon: THREE.Mesh;
  private hpRing: THREE.Mesh;
  private hpMat: THREE.MeshBasicMaterial;

  constructor() {
    const y = groundHeight(WORLD.base.x, WORLD.base.z);
    const g = this.group;
    g.position.set(WORLD.base.x, y, WORLD.base.z);
    const deck = new THREE.Mesh(new THREE.CylinderGeometry(4.6, 5.2, 0.7, 8), mat(0x51667f, { rough: 0.5, metal: 0.45, flat: true }));
    deck.position.y = 0.35; deck.castShadow = true; deck.receiveShadow = true;
    const bunker = new THREE.Mesh(new THREE.CylinderGeometry(2.6, 3.2, 1.5, 8), mat(0x3d5068, { rough: 0.5, metal: 0.5, flat: true }));
    bunker.position.y = 1.4; bunker.castShadow = true;
    const tower = new THREE.Mesh(new THREE.CylinderGeometry(1.15, 1.6, 2.4, 8), mat(0x7f93ab, { rough: 0.4, metal: 0.5, flat: true }));
    tower.position.y = 3.2; tower.castShadow = true;
    const cap = new THREE.Mesh(new THREE.ConeGeometry(1.45, 0.8, 8), mat(PALETTE.coral, { rough: 0.45, metal: 0.3, flat: true }));
    cap.position.y = 4.8; cap.castShadow = true;
    const win = new THREE.Mesh(new THREE.CylinderGeometry(1.2, 1.28, 0.35, 8, 1, true), glowMat(0x9fe8ff, 1.6));
    win.position.y = 3.7;
    // 侧翼炮台（装饰）
    for (const s of [-1, 1]) {
      const wing = new THREE.Mesh(new THREE.BoxGeometry(1.4, 1.1, 2.2), mat(PALETTE.metal, { rough: 0.55, metal: 0.55, flat: true }));
      wing.position.set(0, 1.2, s * 3.0); wing.castShadow = true;
      const gun = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.18, 1.6, 8), mat(PALETTE.metalLight, { metal: 0.8, rough: 0.35 }));
      gun.rotation.z = Math.PI / 2; gun.position.set(-1.2, 1.4, s * 3.0);
      g.add(wing, gun);
    }
    // 雷达
    this.radar = new THREE.Group();
    const dish = new THREE.Mesh(new THREE.SphereGeometry(0.9, 12, 8, 0, Math.PI * 2, 0, Math.PI / 2.4), mat(PALETTE.white, { rough: 0.4, metal: 0.3, flat: true }));
    dish.rotation.x = -Math.PI / 2.6;
    dish.position.y = 0.2;
    const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.1, 0.9, 6), mat(PALETTE.metalLight));
    mast.position.y = -0.3;
    this.radar.add(dish, mast);
    this.radar.position.set(0.9, 5.6, -0.6);
    this.beacon = new THREE.Mesh(new THREE.SphereGeometry(0.16, 8, 6), glowMat(PALETTE.coral, 2.4));
    this.beacon.position.set(0, 5.5, 0);
    // 生命环
    this.hpMat = new THREE.MeshBasicMaterial({ color: PALETTE.heal, transparent: true, opacity: 0.9, side: THREE.DoubleSide, depthWrite: false });
    this.hpRing = new THREE.Mesh(new THREE.RingGeometry(5.3, 5.75, 48), this.hpMat);
    this.hpRing.rotation.x = -Math.PI / 2;
    this.hpRing.position.y = 0.12;
    const stripe = new THREE.Mesh(new THREE.TorusGeometry(4.2, 0.12, 6, 40), glowMat(PALETTE.coral, 1.4));
    stripe.rotation.x = Math.PI / 2;
    stripe.position.y = 0.72;
    const pad2 = new THREE.Mesh(new THREE.CylinderGeometry(3.4, 3.4, 0.06, 8), mat(0x2b3a4c, { rough: 0.6, metal: 0.4 }));
    pad2.position.y = 0.74;
    g.add(deck, bunker, tower, cap, win, this.radar, this.beacon, this.hpRing, stripe, pad2);
  }

  update(time: number, hpRatio: number) {
    this.radar.rotation.y = time * 1.1;
    (this.beacon.material as THREE.MeshBasicMaterial).color.setHex(Math.sin(time * 4) > 0 ? PALETTE.coral : 0x551a08);
    const c = hpRatio > 0.6 ? PALETTE.heal : hpRatio > 0.3 ? 0xffd24a : PALETTE.danger;
    this.hpMat.color.setHex(c);
    this.hpRing.scale.setScalar(1 + 0.02 * Math.sin(time * 2));
  }
}

/* ------------------------------------------------------------------ */
/* 环境装饰                                                            */
/* ------------------------------------------------------------------ */

export function buildProps(q: Quality): { group: THREE.Group; update: (t: number) => void } {
  const group = new THREE.Group();
  const crowns: THREE.Object3D[] = [];
  const flags: THREE.Mesh[] = [];
  const rng = (() => { let s = 42; return () => ((s = (s * 16807) % 2147483647) / 2147483647); })();

  // 棕榈树
  const trunkGeo = new THREE.CylinderGeometry(0.12, 0.2, 2.6, 6);
  trunkGeo.translate(0, 1.3, 0);
  const frondGeos: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 7; i++) {
    const g = new THREE.PlaneGeometry(0.55, 2.0, 1, 4);
    const p = g.getAttribute('position') as THREE.BufferAttribute;
    for (let k = 0; k < p.count; k++) {
      const yy = p.getY(k) + 1.0;
      p.setY(k, yy);
      p.setZ(k, -Math.pow(yy / 2.0, 2) * 0.9);
      p.setX(k, p.getX(k) * (1 - yy / 2.6));
    }
    g.rotateX(-Math.PI / 2 + 0.55);
    g.rotateY((i / 7) * Math.PI * 2);
    g.computeVertexNormals();
    frondGeos.push(g);
  }
  const crownGeo = mergeGeometries(frondGeos);
  const trunkMat = mat(0x8a6a45, { rough: 0.9 });
  const leafMat = new THREE.MeshStandardMaterial({ color: 0x3f9c5c, roughness: 0.8, side: THREE.DoubleSide, flatShading: true });
  const palmSpots: [number, number][] = [
    [-11, -21], [-4, -22], [3, -22.5], [14, -19], [22, -16], [30, -13], [-11, 21], [-3, 22], [5, 22.5],
    [16, 19], [24, 16], [31, 12], [36, -9], [38, 8], [-18, -6.5], [-18, 6.5], [10, -24], [11, 24], [40, 0.5], [26, -11]
  ];
  for (const [x, z] of palmSpots) {
    const h = terrainHeight(x, z);
    if (h < 0.25) continue;
    const palm = new THREE.Group();
    palm.position.set(x, h - 0.1, z);
    const s = 0.85 + rng() * 0.5;
    palm.scale.setScalar(s);
    palm.rotation.y = rng() * 6.28;
    const trunk = new THREE.Mesh(trunkGeo, trunkMat);
    trunk.rotation.z = (rng() - 0.5) * 0.25;
    trunk.castShadow = q.shadows;
    const crown = new THREE.Mesh(crownGeo, leafMat);
    crown.position.y = 2.5;
    crown.castShadow = q.shadows;
    palm.add(trunk, crown);
    crowns.push(crown);
    group.add(palm);
  }

  // 礁石
  const rockGeo = new THREE.IcosahedronGeometry(1, 0);
  const rockMat = mat(PALETTE.rock, { rough: 0.95, flat: true });
  for (const r of REEFS) {
    const n = 3;
    for (let i = 0; i < n; i++) {
      const m = new THREE.Mesh(rockGeo, rockMat);
      const a = rng() * 6.28, d = rng() * r.r * 0.5;
      const x = r.x + Math.cos(a) * d, z = r.z + Math.sin(a) * d;
      m.position.set(x, Math.max(terrainHeight(x, z), -0.5) + 0.1, z);
      const s = 0.5 + rng() * 0.9;
      m.scale.set(s, s * (0.7 + rng() * 0.8), s);
      m.rotation.set(rng() * 3, rng() * 3, rng() * 3);
      m.castShadow = q.shadows;
      group.add(m);
    }
  }
  // 高地上的石块
  for (const hl of HILLS) {
    for (let i = 0; i < 4; i++) {
      const a = rng() * 6.28, d = 2 + rng() * (hl.r - 3);
      const x = hl.x + Math.cos(a) * d, z = hl.z + Math.sin(a) * d;
      const m = new THREE.Mesh(rockGeo, rockMat);
      const s = 0.3 + rng() * 0.5;
      m.position.set(x, terrainHeight(x, z) + 0.1, z);
      m.scale.set(s, s * 0.8, s);
      m.rotation.set(rng(), rng() * 3, rng());
      group.add(m);
    }
  }

  // 补给箱
  const crateGeo = new THREE.BoxGeometry(0.8, 0.8, 0.8);
  const crateMat = mat(0x3a6b52, { rough: 0.8, flat: true });
  const crateSpots: [number, number][] = [[28, -4], [29, 4.5], [25, -8], [20, -13], [20, 13], [0, -16], [1, 16], [-13, -14], [-13, 14]];
  for (const [x, z] of crateSpots) {
    const n = 1 + Math.floor(rng() * 3);
    for (let i = 0; i < n; i++) {
      const m = new THREE.Mesh(crateGeo, crateMat);
      const px = x + (rng() - 0.5) * 1.4, pz = z + (rng() - 0.5) * 1.4;
      m.position.set(px, terrainHeight(px, pz) + 0.4, pz);
      m.rotation.y = rng() * 1.5;
      m.castShadow = q.shadows;
      group.add(m);
    }
  }

  // 海岸灯
  const postGeo = new THREE.CylinderGeometry(0.07, 0.09, 1.6, 6);
  const lampGeo = new THREE.SphereGeometry(0.18, 8, 6);
  const lampMat = glowMat(0xffe2a0, 2.0);
  const lampSpots: [number, number][] = [[-12, -8], [-12, 8], [-2, -4.5], [-2, 4.5], [8, -1.2], [8, 1.2], [16, -4.5], [16, 4.5], [24, -8], [24, 8]];
  for (const [x, z] of lampSpots) {
    const h = terrainHeight(x, z);
    if (h < 0.05) continue;
    const post = new THREE.Mesh(postGeo, mat(PALETTE.metalLight, { metal: 0.6 }));
    post.position.set(x, h + 0.8, z);
    const lamp = new THREE.Mesh(lampGeo, lampMat);
    lamp.position.set(x, h + 1.7, z);
    group.add(post, lamp);
  }

  // 旗帜
  const poleGeo = new THREE.CylinderGeometry(0.05, 0.06, 3.2, 6);
  const flagGeo = new THREE.PlaneGeometry(1.3, 0.8, 6, 1);
  flagGeo.translate(0.65, 0, 0);
  const flagMat = new THREE.MeshStandardMaterial({ color: PALETTE.coral, side: THREE.DoubleSide, roughness: 0.8 });
  const flagSpots: [number, number][] = [[31, -6], [31, 6], [-10, -20], [-10, 20]];
  for (const [x, z] of flagSpots) {
    const h = terrainHeight(x, z);
    if (h < 0.1) continue;
    const pole = new THREE.Mesh(poleGeo, mat(PALETTE.white, { rough: 0.5 }));
    pole.position.set(x, h + 1.6, z);
    const flag = new THREE.Mesh(flagGeo.clone(), flagMat);
    flag.position.set(x, h + 2.8, z);
    flag.userData.base = (flag.geometry.getAttribute('position') as THREE.BufferAttribute).array.slice();
    flags.push(flag);
    group.add(pole, flag);
  }

  // 浅滩标桩（标示退潮路线）
  const stakeGeo = new THREE.CylinderGeometry(0.06, 0.06, 1.2, 5);
  const stakeMat = mat(0xd9d2c0, { rough: 0.8 });
  for (let x = SHOAL.x0 + 2; x < SHOAL.x1; x += 4) {
    for (const s of [-1, 1]) {
      const z = s * (SHOAL.halfZ - 0.8);
      const m = new THREE.Mesh(stakeGeo, stakeMat);
      m.position.set(x, terrainHeight(x, z) + 0.4, z);
      group.add(m);
    }
  }
  void WADE_PATHS;
  // 合并静态装饰（棕榈树冠与旗帜需要单独做动画，保留）
  mergeStatic(group, new Set<THREE.Object3D>([...crowns, ...flags]));

  const update = (t: number) => {
    for (let i = 0; i < crowns.length; i++) {
      crowns[i].rotation.z = Math.sin(t * 1.2 + i) * 0.07;
      crowns[i].rotation.x = Math.cos(t * 0.9 + i * 1.7) * 0.05;
    }
    for (let i = 0; i < flags.length; i++) {
      const f = flags[i];
      const p = f.geometry.getAttribute('position') as THREE.BufferAttribute;
      const base = f.userData.base as Float32Array;
      for (let k = 0; k < p.count; k++) {
        const bx = base[k * 3];
        p.setZ(k, Math.sin(bx * 3.2 - t * 4 + i) * 0.12 * bx);
      }
      p.needsUpdate = true;
    }
  };
  return { group, update };
}

export type { Tide };
