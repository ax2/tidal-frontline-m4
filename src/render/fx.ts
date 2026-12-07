/** 特效：粒子池、光束、冲击波环、地面区域、浮动文字。全部池化复用。 */
import * as THREE from 'three';

interface P {
  alive: boolean;
  x: number; y: number; z: number;
  vx: number; vy: number; vz: number;
  life: number; max: number;
  size0: number; size1: number;
  r0: number; g0: number; b0: number;
  r1: number; g1: number; b1: number;
  a0: number;
  grav: number; drag: number;
}

export class Particles {
  readonly points: THREE.Points;
  private pool: P[] = [];
  private cursor = 0;
  private pos: Float32Array;
  private col: Float32Array;
  private size: Float32Array;
  private geo: THREE.BufferGeometry;
  private uniforms: Record<string, THREE.IUniform>;
  /** 强度系数（画质 / 设置） */
  density = 1;

  constructor(readonly capacity = 3000) {
    this.pos = new Float32Array(capacity * 3);
    this.col = new Float32Array(capacity * 4);
    this.size = new Float32Array(capacity);
    for (let i = 0; i < capacity; i++) {
      this.pool.push({ alive: false, x: 0, y: -999, z: 0, vx: 0, vy: 0, vz: 0, life: 0, max: 1, size0: 1, size1: 0, r0: 1, g0: 1, b0: 1, r1: 1, g1: 1, b1: 1, a0: 1, grav: 0, drag: 0 });
      this.pos[i * 3 + 1] = -999;
    }
    this.geo = new THREE.BufferGeometry();
    this.geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    this.geo.setAttribute('color', new THREE.BufferAttribute(this.col, 4));
    this.geo.setAttribute('size', new THREE.BufferAttribute(this.size, 1));
    this.uniforms = { uScale: { value: 600 }, uGain: { value: 0.6 } };
    const m = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      vertexShader: /* glsl */ `
        attribute float size; attribute vec4 color; varying vec4 vColor; uniform float uScale;
        void main(){
          vColor = color;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = size * uScale / max(0.1, -mv.z);
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: /* glsl */ `
        varying vec4 vColor; uniform float uGain;
        void main(){
          float d = length(gl_PointCoord - 0.5);
          if (d > 0.5) discard;
          float a = smoothstep(0.5, 0.05, d);
          // 叠加混合下密集粒子会迅速过曝，用增益压住白斑
          gl_FragColor = vec4(vColor.rgb, vColor.a * a * uGain);
        }`
    });
    this.points = new THREE.Points(this.geo, m);
    this.points.frustumCulled = false;
    this.points.renderOrder = 10;
  }

  setScale(v: number) { this.uniforms.uScale.value = v; }

  spawn(o: Partial<P> & { x: number; y: number; z: number }) {
    const p = this.pool[this.cursor];
    this.cursor = (this.cursor + 1) % this.capacity;
    p.alive = true;
    p.x = o.x; p.y = o.y; p.z = o.z;
    p.vx = o.vx ?? 0; p.vy = o.vy ?? 0; p.vz = o.vz ?? 0;
    p.max = p.life = o.max ?? 0.6;
    p.size0 = o.size0 ?? 0.4; p.size1 = o.size1 ?? 0;
    p.r0 = o.r0 ?? 1; p.g0 = o.g0 ?? 1; p.b0 = o.b0 ?? 1;
    p.r1 = o.r1 ?? p.r0; p.g1 = o.g1 ?? p.g0; p.b1 = o.b1 ?? p.b0;
    p.a0 = o.a0 ?? 1;
    p.grav = o.grav ?? 0; p.drag = o.drag ?? 0;
  }

  /** 爆发：n 个粒子向四周飞散。 */
  burst(n: number, x: number, y: number, z: number, o: {
    color: number; color2?: number; speed?: number; up?: number; size?: number; life?: number; grav?: number; spread?: number; drag?: number;
  }) {
    const count = Math.max(1, Math.round(n * this.density));
    const c1 = new THREE.Color(o.color);
    const c2 = new THREE.Color(o.color2 ?? o.color);
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const sp = (o.speed ?? 4) * (0.35 + Math.random() * 0.65);
      const el = Math.random();
      this.spawn({
        x: x + (Math.random() - 0.5) * (o.spread ?? 0.4),
        y: y + Math.random() * 0.3,
        z: z + (Math.random() - 0.5) * (o.spread ?? 0.4),
        vx: Math.cos(a) * sp, vz: Math.sin(a) * sp,
        vy: (o.up ?? 2) * (0.3 + el),
        max: (o.life ?? 0.6) * (0.6 + Math.random() * 0.6),
        size0: (o.size ?? 0.5) * (0.6 + Math.random() * 0.8), size1: 0,
        r0: c1.r, g0: c1.g, b0: c1.b, r1: c2.r, g1: c2.g, b1: c2.b,
        a0: 0.95, grav: o.grav ?? 6, drag: o.drag ?? 1.2
      });
    }
  }

  update(dt: number) {
    const { pos, col, size, pool } = this;
    for (let i = 0; i < pool.length; i++) {
      const p = pool[i];
      if (!p.alive) continue;
      p.life -= dt;
      if (p.life <= 0) {
        p.alive = false;
        pos[i * 3 + 1] = -999;
        size[i] = 0;
        continue;
      }
      p.vy -= p.grav * dt;
      const d = Math.max(0, 1 - p.drag * dt);
      p.vx *= d; p.vy *= d; p.vz *= d;
      p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
      const k = 1 - p.life / p.max;
      pos[i * 3] = p.x; pos[i * 3 + 1] = p.y; pos[i * 3 + 2] = p.z;
      col[i * 4] = p.r0 + (p.r1 - p.r0) * k;
      col[i * 4 + 1] = p.g0 + (p.g1 - p.g0) * k;
      col[i * 4 + 2] = p.b0 + (p.b1 - p.b0) * k;
      col[i * 4 + 3] = p.a0 * (1 - k * k);
      size[i] = p.size0 + (p.size1 - p.size0) * k;
    }
    (this.geo.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
    (this.geo.getAttribute('color') as THREE.BufferAttribute).needsUpdate = true;
    (this.geo.getAttribute('size') as THREE.BufferAttribute).needsUpdate = true;
  }

  clear() {
    for (let i = 0; i < this.pool.length; i++) { this.pool[i].alive = false; this.pos[i * 3 + 1] = -999; this.size[i] = 0; }
  }
}

/* ------------------------------ 光束 ------------------------------ */

interface Beam { mesh: THREE.Mesh; life: number; max: number; w: number; }

export class Beams {
  readonly group = new THREE.Group();
  private pool: Beam[] = [];
  private geo = new THREE.BoxGeometry(1, 1, 1);

  private get(): Beam {
    for (const b of this.pool) if (b.life <= 0) return b;
    if (this.pool.length > 90) return this.pool[0];
    const mesh = new THREE.Mesh(this.geo, new THREE.MeshBasicMaterial({ transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }));
    mesh.renderOrder = 9;
    this.group.add(mesh);
    const b = { mesh, life: 0, max: 1, w: 0.2 };
    this.pool.push(b);
    return b;
  }

  add(x1: number, y1: number, z1: number, x2: number, y2: number, z2: number, color: number, width: number, life: number) {
    const b = this.get();
    b.life = b.max = life;
    b.w = width;
    const m = b.mesh;
    m.visible = true;
    (m.material as THREE.MeshBasicMaterial).color.setHex(color).multiplyScalar(1.6);
    const dx = x2 - x1, dy = y2 - y1, dz = z2 - z1;
    const len = Math.hypot(dx, dy, dz) || 0.001;
    m.position.set((x1 + x2) / 2, (y1 + y2) / 2, (z1 + z2) / 2);
    m.scale.set(width, width, len);
    m.lookAt(x2, y2, z2);
  }

  /** 锯齿闪电。 */
  lightning(x1: number, y1: number, z1: number, x2: number, y2: number, z2: number, color: number, width = 0.12, life = 0.14) {
    const seg = 5;
    let px = x1, py = y1, pz = z1;
    const len = Math.hypot(x2 - x1, y2 - y1, z2 - z1);
    for (let i = 1; i <= seg; i++) {
      const k = i / seg;
      const j = i === seg ? 0 : 0.35;
      const nx = x1 + (x2 - x1) * k + (Math.random() - 0.5) * j * len * 0.25;
      const ny = y1 + (y2 - y1) * k + (Math.random() - 0.5) * j * len * 0.25;
      const nz = z1 + (z2 - z1) * k + (Math.random() - 0.5) * j * len * 0.25;
      this.add(px, py, pz, nx, ny, nz, color, width, life);
      px = nx; py = ny; pz = nz;
    }
  }

  update(dt: number) {
    for (const b of this.pool) {
      if (b.life <= 0) continue;
      b.life -= dt;
      if (b.life <= 0) { b.mesh.visible = false; continue; }
      const k = b.life / b.max;
      b.mesh.scale.x = b.mesh.scale.y = b.w * (0.4 + 0.6 * k);
      (b.mesh.material as THREE.MeshBasicMaterial).opacity = k;
    }
  }

  clear() { for (const b of this.pool) { b.life = 0; b.mesh.visible = false; } }
}

/* ------------------------------ 冲击波环 ------------------------------ */

interface RingFx { mesh: THREE.Mesh; life: number; max: number; r0: number; r1: number; mat: THREE.MeshBasicMaterial; }

export class Rings {
  readonly group = new THREE.Group();
  private pool: RingFx[] = [];
  private geo = new THREE.RingGeometry(0.86, 1, 40);

  add(x: number, y: number, z: number, r0: number, r1: number, color: number, life = 0.45, opacity = 0.9) {
    let f = this.pool.find((p) => p.life <= 0);
    if (!f) {
      if (this.pool.length > 60) return;
      const mat = new THREE.MeshBasicMaterial({ transparent: true, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false });
      const mesh = new THREE.Mesh(this.geo, mat);
      mesh.rotation.x = -Math.PI / 2;
      mesh.renderOrder = 8;
      this.group.add(mesh);
      f = { mesh, life: 0, max: 1, r0: 1, r1: 2, mat };
      this.pool.push(f);
    }
    f.life = f.max = life;
    f.r0 = r0; f.r1 = r1;
    f.mat.color.setHex(color).multiplyScalar(1.4);
    f.mat.opacity = opacity;
    f.mesh.position.set(x, y + 0.15, z);
    f.mesh.visible = true;
  }

  update(dt: number) {
    for (const f of this.pool) {
      if (f.life <= 0) continue;
      f.life -= dt;
      if (f.life <= 0) { f.mesh.visible = false; continue; }
      const k = 1 - f.life / f.max;
      const e = 1 - Math.pow(1 - k, 3);
      const r = f.r0 + (f.r1 - f.r0) * e;
      f.mesh.scale.set(r, r, 1);
      f.mat.opacity = 0.9 * (1 - k);
    }
  }

  clear() { for (const f of this.pool) { f.life = 0; f.mesh.visible = false; } }
}

/* ------------------------------ 地面区域 ------------------------------ */

export class Zones {
  readonly group = new THREE.Group();
  private map = new Map<number, THREE.Mesh>();
  private geo = new THREE.CircleGeometry(1, 40);

  sync(zones: { id: number; kind: string; x: number; z: number; r: number; until: number }[], time: number, groundY: (x: number, z: number) => number) {
    const alive = new Set<number>();
    for (const z of zones) {
      alive.add(z.id);
      let m = this.map.get(z.id);
      if (!m) {
        const color = z.kind === 'burn' ? 0xff6a2d : z.kind === 'frostField' ? 0x7fe9ff : 0xff4d4d;
        m = new THREE.Mesh(this.geo, new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.3, depthWrite: false, toneMapped: false }));
        m.rotation.x = -Math.PI / 2;
        m.renderOrder = 4;
        m.position.set(z.x, groundY(z.x, z.z) + 0.12, z.z);
        m.scale.set(z.r, z.r, 1);
        this.group.add(m);
        this.map.set(z.id, m);
      }
      const mat = m.material as THREE.MeshBasicMaterial;
      if (z.kind === 'airstrikeWarn') {
        mat.opacity = 0.25 + 0.3 * Math.abs(Math.sin(time * 14));
        m.scale.setScalar(z.r * (0.98 + 0.04 * Math.sin(time * 20)));
      } else if (z.kind === 'burn') {
        mat.opacity = 0.22 + 0.12 * Math.sin(time * 9 + z.id);
      } else {
        mat.opacity = 0.2 + 0.08 * Math.sin(time * 4 + z.id);
      }
    }
    for (const [id, m] of this.map) {
      if (!alive.has(id)) { this.group.remove(m); (m.material as THREE.Material).dispose(); this.map.delete(id); }
    }
  }

  clear() {
    for (const [, m] of this.map) { this.group.remove(m); (m.material as THREE.Material).dispose(); }
    this.map.clear();
  }
}

/* ------------------------------ 浮动文字（DOM） ------------------------------ */

interface FloatText { el: HTMLDivElement; life: number; max: number; x: number; y: number; z: number; vy: number; }

export class FloatTexts {
  private pool: FloatText[] = [];
  private active: FloatText[] = [];
  enabled = true;
  private v = new THREE.Vector3();

  constructor(private container: HTMLElement) {}

  add(x: number, y: number, z: number, text: string, color: string, size = 1) {
    if (!this.enabled) return;
    if (this.active.length > 42) return;
    let f = this.pool.pop();
    if (!f) {
      const el = document.createElement('div');
      el.className = 'float-text';
      this.container.appendChild(el);
      f = { el, life: 0, max: 1, x: 0, y: 0, z: 0, vy: 0 };
    }
    f.el.textContent = text;
    f.el.style.color = color;
    f.el.style.fontSize = `${Math.round(13 * size)}px`;
    f.el.style.display = 'block';
    f.x = x; f.y = y; f.z = z;
    f.life = f.max = 0.85;
    f.vy = 1.6;
    this.active.push(f);
  }

  update(dt: number, camera: THREE.Camera, w: number, h: number) {
    for (let i = this.active.length - 1; i >= 0; i--) {
      const f = this.active[i];
      f.life -= dt;
      if (f.life <= 0) {
        f.el.style.display = 'none';
        this.active.splice(i, 1);
        this.pool.push(f);
        continue;
      }
      f.y += f.vy * dt;
      this.v.set(f.x, f.y, f.z).project(camera);
      if (this.v.z > 1) { f.el.style.display = 'none'; continue; }
      const sx = (this.v.x * 0.5 + 0.5) * w;
      const sy = (-this.v.y * 0.5 + 0.5) * h;
      const k = f.life / f.max;
      f.el.style.transform = `translate(-50%,-50%) translate(${sx.toFixed(1)}px,${sy.toFixed(1)}px) scale(${(0.8 + 0.4 * (1 - k)).toFixed(2)})`;
      f.el.style.opacity = String(Math.min(1, k * 2.2));
    }
  }

  clear() {
    for (const f of this.active) { f.el.style.display = 'none'; this.pool.push(f); }
    this.active.length = 0;
  }
}
