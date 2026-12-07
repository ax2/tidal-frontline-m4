/** 通用数学与路径工具（不依赖渲染层，可在 Node 中跑模拟测试）。 */

export interface Vec2 { x: number; z: number; }

export const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const smoothstep = (a: number, b: number, v: number) => {
  const t = clamp((v - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
export const dist2 = (ax: number, az: number, bx: number, bz: number) => Math.hypot(ax - bx, az - bz);

/** 可复现的伪随机数（mulberry32）。 */
export class RNG {
  private s: number;
  constructor(seed = 1234567) { this.s = seed >>> 0; }
  next(): number {
    let t = (this.s += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  range(a: number, b: number) { return a + (b - a) * this.next(); }
  int(a: number, b: number) { return Math.floor(this.range(a, b + 1)); }
  pick<T>(arr: T[]): T { return arr[Math.floor(this.next() * arr.length)]; }
  chance(p: number) { return this.next() < p; }
  shuffle<T>(arr: T[]): T[] {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(this.next() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }
}

/** 折线路径：按弧长采样，供敌人移动与路线预览使用。 */
export class Path {
  readonly pts: Vec2[];
  readonly segLen: number[] = [];
  readonly cum: number[] = [];
  readonly length: number;

  constructor(points: [number, number][]) {
    this.pts = points.map(([x, z]) => ({ x, z }));
    let acc = 0;
    this.cum.push(0);
    for (let i = 0; i < this.pts.length - 1; i++) {
      const a = this.pts[i], b = this.pts[i + 1];
      const l = Math.hypot(b.x - a.x, b.z - a.z);
      this.segLen.push(l);
      acc += l;
      this.cum.push(acc);
    }
    this.length = acc;
  }

  /** 弧长 d 处的位置与朝向。 */
  at(d: number, out: { x: number; z: number; dirX: number; dirZ: number }) {
    const dd = clamp(d, 0, this.length);
    let i = 0;
    // 线性查找足够（点数很少）
    while (i < this.segLen.length - 1 && this.cum[i + 1] < dd) i++;
    const a = this.pts[i], b = this.pts[i + 1];
    const l = this.segLen[i] || 1;
    const t = (dd - this.cum[i]) / l;
    out.x = a.x + (b.x - a.x) * t;
    out.z = a.z + (b.z - a.z) * t;
    out.dirX = (b.x - a.x) / l;
    out.dirZ = (b.z - a.z) / l;
    return out;
  }

  /** 沿路径等距采样点。 */
  sample(step: number): Vec2[] {
    const res: Vec2[] = [];
    const tmp = { x: 0, z: 0, dirX: 0, dirZ: 0 };
    for (let d = 0; d <= this.length; d += step) {
      this.at(d, tmp);
      res.push({ x: tmp.x, z: tmp.z });
    }
    return res;
  }
}

/** 简易事件总线。 */
export class Emitter<E extends Record<string, any>> {
  private map = new Map<keyof E, Set<(p: any) => void>>();
  on<K extends keyof E>(k: K, fn: (p: E[K]) => void) {
    let s = this.map.get(k);
    if (!s) { s = new Set(); this.map.set(k, s); }
    s.add(fn);
    return () => { s!.delete(fn); };
  }
  emit<K extends keyof E>(k: K, p: E[K]) {
    const s = this.map.get(k);
    if (s) for (const fn of Array.from(s)) fn(p);
  }
  clear() { this.map.clear(); }
}

export const fmt = (n: number) => {
  if (n >= 100000) return (n / 1000).toFixed(0) + 'k';
  if (n >= 10000) return (n / 1000).toFixed(1) + 'k';
  return String(Math.round(n));
};
