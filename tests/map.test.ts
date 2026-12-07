/** 地图合法性校验：建造位、路线、潮汐浅滩。 */
import { describe, expect, it } from 'vitest';
import { PATHS, SLOTS, SHOAL, WORLD, groundHeight, terrainHeight, padHeight, tideOfWave } from '../src/config/map';
import { TIDE_SCHEDULE } from '../src/config/map';

function distToPath(px: number, pz: number, pts: { x: number; z: number }[]) {
  let best = Infinity;
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i], b = pts[i + 1];
    const dx = b.x - a.x, dz = b.z - a.z;
    const l2 = dx * dx + dz * dz || 1;
    const t = Math.max(0, Math.min(1, ((px - a.x) * dx + (pz - a.z) * dz) / l2));
    const d = Math.hypot(px - (a.x + dx * t), pz - (a.z + dz * t));
    if (d < best) best = d;
  }
  return best;
}

describe('地图', () => {
  it('有 16-20 个建造位，且都在安全平台高度上', () => {
    expect(SLOTS.length).toBeGreaterThanOrEqual(16);
    expect(SLOTS.length).toBeLessThanOrEqual(20);
    for (const s of SLOTS) {
      expect(padHeight(s)).toBeGreaterThan(WORLD.waterHigh + 0.3);
      expect(groundHeight(s.x, s.z)).toBeGreaterThan(WORLD.waterHigh + 0.3);
    }
  });

  it('建造位不压在地面进攻路线上', () => {
    for (const s of SLOTS) {
      for (const [name, p] of Object.entries(PATHS)) {
        if (name.startsWith('air')) continue; // 空中路线在 4 米高度，不与炮塔冲突
        const d = distToPath(s.x, s.z, p.pts);
        expect(d, `slot ${s.id} vs ${name}`).toBeGreaterThan(2.5);
      }
    }
  });

  it('建造位彼此不重叠', () => {
    for (let i = 0; i < SLOTS.length; i++) {
      for (let j = i + 1; j < SLOTS.length; j++) {
        const d = Math.hypot(SLOTS[i].x - SLOTS[j].x, SLOTS[i].z - SLOTS[j].z);
        expect(d, `slot ${SLOTS[i].id} & ${SLOTS[j].id}`).toBeGreaterThan(4);
      }
    }
  });

  it('地面路线在登陆后可通行（不穿越深海）', () => {
    for (const name of ['N', 'S', 'Wlow', 'Whigh', 'flankHigh']) {
      const p = PATHS[name];
      const samples = p.sample(1.0);
      // 出生点之后（离岸 16 米起）必须高于低潮海面
      for (const s of samples) {
        const d = Math.hypot(s.x - p.pts[0].x, s.z - p.pts[0].z);
        if (d < 16) continue;
        expect(terrainHeight(s.x, s.z), `${name} @${s.x.toFixed(1)},${s.z.toFixed(1)}`).toBeGreaterThan(WORLD.waterLow + 0.15);
      }
    }
  });

  it('浅滩捷径：涨潮被淹没，退潮露出', () => {
    const p = PATHS.Wlow;
    let covered = 0;
    let exposed = 0;
    for (const s of p.sample(1.0)) {
      if (s.x < SHOAL.x0 + 2 || s.x > SHOAL.x1 - 1) continue;
      const h = terrainHeight(s.x, s.z);
      if (h < WORLD.waterHigh - 0.05) covered++;
      if (h > WORLD.waterLow + 0.05) exposed++;
    }
    expect(covered).toBeGreaterThan(10);
    expect(exposed).toBeGreaterThan(10);
  });

  it('退潮捷径明显短于涨潮绕行路线', () => {
    expect(PATHS.Wlow.length).toBeLessThan(PATHS.Whigh.length * 0.85);
    expect(PATHS.Whigh.length).toBeGreaterThan(PATHS.N.length * 0.95);
  });

  it('远海确实是深海（海床不能被基地平台误抬）', () => {
    for (const [x, z] of [[-45, -30], [-45, 30], [45, -30], [45, 30], [-48, 0], [46, 20]]) {
      expect(terrainHeight(x, z), `${x},${z}`).toBeLessThan(-2.0);
    }
  });

  it('涨潮水道是浅水而不是深海', () => {
    for (const [x, z] of [[-31, -18], [-22, -22], [-31, 19], [-22, 23]]) {
      const h = terrainHeight(x, z);
      expect(h, `${x},${z}`).toBeGreaterThan(WORLD.waterLow + 0.15);
      expect(h, `${x},${z}`).toBeLessThan(WORLD.waterHigh);
    }
  });

  it('潮汐时间表长度与战役波数一致', () => {
    expect(TIDE_SCHEDULE.length).toBe(20);
    expect(tideOfWave(1)).toBe('high');
    expect(tideOfWave(3)).toBe('low');
    expect(tideOfWave(21)).toBe('high');
  });
});
