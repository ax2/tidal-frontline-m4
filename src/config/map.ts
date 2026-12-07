/**
 * 海岛地图配置：地形高度函数、进攻路线、建造位、潮汐时间表。
 * 坐标系：XZ 平面，单位约等于米；x 向东为正（基地在东侧），z 向南为正。
 */
import { Path, clamp, smoothstep, type Vec2 } from '../core/math';

export type Tide = 'high' | 'low';
export type LaneId = 'N' | 'S' | 'W' | 'airN' | 'airS';

export const WORLD = {
  minX: -50, maxX: 48, minZ: -34, maxZ: 34,
  base: { x: 33, z: 0, r: 4.2 },
  /** 高潮位 / 低潮位海面高度 */
  waterHigh: 0.0,
  waterLow: -0.62
};

/* ------------------------------------------------------------------ */
/* 地形                                                                */
/* ------------------------------------------------------------------ */

const ell = (x: number, z: number, cx: number, cz: number, rx: number, rz: number) =>
  Math.hypot((x - cx) / rx, (z - cz) / rz);

const bump = (d: number, r: number) => {
  const t = clamp(1 - d / r, 0, 1);
  return t * t * (3 - 2 * t);
};

/** 基础陆地掩码（>0 为陆地内部）。 */
export function landMask(x: number, z: number): number {
  const e1 = 1 - ell(x, z, 15, 0, 28, 25);      // 主体
  const e2 = 1 - ell(x, z, -5, -14, 14, 10.5);  // 北滩
  const e3 = 1 - ell(x, z, -5, 14, 14, 10.5);   // 南滩
  return Math.max(e1, e2, e3);
}

/** 礁石位置（海里的小凸起，纯装饰 + 路线参照）。 */
export const REEFS: { x: number; z: number; r: number; h: number }[] = [
  { x: -23, z: -9.5, r: 3.0, h: 2.0 },
  { x: -25, z: 9.5, r: 3.4, h: 2.3 },
  { x: -31, z: -3.5, r: 2.2, h: 1.3 },
  { x: -30, z: 5.5, r: 2.0, h: 1.1 },
  { x: -17, z: -24, r: 2.6, h: 1.7 },
  { x: -17, z: 24, r: 2.6, h: 1.7 },
  { x: -9, z: -25.5, r: 2.0, h: 1.2 },
  { x: -9, z: 25.5, r: 2.0, h: 1.2 }
];

/** 高地（土丘）。 */
export const HILLS = [
  { x: 7, z: -18, r: 7.5, h: 1.9 },
  { x: 9, z: 18, r: 7.5, h: 1.8 }
];

/** 浅滩区域（退潮露出、涨潮淹没）。 */
export const SHOAL = { x0: -27, x1: -1.5, halfZ: 4.6, y: -0.2 };

/**
 * 涨潮时的绕行水道：沿这些折线把海床抬成浅水（-0.38），
 * 让绕行的敌人是「涉水」而不是在深海里游泳，同时在视觉上标出水道。
 */
export const WADE_PATHS: [number, number][][] = [
  // 西侧登陆 · 涨潮绕行（北 / 南水道）
  [[-42, 0], [-38, -9], [-31, -18], [-22, -22], [-14, -19.5], [-8, -14.5], [-6, -12]],
  [[-42, 3], [-38, 11], [-31, 19], [-22, 23], [-14, 20.5], [-8, 15.5], [-6, 12]],
  // 北滩 / 南滩的海上进场段
  [[-42, -15], [-30, -18], [-20, -17.5], [-13, -15.5], [-6, -12]],
  [[-42, 15], [-30, 18], [-20, 17.5], [-13, 15.5], [-6, 12]]
];

function distToPolyline(px: number, pz: number, pts: [number, number][]) {
  let best = Infinity;
  for (let i = 0; i < pts.length - 1; i++) {
    const ax = pts[i][0], az = pts[i][1];
    const dx = pts[i + 1][0] - ax, dz = pts[i + 1][1] - az;
    const l2 = dx * dx + dz * dz || 1;
    const t = clamp(((px - ax) * dx + (pz - az) * dz) / l2, 0, 1);
    const d = Math.hypot(px - (ax + dx * t), pz - (az + dz * t));
    if (d < best) best = d;
  }
  return best;
}

/** 地形高度（不含建造平台）。 */
export function terrainHeight(x: number, z: number): number {
  const e = landMask(x, z);
  // 海床 → 沙滩
  let h = -2.8 + 3.45 * smoothstep(-0.32, 0.22, e);
  // 东部高地（基地所在）
  h += 1.35 * smoothstep(15, 29, x) * smoothstep(-0.05, 0.25, e);
  // 基地平台：只在本岛范围内把地面抬到平台高度（不能影响远处海床）
  const db = Math.hypot(x - WORLD.base.x, z - WORLD.base.z);
  const bk = bump(db, 9.5);
  if (bk > 0) {
    const k = smoothstep(0, 0.5, bk);
    h = Math.max(h, h + (2.35 - h) * k);
  }
  // 土丘
  for (const k of HILLS) h += k.h * bump(Math.hypot(x - k.x, z - k.z), k.r);
  // 礁石
  for (const r of REEFS) h += r.h * bump(Math.hypot(x - r.x, z - r.z), r.r);
  // 浅滩：一条横贯西侧的低矮沙脊（圆角 + 轻微不规则边缘）
  const cx = clamp(x, SHOAL.x0 - 7, SHOAL.x1);
  const cz = clamp(z, -(SHOAL.halfZ - 1.6), SHOAL.halfZ - 1.6);
  const sd = Math.hypot(x - cx, z - cz) + 0.45 * Math.sin(x * 0.8 + 0.7) * Math.cos(z * 1.1 - 0.3);
  const shoal = 1 - smoothstep(0, 3.4, sd);
  if (shoal > 0) {
    const ripple = 0.05 * Math.sin(x * 1.3) * Math.cos(z * 1.7);
    h = Math.max(h, -3 + (3 + SHOAL.y + ripple) * shoal);
  }
  // 轻微的自然起伏（陆地内部）
  const noise = 0.07 * Math.sin(x * 0.55 + 1.3) * Math.cos(z * 0.62 - 0.4) + 0.04 * Math.sin(x * 1.7 + z * 1.1);
  h += noise * smoothstep(0.05, 0.4, e);
  // 涨潮绕行水道（浅水）
  if (h < -0.38) {
    for (const wp of WADE_PATHS) {
      const d = distToPolyline(x, z, wp);
      if (d < 5) {
        const k = 1 - smoothstep(2.6, 5, d);
        h = Math.max(h, -2.8 + (2.8 - 0.38) * k);
      }
    }
  }
  return h;
}

/* ------------------------------------------------------------------ */
/* 建造位                                                              */
/* ------------------------------------------------------------------ */

export interface SlotDef {
  id: number;
  x: number;
  z: number;
  name: string;
  /** 高地：射程 +12% */
  elevated?: boolean;
  /** 位置说明（建造面板展示） */
  note: string;
}

export const SLOTS: SlotDef[] = [
  { id: 1, x: -16, z: -10.5, name: '北滩头', note: '覆盖北滩登陆段，敌人刚上岸最密集' },
  { id: 2, x: -16, z: 10.5, name: '南滩头', note: '覆盖南滩登陆段' },
  { id: 3, x: -8, z: -18.5, name: '礁石台', note: '北滩外侧，能同时看到北滩与海上' },
  { id: 4, x: -1.5, z: -12.5, name: '北弯道', note: '北滩路线拐角，停留时间长' },
  { id: 5, x: -8.5, z: 5.5, name: '中滩南', note: '退潮时紧邻浅滩捷径' },
  { id: 6, x: -8.5, z: -5.5, name: '中滩北', note: '退潮时紧邻浅滩捷径' },
  { id: 7, x: 6, z: -7.5, name: '北坡', note: '北线中段，兼顾中央汇合处' },
  { id: 8, x: 6, z: 7.5, name: '南坡', note: '南线中段，兼顾中央汇合处' },
  { id: 9, x: 7, z: -18, name: '北高地', elevated: true, note: '高地：射程 +12%，俯瞰北线全段' },
  { id: 10, x: 9, z: 18, name: '南高地', elevated: true, note: '高地：射程 +12%，俯瞰南线全段' },
  { id: 11, x: 13, z: -5, name: '中央北台', note: '三线汇合处，火力利用率最高' },
  { id: 12, x: 13, z: 5, name: '中央南台', note: '三线汇合处，火力利用率最高' },
  { id: 13, x: 18, z: -10, name: '北前哨', note: '基地外围北侧，适合长射程武器' },
  { id: 14, x: 18, z: 10, name: '南前哨', note: '基地外围南侧，适合长射程武器' },
  { id: 15, x: 22.5, z: -4.5, name: '基地前沿北', note: '最后防线，漏网之鱼在此被拦截' },
  { id: 16, x: 22.5, z: 4.5, name: '基地前沿南', note: '最后防线，漏网之鱼在此被拦截' },
  { id: 17, x: 27.5, z: -7, name: '基地北翼', elevated: true, note: '高地：射程 +12%，贴近基地的保险位' },
  { id: 18, x: 27.5, z: 7, name: '基地南翼', elevated: true, note: '高地：射程 +12%，贴近基地的保险位' }
];

/** 建造平台高度：永远高于高潮位，涨潮不会淹没炮塔。 */
export function padHeight(s: { x: number; z: number }): number {
  return Math.max(0.72, terrainHeight(s.x, s.z) + 0.12);
}

/** 含建造平台的最终地表高度。 */
export function groundHeight(x: number, z: number): number {
  let h = terrainHeight(x, z);
  for (const s of SLOTS) {
    const d = Math.hypot(x - s.x, z - s.z);
    if (d < 2.9) {
      const t = 1 - smoothstep(1.9, 2.9, d);
      h = Math.max(h, h + (padHeight(s) - h) * t);
    }
  }
  return h;
}

/* ------------------------------------------------------------------ */
/* 进攻路线                                                            */
/* ------------------------------------------------------------------ */

const BASE_IN = [WORLD.base.x - 1.2, WORLD.base.z] as [number, number];

const RAW: Record<string, [number, number][]> = {
  // 北滩线（常年可用）
  N: [[-42, -15], [-30, -18], [-20, -17.5], [-13, -15.5], [-6, -12], [-1, -7], [4, -3.5], [11, -2], [19, -1], [26, 0], BASE_IN],
  // 南滩线（常年可用）
  S: [[-42, 15], [-30, 18], [-20, 17.5], [-13, 15.5], [-6, 12], [-1, 7], [4, 3.5], [11, 2], [19, 1], [26, 0], BASE_IN],
  // 西侧登陆 · 退潮：浅滩捷径（最短）
  Wlow: [[-42, 0], [-30, 0], [-20, 0.3], [-10, -0.3], [-2, 0], [5, 0], [12, 0], [19, 0], [26, 0], BASE_IN],
  // 西侧登陆 · 涨潮：绕行北侧水道并入北滩线
  Whigh: [[-42, 0], [-38, -9], [-31, -18], [-22, -22], [-14, -19.5], [-8, -14.5], [-6, -12], [-1, -7], [4, -3.5], [11, -2], [19, -1], [26, 0], BASE_IN],
  // 两栖突袭艇 · 涨潮侧翼：绕行南侧水道并入南滩线
  flankHigh: [[-42, 3], [-38, 11], [-31, 19], [-22, 23], [-14, 20.5], [-8, 15.5], [-6, 12], [-1, 7], [4, 3.5], [11, 2], [19, 1], [26, 0], BASE_IN],
  // 空中北线
  airN: [[-44, -8], [-24, -15], [-6, -15], [8, -9], [20, -4], [28, -1], BASE_IN],
  // 空中南线
  airS: [[-44, 8], [-24, 15], [-6, 15], [8, 9], [20, 4], [28, 1], BASE_IN]
};

export const PATHS: Record<string, Path> = Object.fromEntries(
  Object.entries(RAW).map(([k, v]) => [k, new Path(v)])
);

/** 某条进攻道在指定潮汐下实际使用的路径。 */
export function lanePath(lane: LaneId, tide: Tide, flank = false): Path {
  if (lane === 'N') return PATHS.N;
  if (lane === 'S') return PATHS.S;
  if (lane === 'airN') return PATHS.airN;
  if (lane === 'airS') return PATHS.airS;
  if (flank) return tide === 'low' ? PATHS.Wlow : PATHS.flankHigh;
  return tide === 'low' ? PATHS.Wlow : PATHS.Whigh;
}

export const LANE_NAME: Record<LaneId, string> = {
  N: '北滩', S: '南滩', W: '西侧登陆', airN: '空中北线', airS: '空中南线'
};

/** 路线颜色（路线预览用）。 */
export const LANE_COLOR: Record<LaneId, number> = {
  N: 0xff7a45, S: 0xffb347, W: 0x4de3ff, airN: 0xb38bff, airS: 0x7c9cff
};

/* ------------------------------------------------------------------ */
/* 潮汐时间表                                                          */
/* ------------------------------------------------------------------ */

/** 第 n 波（1 起）的潮汐状态。潮汐只在波次边界切换。 */
export const TIDE_SCHEDULE: Tide[] = [
  'high', 'high', 'low', 'low', 'high',      // 1-5
  'high', 'high', 'low', 'high', 'high',     // 6-10
  'high', 'high', 'low', 'high', 'low',      // 11-15
  'high', 'low', 'high', 'low', 'high'       // 16-20
];

export function tideOfWave(wave: number): Tide {
  if (wave <= TIDE_SCHEDULE.length) return TIDE_SCHEDULE[wave - 1];
  // 无尽模式：每 2 波切换一次
  return Math.floor((wave - 1) / 2) % 2 === 0 ? 'high' : 'low';
}

/** 潮汐说明文案。 */
export function tideText(t: Tide): string {
  return t === 'low'
    ? '退潮：西侧浅滩露出，敌人改走中央捷径（路线更短）'
    : '涨潮：浅滩被淹没，西侧敌人绕行礁石水道（路线更长）';
}

/** 出生点（用于路线预览与镜头）。 */
export const SPAWNS: Record<LaneId, Vec2> = {
  N: { x: -42, z: -15 }, S: { x: -42, z: 15 }, W: { x: -42, z: 0 },
  airN: { x: -44, z: -8 }, airS: { x: -44, z: 8 }
};
