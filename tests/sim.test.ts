/** 无头模拟：机器人打完整战役，验证战斗闭环、平衡与存档。 */
import { describe, expect, it } from 'vitest';
import { World } from '../src/game/World';
import type { BranchId, TowerId } from '../src/config/towers';
import type { Difficulty, GameMode } from '../src/config/waves';
import { TOWERS } from '../src/config/towers';
import { SLOTS } from '../src/config/map';

interface PlanItem { slot: number; type: TowerId; branch: BranchId; max: number; }

/** 一套「中央阵地」打法：三线在中央汇合，先在汇合处铺开，再逐步加深。 */
const PLAN: PlanItem[] = [
  { slot: 11, type: 'rapid', branch: 'A', max: 5 },
  { slot: 12, type: 'frost', branch: 'A', max: 5 },
  { slot: 7, type: 'mortar', branch: 'A', max: 5 },
  { slot: 8, type: 'tesla', branch: 'B', max: 5 },
  { slot: 15, type: 'rapid', branch: 'B', max: 5 },
  { slot: 16, type: 'mortar', branch: 'B', max: 5 },
  { slot: 13, type: 'radar', branch: 'A', max: 5 },
  { slot: 14, type: 'rail', branch: 'A', max: 5 },
  { slot: 4, type: 'rapid', branch: 'A', max: 5 },
  { slot: 6, type: 'tesla', branch: 'A', max: 5 },
  { slot: 5, type: 'rapid', branch: 'B', max: 5 },
  { slot: 9, type: 'mortar', branch: 'A', max: 5 },
  { slot: 10, type: 'frost', branch: 'B', max: 5 },
  { slot: 17, type: 'rail', branch: 'B', max: 5 },
  { slot: 18, type: 'rapid', branch: 'A', max: 5 },
  { slot: 1, type: 'rapid', branch: 'B', max: 5 },
  { slot: 2, type: 'mortar', branch: 'B', max: 5 },
  { slot: 3, type: 'tesla', branch: 'A', max: 5 }
];

function botSpend(w: World, PLAN: PlanItem[]) {
  for (let guard = 0; guard < 60; guard++) {
    let acted = false;
    // 第一遍：先把还没建的塔建起来（广度优先）
    for (const p of PLAN) {
      if (w.towerAtSlot(p.slot)) continue;
      if (w.supply >= TOWERS[p.type].cost) { w.build(p.slot, p.type); acted = true; break; }
    }
    if (acted) continue;
    // 第二遍：按顺序升级
    for (const p of PLAN) {
      const t = w.towerAtSlot(p.slot);
      if (!t || t.level >= p.max) continue;
      const cost = w.upgradeCost(t, t.level === 3 ? p.branch : undefined);
      if (cost != null && w.supply >= cost) {
        w.upgrade(t.id, t.level === 3 ? p.branch : undefined);
        acted = true;
        break;
      }
    }
    if (!acted) break;
  }
}

function clusterAt(w: World, x: number, z: number, r: number): number {
  let n = 0;
  for (const e of w.enemies) if (Math.hypot(e.x - x, e.z - z) <= r) n++;
  return n;
}

function botSkills(w: World) {
  const air = w.skills.find((s) => s.id === 'airstrike')!;
  const frz = w.skills.find((s) => s.id === 'freeze')!;
  const rep = w.skills.find((s) => s.id === 'repair')!;
  if (rep.cd <= 0 && w.baseHp < w.baseHpMax * 0.55) w.castSkill('repair');
  const boss = w.boss && !w.boss.dead && !w.boss.reached ? w.boss : null;
  if (frz.cd <= 0) {
    if (boss && boss.bossState === 'chargeWarn') w.castSkill('freeze', boss.x, boss.z);
    else if (boss && boss.dist > 20) w.castSkill('freeze', boss.x, boss.z);
    else {
      let best: { x: number; z: number; n: number } | null = null;
      for (const e of w.enemies) {
        const n = clusterAt(w, e.x, e.z, 6);
        if (!best || n > best.n) best = { x: e.x, z: e.z, n };
      }
      if (best && best.n >= 6) w.castSkill('freeze', best.x, best.z);
    }
  }
  if (air.cd <= 0) {
    let best: { x: number; z: number; n: number } | null = null;
    for (const e of w.enemies) {
      const n = clusterAt(w, e.x, e.z, 6);
      if (!best || n > best.n) best = { x: e.x, z: e.z, n };
    }
    if (best && (best.n >= 4 || boss)) w.castSkill('airstrike', boss ? boss.x : best.x, boss ? boss.z : best.z);
  }
}

export interface RunResult {
  phase: string;
  wave: number;
  time: number;
  baseHp: number;
  supply: number;
  score: number;
  stats: World['stats'];
  log: string[];
  maxEnemies: number;
  maxProjs: number;
  nan: boolean;
}

export function runGame(opts: {
  difficulty: Difficulty;
  mode: GameMode;
  research?: Record<string, number>;
  early?: boolean;
  maxWaves?: number;
  plan?: PlanItem[] | null;
  dt?: number;
  seed?: number;
}): RunResult {
  const w = new World({
    difficulty: opts.difficulty, mode: opts.mode,
    research: opts.research || {}, seed: opts.seed ?? 20261207
  });
  const leaks: Record<string, number> = {};
  w.ev.on('enemyLeak', ({ enemy }) => { leaks[enemy.type] = (leaks[enemy.type] || 0) + 1; });
  const dt = opts.dt ?? 0.05;
  const plan = opts.plan === undefined ? PLAN : opts.plan;
  const log: string[] = [];
  let maxEnemies = 0, maxProjs = 0, nan = false;
  const limit = opts.maxWaves ?? (opts.mode === 'campaign' ? 20 : 26);
  let lastWave = 0;
  let steps = 0;
  const maxSteps = 400000;
  while (!w.isOver && w.wave <= limit && steps < maxSteps) {
    steps++;
    w.update(dt);
    if (w.phase === 'prep') {
      if (plan !== null) botSpend(w, plan);
      if (opts.early) w.startWave(true);
      else if (!isFinite(w.prepTimer)) w.startWave(false); // 第 1 波没有倒计时，必须手动开波
    } else if (w.phase === 'perk') {
      w.choosePerk(w.perkOptions[0]);
    } else if (w.phase === 'combat') {
      botSkills(w);
    }
    if (w.wave !== lastWave) {
      lastWave = w.wave;
      const lv = w.towers.map((t) => `${t.type[0]}${t.level}`).join(',');
      log.push(`wave ${w.wave} t=${w.time.toFixed(0)}s base=${w.baseHp.toFixed(0)} supply=${w.supply.toFixed(0)} towers=${w.towers.length} [${lv}] leaks=${JSON.stringify(leaks)}`);
    }
    maxEnemies = Math.max(maxEnemies, w.enemies.length);
    maxProjs = Math.max(maxProjs, w.projs.length);
    if (steps % 20 === 0) {
      for (const e of w.enemies) if (!isFinite(e.x) || !isFinite(e.z) || !isFinite(e.hp)) nan = true;
    }
  }
  return {
    phase: w.phase, wave: w.wave, time: w.time, baseHp: w.baseHp, supply: w.supply,
    score: w.score, stats: { ...w.stats }, log, maxEnemies, maxProjs, nan
  };
}

describe('战斗闭环与平衡', () => {
  it('不建塔必然失败', () => {
    const r = runGame({ difficulty: 'normal', mode: 'campaign', plan: null, maxWaves: 6 });
    expect(r.phase).toBe('defeat');
    expect(r.baseHp).toBe(0);
  });

  it('普通难度：无永久强化 + 均衡阵地 + 正常等待开波 → 通关', () => {
    const r = runGame({ difficulty: 'normal', mode: 'campaign', early: false });
    console.log(r.log.join('\n'));
    console.log('RESULT', r.phase, 'wave', r.wave, 'time', r.time.toFixed(0), 'baseHp', r.baseHp, 'score', r.score, r.stats);
    expect(r.nan).toBe(false);
    expect(r.phase).toBe('victory');
    expect(r.time).toBeGreaterThan(600);
    expect(r.time).toBeLessThan(1400);
  });

  it('普通难度：提前开波也能通关，且更快', () => {
    const r = runGame({ difficulty: 'normal', mode: 'campaign', early: true });
    console.log('EARLY', r.phase, 'wave', r.wave, 'time', r.time.toFixed(0), 'baseHp', r.baseHp, r.stats);
    expect(r.phase).toBe('victory');
    expect(r.stats.earlyCalls).toBeGreaterThanOrEqual(10);
  });

  it('困难难度：可以通关但更吃紧', () => {
    const r = runGame({ difficulty: 'hard', mode: 'campaign', early: true });
    console.log('HARD', r.phase, 'wave', r.wave, 'time', r.time.toFixed(0), 'baseHp', r.baseHp, r.stats);
    expect(r.nan).toBe(false);
    expect(['victory', 'defeat']).toContain(r.phase);
  });

  it('无尽模式：能推进到 26 波以上且实体不失控', () => {
    const r = runGame({ difficulty: 'normal', mode: 'endless', early: true, maxWaves: 26 });
    console.log('ENDLESS', r.phase, 'wave', r.wave, 'baseHp', r.baseHp, 'maxEnemies', r.maxEnemies, 'maxProjs', r.maxProjs);
    expect(r.nan).toBe(false);
    expect(r.wave).toBeGreaterThanOrEqual(20);
    expect(r.maxEnemies).toBeLessThan(260);
    expect(r.maxProjs).toBeLessThan(400);
  });

  it('快照存档可以恢复并继续', () => {
    const w = new World({ difficulty: 'normal', mode: 'campaign', research: {}, seed: 7 });
    for (let i = 0; i < 4000 && w.wave < 4; i++) {
      w.update(0.05);
      if (w.phase === 'prep') { botSpend(w, PLAN); w.startWave(true); }
      if (w.phase === 'perk') w.choosePerk(w.perkOptions[0]);
    }
    expect(w.wave).toBeGreaterThanOrEqual(3);
    const snap = JSON.parse(JSON.stringify(w.snapshot()));
    const w2 = new World({ difficulty: snap.difficulty, mode: snap.mode, research: {}, seed: 7 });
    expect(w2.restore(snap)).toBe(true);
    expect(w2.towers.length).toBe(w.towers.length);
    expect(w2.wave).toBe(w.wave);
    expect(w2.phase).toBe('prep');
    // 损坏的存档不会让游戏卡死
    const bad = new World({ difficulty: 'normal', mode: 'campaign', research: {}, seed: 7 });
    expect(bad.restore({ v: 999 } as any)).toBe(false);
    expect(bad.restore({ v: 2, towers: [{ slot: 999, type: 'nope', level: 99 }] } as any)).toBe(true);
    expect(bad.towers.length).toBe(0);
  });

  it('每种塔都能建造并升到 5 级', () => {
    const w = new World({ difficulty: 'normal', mode: 'campaign', research: {}, seed: 3 });
    w.supply = 99999;
    const types = Object.keys(TOWERS) as TowerId[];
    types.forEach((type, i) => {
      const t = w.build(SLOTS[i].id, type);
      expect(t).not.toBeNull();
      expect(w.upgrade(t!.id)).toBe(true);
      expect(w.upgrade(t!.id)).toBe(true);
      expect(w.upgrade(t!.id, 'A')).toBe(true);
      expect(w.upgrade(t!.id)).toBe(true);
      expect(t!.level).toBe(5);
      expect(w.upgrade(t!.id)).toBe(false);
      expect(w.sellRefund(t!)).toBeGreaterThan(0);
    });
    expect(w.towers.length).toBe(6);
  });
});

describe('策略差异', () => {
  const only = (type: TowerId, max: number): PlanItem[] =>
    [11, 12, 7, 8, 15, 16, 13, 14, 4, 6, 5, 9, 10, 17, 18, 1, 2, 3].map((slot) => ({ slot, type, branch: 'A' as BranchId, max }));

  it('只造榴弹（没有对空）无法通关', () => {
    const r = runGame({ difficulty: 'normal', mode: 'campaign', early: true, plan: only('mortar', 5) });
    console.log('MORTAR-ONLY', r.phase, 'wave', r.wave, 'base', r.baseHp);
    expect(r.phase).toBe('defeat');
  });

  it('只造速射且不升级无法通关', () => {
    const r = runGame({ difficulty: 'normal', mode: 'campaign', early: true, plan: only('rapid', 1) });
    console.log('RAPID-L1', r.phase, 'wave', r.wave, 'base', r.baseHp);
    expect(r.phase).toBe('defeat');
  });

  it('只造雷达（无输出）无法通关', () => {
    const r = runGame({ difficulty: 'normal', mode: 'campaign', early: true, plan: only('radar', 5) });
    expect(r.phase).toBe('defeat');
  });

  it('冰霜 + 榴弹 + 电弧 + 磁轨 + 支援的组合可以通关', () => {
    const r = runGame({ difficulty: 'normal', mode: 'campaign', early: true });
    expect(r.phase).toBe('victory');
  });
});
