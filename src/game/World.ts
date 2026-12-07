/**
 * 游戏世界：纯逻辑层。不依赖 Three.js，可在 Node 中直接跑模拟。
 * 所有伤害、移动、生成、技能与冷却都使用「游戏时间」（update 传入的 dt）。
 */
import { Emitter, Path, RNG, clamp } from '../core/math';
import { CAPS, SELL_REFUND, TOWERS, type BranchId, type TowerId, type TowerStats } from '../config/towers';
import { BOSS, ELITE, ENEMIES, type EnemyId } from '../config/enemies';
import { groundHeight, lanePath, padHeight, SLOTS, WORLD, tideOfWave, type LaneId, type Tide } from '../config/map';
import { CAMPAIGN_WAVES, DIFFICULTY, EARLY_BOUNTY_MAX, EARLY_BOUNTY_PER_SEC, PREP_TIME, bossHpScale, getWave, waveHpScale, type Difficulty, type GameMode, type SpawnGroup } from '../config/waves';
import { AIRSTRIKE_BASE, FREEZE_DUR, FREEZE_SLOW, FREEZE_SLOW_DUR, REPAIR_PCT, SKILLS, type SkillId } from '../config/skills';
import { PERKS, applyPerk, baseMods, type Mods } from '../config/perks';
import { applyResearchToMods, researchMods, type ResearchMods } from '../config/research';
import type {
  EnemyInst, GameEvents, Phase, Proj, RunStats, SkillState, Snapshot, TargetPriority, TowerInst, WorldOptions, Zone
} from './types';

export const SNAPSHOT_VERSION = 2;

interface SpawnEvent { t: number; type: EnemyId; lane: LaneId; elite: boolean; }

export interface WaveInfoItem { type: EnemyId; count: number; elite: boolean; lanes: LaneId[]; }
export interface WaveInfo {
  wave: number;
  tide: Tide;
  tideChanges: boolean;
  boss: EnemyId | null;
  items: WaveInfoItem[];
  tip: string;
  reward: number;
}

export class World {
  readonly ev = new Emitter<GameEvents>();
  readonly opts: WorldOptions;
  readonly mods: Mods = baseMods();
  readonly res: ResearchMods;
  readonly rng: RNG;

  /** 游戏时间（秒） */
  time = 0;
  phase: Phase = 'prep';
  /** 已完成的波次数 */
  wave = 0;
  supply: number;
  baseHp: number;
  baseHpMax: number;
  baseShield = 0;
  tide: Tide = 'high';
  /** 海面高度（会在两个潮位之间平滑过渡） */
  waterY: number = WORLD.waterHigh;
  towers: TowerInst[] = [];
  enemies: EnemyInst[] = [];
  projs: Proj[] = [];
  zones: Zone[] = [];
  skills: SkillState[] = [];
  perks: Record<string, number> = {};
  stats: RunStats = {
    kills: 0, shatters: 0, earlyCalls: 0, leaked: 0, damageTaken: 0,
    towersBuilt: 0, bossKills: 0, maxTowers: 0, timeElapsed: 0
  };
  score = 0;
  /** 准备阶段倒计时；Infinity 表示等待玩家手动开波 */
  prepTimer = Infinity;
  /** 本波已进行的时间 */
  waveTime = 0;
  boss: EnemyInst | null = null;
  /** 强化候选 */
  perkOptions: string[] = [];

  private spawnQueue: SpawnEvent[] = [];
  private pending: { t: number; fn: () => void }[] = [];
  private nextId = 1;
  private enemyMap = new Map<number, EnemyInst>();
  private shatterMult = 1;
  private bastionActive = false;

  constructor(opts: WorldOptions) {
    this.opts = opts;
    this.rng = new RNG(opts.seed ?? ((Math.random() * 1e9) | 0));
    this.res = researchMods(opts.research || {});
    applyResearchToMods(this.mods, this.res);
    const d = DIFFICULTY[opts.difficulty];
    let baseHp = d.baseHp + this.res.baseHp;
    if (opts.loadout === 'bastion') baseHp += 25;
    this.baseHpMax = baseHp;
    this.baseHp = baseHp;
    this.supply = d.startSupply + this.res.startSupply;
    if (opts.loadout === 'mobile') this.mods.skillCd *= 0.85;
    if (opts.loadout === 'heavy') this.mods.airDmg *= 1.25;
    this.skills = (['airstrike', 'freeze', 'repair'] as SkillId[]).map((id) => ({ id, cd: 0, cdMax: SKILLS[id].cd }));
    this.recomputeSkillCd();
    this.tide = tideOfWave(1);
    this.waterY = this.tide === 'low' ? WORLD.waterLow : WORLD.waterHigh;
  }

  /* ================================================================ */
  /* 查询                                                              */
  /* ================================================================ */

  get difficulty() { return DIFFICULTY[this.opts.difficulty]; }
  get totalWaves() { return this.opts.mode === 'campaign' ? CAMPAIGN_WAVES : Infinity; }
  get isOver() { return this.phase === 'victory' || this.phase === 'defeat'; }

  towerAtSlot(slot: number): TowerInst | undefined {
    return this.towers.find((t) => t.slot === slot);
  }

  enemyById(id: number | null): EnemyInst | undefined {
    if (id == null) return undefined;
    const e = this.enemyMap.get(id);
    return e && !e.dead && !e.reached ? e : undefined;
  }

  statsOf(t: TowerInst): TowerStats {
    const d = TOWERS[t.type];
    if (t.level <= 3) return d.levels[t.level - 1];
    const b = d.branches[t.branch || 'A'];
    return t.level === 4 ? b.l4 : b.l5;
  }

  rangeOf(t: TowerInst, st: TowerStats = this.statsOf(t)): number {
    return st.range * (t.elevated ? 1.12 : 1) * t.rangeMult;
  }

  /** 下一级费用；5 级返回 null。level 3 时需要指定分支。 */
  upgradeCost(t: TowerInst, branch?: BranchId): number | null {
    const d = TOWERS[t.type];
    if (t.level === 1) return d.cost2;
    if (t.level === 2) return d.cost3;
    if (t.level === 3) return d.branches[branch || 'A'].cost4;
    if (t.level === 4) return d.branches[t.branch || 'A'].cost5;
    return null;
  }

  sellRefund(t: TowerInst): number {
    return Math.round(t.invested * (SELL_REFUND + this.res.sellRefund));
  }

  canTarget(type: TowerId, e: EnemyInst): boolean {
    const k = TOWERS[type].target;
    if (k === 'both') return true;
    return k === 'air' ? e.flying : !e.flying;
  }

  /** 下一波情报。 */
  nextWaveInfo(): WaveInfo {
    const wave = this.wave + 1;
    const def = getWave(this.opts.mode, wave);
    const tide = tideOfWave(wave);
    const map = new Map<string, WaveInfoItem>();
    for (const gdef of def.groups) {
      const key = gdef.type + (gdef.elite ? ':e' : '');
      let it = map.get(key);
      if (!it) { it = { type: gdef.type, count: 0, elite: !!gdef.elite, lanes: [] }; map.set(key, it); }
      it.count += gdef.count;
      if (!it.lanes.includes(gdef.lane)) it.lanes.push(gdef.lane);
    }
    return {
      wave, tide, tideChanges: tide !== this.tide, boss: def.boss ?? null,
      items: Array.from(map.values()), tip: def.tip, reward: Math.round(def.reward * (1 + this.res.waveReward))
    };
  }

  /** 当前波剩余敌人数（含未出场）。 */
  remainingEnemies(): number {
    return this.spawnQueue.length + this.enemies.length;
  }

  skillCdMax(id: SkillId): number {
    let cd = SKILLS[id].cd * this.mods.skillCd;
    if (id === 'airstrike') cd *= this.mods.airCd;
    if (id === 'repair') cd *= this.res.repairCd;
    return Math.max(5, cd);
  }

  private recomputeSkillCd() {
    for (const s of this.skills) s.cdMax = this.skillCdMax(s.id);
  }

  /* ================================================================ */
  /* 玩家操作                                                          */
  /* ================================================================ */

  build(slot: number, type: TowerId): TowerInst | null {
    if (this.phase !== 'prep' && this.phase !== 'combat') return null;
    const sd = SLOTS.find((s) => s.id === slot);
    if (!sd || this.towerAtSlot(slot)) return null;
    const cost = TOWERS[type].cost;
    if (this.supply < cost) return null;
    this.supply -= cost;
    const t: TowerInst = {
      id: this.nextId++, slot, type, level: 1, branch: null,
      x: sd.x, y: padHeight(sd), z: sd.z, elevated: !!sd.elevated, invested: cost,
      priority: 'first', cd: 0.3, aim: Math.PI, targetId: null,
      rateMult: 1, rangeMult: 1, dmgMult: 1,
      shotCount: 0, sigCd: 5, rampTarget: null, rampStacks: 0, firstHitDone: false,
      jam: 0, jamWarn: 0, recoil: 0, buildAnim: 0, kills: 0, damageDone: 0
    };
    this.towers.push(t);
    this.stats.towersBuilt++;
    this.stats.maxTowers = Math.max(this.stats.maxTowers, this.towers.length);
    this.ev.emit('towerBuilt', { tower: t });
    return t;
  }

  upgrade(id: number, branch?: BranchId): boolean {
    const t = this.towers.find((x) => x.id === id);
    if (!t || t.level >= 5) return false;
    if (t.level === 3 && !branch) return false;
    const cost = this.upgradeCost(t, branch);
    if (cost == null || this.supply < cost) return false;
    this.supply -= cost;
    t.invested += cost;
    t.level++;
    if (t.level === 4) t.branch = branch!;
    t.buildAnim = 0;
    this.ev.emit('towerUpgraded', { tower: t, branch: t.branch });
    return true;
  }

  sell(id: number): boolean {
    const i = this.towers.findIndex((x) => x.id === id);
    if (i < 0) return false;
    const t = this.towers[i];
    const refund = this.sellRefund(t);
    this.supply += refund;
    this.towers.splice(i, 1);
    this.ev.emit('towerSold', { tower: t, refund });
    this.ev.emit('supply', { amount: refund, reason: 'sell', x: t.x, y: t.y + 1, z: t.z });
    return true;
  }

  setPriority(id: number, p: TargetPriority) {
    const t = this.towers.find((x) => x.id === id);
    if (t) t.priority = p;
  }

  /** 开始下一波。early=true 时按剩余准备时间发放额外补给。 */
  startWave(early = false): boolean {
    if (this.phase !== 'prep') return false;
    let earlyBonus = 0;
    if (early && isFinite(this.prepTimer) && this.prepTimer > 0.5) {
      earlyBonus = Math.min(EARLY_BOUNTY_MAX, Math.ceil(this.prepTimer * EARLY_BOUNTY_PER_SEC));
      this.supply += earlyBonus;
      this.stats.earlyCalls++;
      this.ev.emit('supply', { amount: earlyBonus, reason: 'early' });
    }
    this.wave++;
    this.phase = 'combat';
    this.waveTime = 0;
    this.bastionActive = false;
    for (const t of this.towers) { t.firstHitDone = false; t.rampStacks = 0; t.rampTarget = null; }
    const def = getWave(this.opts.mode, this.wave);
    this.spawnQueue = [];
    for (const gdef of def.groups) {
      for (let i = 0; i < gdef.count; i++) {
        this.spawnQueue.push({ t: gdef.delay + i * gdef.gap, type: gdef.type, lane: gdef.lane, elite: !!gdef.elite });
      }
    }
    this.spawnQueue.sort((a, b) => a.t - b.t);
    this.ev.emit('waveStart', { wave: this.wave, boss: def.boss ?? null });
    if (earlyBonus > 0) this.ev.emit('toast', { text: `提前开波：额外补给 +${earlyBonus}`, kind: 'good' });
    return true;
  }

  castSkill(id: SkillId, x = 0, z = 0): boolean {
    const s = this.skills.find((k) => k.id === id);
    if (!s || s.cd > 0) return false;
    if (this.phase !== 'combat' && this.phase !== 'prep') return false;
    const def = SKILLS[id];
    s.cd = s.cdMax;
    if (id === 'airstrike') {
      const r = def.radius * (this.res.airCarpet ? 1.35 : 1);
      const dmg = AIRSTRIKE_BASE * waveHpScale(Math.max(1, this.wave), this.opts.difficulty) * this.mods.airDmg;
      this.zones.push({ id: this.nextId++, kind: 'airstrikeWarn', x, z, r, until: this.time + def.warn, dps: 0, pierce: 0, slow: 0, tick: 0 });
      const hits = this.res.airCarpet ? 3 : 1;
      for (let i = 0; i < hits; i++) {
        const frac = this.res.airCarpet ? 0.55 : 1;
        this.pending.push({
          t: this.time + def.warn + i * 0.38,
          fn: () => {
            const ox = i === 0 ? 0 : this.rng.range(-r * 0.35, r * 0.35);
            const oz = i === 0 ? 0 : this.rng.range(-r * 0.35, r * 0.35);
            this.areaDamage(x + ox, z + oz, r * (this.res.airCarpet ? 0.8 : 1), dmg * frac, { pierce: 0.6, source: 'skill' });
            this.ev.emit('explosion', { x: x + ox, y: groundHeight(x + ox, z + oz), z: z + oz, r: r * 0.8, kind: 'airstrike' });
          }
        });
      }
    } else if (id === 'freeze') {
      const r = def.radius * this.mods.freezeRadius;
      const dur = FREEZE_DUR + this.mods.freezeDur;
      this.pending.push({
        t: this.time + def.warn,
        fn: () => {
          this.ev.emit('pulse', { x, y: groundHeight(x, z), z, r, kind: 'freeze' });
          for (const e of this.enemies) {
            if (e.dead || e.reached) continue;
            if (Math.hypot(e.x - x, e.z - z) > r + e.radius) continue;
            this.applyControl(e, dur, 'freeze');
            this.applySlow(e, FREEZE_SLOW, FREEZE_SLOW_DUR);
          }
          if (this.res.freezeField) {
            this.zones.push({ id: this.nextId++, kind: 'frostField', x, z, r, until: this.time + FREEZE_SLOW_DUR, dps: 0, pierce: 0, slow: FREEZE_SLOW, tick: 0 });
          }
        }
      });
    } else if (id === 'repair') {
      const amount = this.baseHpMax * REPAIR_PCT * this.res.repairMult;
      const before = this.baseHp;
      this.baseHp = Math.min(this.baseHpMax, this.baseHp + amount);
      const overflow = before + amount - this.baseHp;
      if (this.res.repairShield && overflow > 0) {
        this.baseShield = Math.min(40, this.baseShield + overflow);
      }
      this.ev.emit('pulse', { x: WORLD.base.x, y: 2.4, z: WORLD.base.z, r: 7, kind: 'repair' });
      this.ev.emit('floatingText', { x: WORLD.base.x, y: 4, z: WORLD.base.z, text: `+${Math.round(this.baseHp - before)}`, color: '#7dffb0', size: 1.6 });
    }
    this.ev.emit('skillCast', { id, x, z, r: def.radius });
    return true;
  }

  /** 选择战术强化。 */
  choosePerk(id: string): boolean {
    if (this.phase !== 'perk') return false;
    if (!this.perkOptions.includes(id)) return false;
    this.perks[id] = (this.perks[id] || 0) + 1;
    applyPerk(this.mods, id);
    this.recomputeSkillCd();
    this.perkOptions = [];
    this.phase = 'prep';
    this.ev.emit('perkChosen', { id });
    return true;
  }

  /* ================================================================ */
  /* 主循环                                                            */
  /* ================================================================ */

  update(dt: number) {
    if (this.phase === 'victory' || this.phase === 'defeat' || this.phase === 'perk') return;
    this.time += dt;
    this.stats.timeElapsed = this.time;
    // 海面高度平滑过渡
    const targetWater = this.tide === 'low' ? WORLD.waterLow : WORLD.waterHigh;
    const dw = targetWater - this.waterY;
    this.waterY += clamp(dw, -dt * 0.3, dt * 0.3);

    if (this.phase === 'prep') {
      if (isFinite(this.prepTimer)) {
        this.prepTimer -= dt;
        if (this.prepTimer <= 0) this.startWave(false);
      }
    } else if (this.phase === 'combat') {
      this.waveTime += dt;
      this.updateSpawns();
    }

    this.runPending();
    this.updateAuras();
    this.updateEnemies(dt);
    this.updateTowers(dt);
    this.updateProjs(dt);
    this.updateZones(dt);
    this.updateSkills(dt);
    this.cleanup();
    if (this.phase === 'combat' && this.spawnQueue.length === 0 && this.enemies.length === 0) this.endWave();
  }

  private runPending() {
    if (!this.pending.length) return;
    const due = this.pending.filter((p) => p.t <= this.time);
    if (!due.length) return;
    this.pending = this.pending.filter((p) => p.t > this.time);
    due.sort((a, b) => a.t - b.t);
    for (const p of due) p.fn();
  }

  /* ================================================================ */
  /* 波次                                                              */
  /* ================================================================ */

  private updateSpawns() {
    while (this.spawnQueue.length && this.spawnQueue[0].t <= this.waveTime) {
      const s = this.spawnQueue.shift()!;
      this.spawnEnemy(s.type, s.lane, s.elite);
    }
  }

  spawnEnemy(type: EnemyId, lane: LaneId, elite = false, opts: { dist?: number; path?: Path; escortOf?: number } = {}): EnemyInst {
    const def = ENEMIES[type];
    const scale = def.boss
      ? bossHpScale(Math.max(1, this.wave), this.opts.difficulty)
      : waveHpScale(Math.max(1, this.wave), this.opts.difficulty);
    const hpScale = scale;
    const flank = type === 'raider';
    const path = opts.path ?? lanePath(lane, this.tide, flank);
    const isBoss = !!def.boss;
    const isElite = elite && !isBoss;
    const hp = Math.round(def.hp * hpScale * (isElite ? ELITE.hpMult : 1));
    const e: EnemyInst = {
      id: this.nextId++, type, def, lane, path, dist: opts.dist ?? 0,
      x: 0, y: 0, z: 0, dirX: 1, dirZ: 0,
      hp, hpMax: hp,
      shield: Math.round(def.shield * hpScale * (isElite ? ELITE.hpMult : 1)),
      shieldMax: Math.round(def.shield * hpScale * (isElite ? ELITE.hpMult : 1)),
      armor: def.armor + (isElite ? 3 : 0),
      speed: def.speed, flying: def.flying, elite: isElite || isBoss, boss: isBoss,
      radius: def.radius * (isElite ? ELITE.scale : 1),
      bounty: Math.round(def.bounty * this.difficulty.bountyMult * (isElite && !isBoss ? ELITE.bountyMult : 1)),
      leak: Math.round(def.leak * (isElite && !isBoss ? ELITE.leakMult : 1)),
      scale: isElite ? ELITE.scale : 1,
      slowAmt: 0, slowUntil: 0, stunUntil: 0, frozenUntil: 0, vulnAmt: 0, vulnUntil: 0,
      markAmt: 0, markUntil: 0, markArmor: 0, markBoss: 0,
      burnDps: 0, burnUntil: 0, burnPierce: 0,
      controlCount: 0, controlWindowUntil: 0, controlImmuneUntil: 0,
      lastShieldHit: -99, shatterCdUntil: 0,
      bossPhase: 1, bossTimer: 0, bossTimer2: 0, bossTimer3: 0, bossState: 'idle', bossSub: 0, invulnUntil: 0, dmgMult: 1,
      escortOf: opts.escortOf ?? null,
      hitFlash: 0, wobble: this.rng.range(0, 6.28), dead: false, reached: false, spawnTime: this.time
    };
    if (isBoss) {
      this.boss = e;
      // 寄居蟹入场先暴露弱点（教学），之后进入「缩壳 ↔ 暴露」循环
      if (type === 'bossCrab') { e.bossState = 'exposed'; e.dmgMult = 1 + BOSS.crab.exposeBonus; }
      if (type === 'bossManta') { e.bossTimer = BOSS.manta.summonEvery * 0.5; }
      if (type === 'bossLeviathan') { e.bossTimer = 6; }
    }
    this.placeOnPath(e);
    this.enemies.push(e);
    this.enemyMap.set(e.id, e);
    this.ev.emit('enemySpawn', { enemy: e });
    if (isBoss) {
      this.ev.emit('bossSpawn', { enemy: e });
      this.ev.emit('bossTelegraph', { enemy: e, kind: isBoss ? 'expose' : 'shell', dur: 3, text: `${def.name} 出现！${type === 'bossCrab' ? '弱点暴露：全力输出！' : ''}` });
    }
    return e;
  }

  private placeOnPath(e: EnemyInst) {
    const tmp = { x: 0, z: 0, dirX: 1, dirZ: 0 };
    e.path.at(e.dist, tmp);
    e.x = tmp.x; e.z = tmp.z; e.dirX = tmp.dirX; e.dirZ = tmp.dirZ;
    if (e.flying) {
      e.y = 4.2 + Math.sin(this.time * 1.6 + e.wobble) * 0.25;
    } else {
      e.y = Math.max(groundHeight(e.x, e.z), this.waterY - 0.42);
    }
  }

  private endWave() {
    const def = getWave(this.opts.mode, this.wave);
    const reward = Math.round(def.reward * (1 + this.res.waveReward));
    this.supply += reward;
    this.score += 200 + this.wave * 20;
    this.ev.emit('waveEnd', { wave: this.wave, reward, early: 0 });
    this.ev.emit('supply', { amount: reward, reason: 'wave' });
    if (this.mods.fieldRepair > 0) {
      const before = this.baseHp;
      this.baseHp = Math.min(this.baseHpMax, this.baseHp + this.mods.fieldRepair);
      if (this.baseHp > before) this.ev.emit('floatingText', { x: WORLD.base.x, y: 4, z: WORLD.base.z, text: `+${Math.round(this.baseHp - before)}`, color: '#7dffb0', size: 1.3 });
    }
    const finished = this.wave;
    if (this.opts.mode === 'campaign' && finished >= CAMPAIGN_WAVES) {
      this.score += Math.round(this.baseHp * 20);
      this.phase = 'victory';
      this.ev.emit('victory', { score: this.score });
      return;
    }
    // 潮汐在波次边界切换
    const prev = this.tide;
    const next = tideOfWave(finished + 1);
    this.tide = next;
    if (next !== prev) this.ev.emit('tideChange', { tide: next, prev, wave: finished + 1 });
    this.phase = 'prep';
    this.prepTimer = PREP_TIME;
    // 强化三选一
    if (finished % 4 === 0) {
      const options = this.rollPerks();
      if (options.length) {
        this.perkOptions = options;
        this.phase = 'perk';
        this.ev.emit('perkOffer', { options });
      }
    }
  }

  /** 生成强化候选：优先给当前阵容真正用得上的。 */
  rollPerks(): string[] {
    const built = new Set(this.towers.map((t) => t.type));
    const pool: { id: string; w: number }[] = [];
    for (const p of PERKS) {
      if (p.locked && !this.res.perks.includes(p.id)) continue;
      if ((this.perks[p.id] || 0) >= p.max) continue;
      const relevant = p.tags.length === 0 || p.tags.some((t) => built.has(t));
      pool.push({ id: p.id, w: relevant ? 3 : 1 });
    }
    const out: string[] = [];
    const rng = this.rng;
    while (out.length < 3 && pool.length) {
      const total = pool.reduce((s, p) => s + p.w, 0);
      let r = rng.next() * total;
      let idx = 0;
      for (let i = 0; i < pool.length; i++) { r -= pool[i].w; if (r <= 0) { idx = i; break; } }
      out.push(pool[idx].id);
      pool.splice(idx, 1);
    }
    return out;
  }

  /* ================================================================ */
  /* 敌人                                                              */
  /* ================================================================ */

  private updateEnemies(dt: number) {
    const now = this.time;
    for (const e of this.enemies) {
      if (e.dead || e.reached) continue;
      e.hitFlash = Math.max(0, e.hitFlash - dt * 4);
      e.wobble += dt;

      // 护盾回复
      if (e.shieldMax > 0 && e.shield < e.shieldMax && now - e.lastShieldHit > 4) {
        e.shield = Math.min(e.shieldMax, e.shield + e.shieldMax * 0.12 * dt);
      }
      // 燃烧
      if (now < e.burnUntil) {
        this.damageEnemy(e, e.burnDps * dt, { pierce: e.burnPierce, source: 'burn', silent: true });
        if (e.dead) continue;
      }
      // 维修
      if (e.def.heal) {
        e.bossSub += dt;
        if (e.bossSub >= 0.5) {
          e.bossSub = 0;
          const r = e.def.healRadius || 5;
          let healed = 0;
          for (const o of this.enemies) {
            if (o.dead || o.reached || o.hp >= o.hpMax) continue;
            if (Math.hypot(o.x - e.x, o.z - e.z) > r) continue;
            const amt = e.def.heal * 0.5 * (o === e ? 0.5 : 1) * (1 + (this.wave - 1) * 0.06);
            o.hp = Math.min(o.hpMax, o.hp + amt);
            healed++;
          }
          if (healed) this.ev.emit('statusText', { enemy: e, text: '维修' });
        }
      }
      if (e.boss) this.updateBoss(e, dt);
      if (e.dead || e.reached) continue;

      // 移动
      const controlled = now < e.stunUntil || now < e.frozenUntil;
      if (!controlled) {
        let sp = e.speed;
        if (now < e.slowUntil) sp *= 1 - e.slowAmt;
        if (!e.flying && e.def.waterBoost && groundHeight(e.x, e.z) < this.waterY - 0.15) sp *= 1 + e.def.waterBoost;
        if (e.bossState === 'charging') sp = BOSS.leviathan.chargeSpeed;
        e.dist += sp * dt;
        if (e.bossState === 'charging') {
          e.bossSub -= sp * dt;
          if (e.bossSub <= 0) e.bossState = 'idle';
        }
      }
      if (e.dist >= e.path.length) {
        this.leak(e);
        continue;
      }
      this.placeOnPath(e);
    }
  }

  private leak(e: EnemyInst) {
    e.reached = true;
    this.enemyMap.delete(e.id);
    let dmg = e.leak;
    if (this.baseShield > 0) {
      const ab = Math.min(this.baseShield, dmg);
      this.baseShield -= ab;
      dmg -= ab;
    }
    this.baseHp = Math.max(0, this.baseHp - dmg);
    this.stats.leaked++;
    this.stats.damageTaken += dmg;
    this.ev.emit('enemyLeak', { enemy: e, dmg });
    this.ev.emit('baseDamaged', { dmg, hp: this.baseHp, x: e.x, z: e.z });
    if (this.boss === e) this.boss = null;
    if (this.baseHp <= 0 && this.phase !== 'defeat') {
      this.phase = 'defeat';
      this.ev.emit('defeat', { wave: this.wave });
    }
  }

  /* ---------------------------- Boss ---------------------------- */

  private updateBoss(e: EnemyInst, dt: number) {
    const now = this.time;
    e.bossTimer += dt;
    if (e.type === 'bossCrab') {
      const c = BOSS.crab;
      if (e.bossState === 'shell' && e.bossTimer >= c.shellDur) {
        e.bossState = 'exposed'; e.bossTimer = 0; e.dmgMult = 1 + c.exposeBonus;
        this.ev.emit('bossTelegraph', { enemy: e, kind: 'expose', dur: c.exposeDur, text: '弱点暴露：全力输出！' });
      } else if (e.bossState === 'exposed' && e.bossTimer >= c.exposeDur) {
        e.bossState = 'shell'; e.bossTimer = 0; e.dmgMult = 1 - c.shellReduce;
        this.ev.emit('bossTelegraph', { enemy: e, kind: 'shell', dur: c.shellDur, text: '缩壳：伤害大幅降低' });
      }
    } else if (e.type === 'bossManta') {
      const c = BOSS.manta;
      if (e.bossTimer >= c.summonEvery) {
        e.bossTimer = 0;
        const alive = this.enemies.filter((o) => o.escortOf === e.id && !o.dead && !o.reached).length;
        if (alive < 4) {
          this.ev.emit('bossTelegraph', { enemy: e, kind: 'summon', dur: 0, text: '召唤护盾无人机！' });
          for (let i = 0; i < c.summonCount; i++) {
            const d = this.spawnEnemy('drone', e.lane, false, { dist: Math.max(0, e.dist - 2.2 - i * 1.6), path: e.path, escortOf: e.id });
            d.shieldMax = c.droneShield * waveHpScale(this.wave, this.opts.difficulty);
            d.shield = d.shieldMax;
            d.speed = e.speed;
          }
        }
      }
      // 无人机存活 → Boss 护盾回复
      const escorts = this.enemies.filter((o) => o.escortOf === e.id && !o.dead && !o.reached).length;
      if (escorts > 0 && e.shield < e.shieldMax) {
        e.shield = Math.min(e.shieldMax, e.shield + c.shieldRegen * dt * waveHpScale(this.wave, this.opts.difficulty) * 0.5);
      }
      for (const o of this.enemies) {
        if (o.escortOf === e.id && !o.dead && !o.reached) {
          o.dist = Math.max(0, e.dist - 2.2 - (o.id % 2) * 1.6);
        }
      }
    } else if (e.type === 'bossLeviathan') {
      const c = BOSS.leviathan;
      const ratio = e.hp / e.hpMax;
      const phase = ratio > c.phase2 ? 1 : ratio > c.phase3 ? 2 : 3;
      if (phase > e.bossPhase) {
        e.bossPhase = phase;
        e.invulnUntil = now + 1.5;
        e.speed *= 1.12;
        e.bossState = 'idle';
        e.bossSub = 0;
        this.ev.emit('bossPhase', { enemy: e, phase, text: phase === 2 ? '第二阶段：召唤援军' : '第三阶段：狂暴冲锋' });
        for (let i = 0; i < 4 + phase * 2; i++) {
          const t: EnemyId = i % 3 === 0 ? 'crab' : i % 3 === 1 ? 'grunt' : 'shield';
          this.spawnEnemy(t, e.lane, phase === 3, { dist: Math.max(0, e.dist - 3 - i * 1.4), path: e.path });
        }
        e.bossTimer = 0;
        e.bossTimer2 = 0;
        e.bossTimer3 = 0;
        return;
      }
      // 冲锋预警中
      if (e.bossState === 'chargeWarn') {
        e.bossSub -= dt;
        if (e.bossSub <= 0) {
          e.bossState = 'charging';
          e.bossSub = c.chargeDist;
          this.ev.emit('chargeStart', { enemy: e });
        }
        return;
      }
      if (e.bossState === 'charging') return;
      // 冲锋（第二阶段起）
      e.bossTimer3 += dt;
      if (e.bossPhase >= 2 && e.bossTimer3 >= c.chargeEvery) {
        e.bossTimer3 = 0;
        e.bossState = 'chargeWarn';
        e.bossSub = c.chargeWarn;
        this.ev.emit('bossTelegraph', { enemy: e, kind: 'charge', dur: c.chargeWarn, text: '蓄力冲锋！用冰冻脉冲打断！' });
        return;
      }
      // 干扰炮塔
      e.bossTimer2 += dt;
      if (e.bossTimer2 >= c.jamEvery) {
        e.bossTimer2 = 0;
        const inRange = this.towers.filter((t) => Math.hypot(t.x - e.x, t.z - e.z) <= c.jamRange);
        if (inRange.length) {
          const picked = this.rng.shuffle(inRange).slice(0, c.jamCount);
          for (const t of picked) t.jamWarn = c.jamWarn;
          this.ev.emit('bossTelegraph', { enemy: e, kind: 'jam', dur: c.jamWarn, targets: picked, text: `干扰 ${picked.length} 座炮塔！` });
          this.pending.push({
            t: now + c.jamWarn,
            fn: () => {
              const alive = picked.filter((t) => this.towers.includes(t));
              for (const t of alive) { t.jam = c.jamDur; t.jamWarn = 0; }
              this.ev.emit('jamStart', { towers: alive, dur: c.jamDur });
            }
          });
        } else {
          this.ev.emit('toast', { text: '巨兽的干扰落空：范围内没有炮塔', kind: 'good' });
        }
      }
      // 召唤援军
      if (e.bossTimer >= c.summonEvery) {
        e.bossTimer = 0;
        this.ev.emit('bossTelegraph', { enemy: e, kind: 'summon', dur: 0, text: '召唤援军！' });
        for (let i = 0; i < 3 + e.bossPhase; i++) {
          const t: EnemyId = i % 2 === 0 ? 'grunt' : 'crab';
          this.spawnEnemy(t, e.lane, false, { dist: Math.max(0, e.dist - 2.5 - i * 1.2), path: e.path });
        }
      }
    }
    void now;
  }

  /* ---------------------------- 控制 ---------------------------- */

  applySlow(e: EnemyInst, amt: number, dur: number) {
    const a = Math.min(CAPS.slow, amt);
    if (a <= 0) return;
    const now = this.time;
    if (now >= e.slowUntil || a >= e.slowAmt) {
      e.slowAmt = a;
      e.slowUntil = Math.max(e.slowUntil, now + dur);
    }
  }

  /** 施加控制（冻结/眩晕）。Boss 与精英有收益递减。返回实际时长。 */
  applyControl(e: EnemyInst, dur: number, kind: 'freeze' | 'stun'): number {
    const now = this.time;
    if (now < e.invulnUntil || now < e.controlImmuneUntil) return 0;
    let d = Math.min(dur, CAPS.control);
    if (e.elite) {
      if (now < e.controlWindowUntil) e.controlCount++;
      else e.controlCount = 1;
      e.controlWindowUntil = now + CAPS.controlWindow;
      d *= Math.pow(CAPS.controlDecay, e.controlCount - 1);
      if (e.controlCount > CAPS.controlImmuneAfter) {
        e.controlImmuneUntil = now + CAPS.controlImmuneDur;
        e.controlCount = 0;
        this.ev.emit('statusText', { enemy: e, text: '控制免疫' });
        return 0;
      }
    }
    if (kind === 'freeze') {
      e.frozenUntil = Math.max(e.frozenUntil, now + d);
      this.ev.emit('freeze', { enemy: e, dur: d });
    } else {
      e.stunUntil = Math.max(e.stunUntil, now + d);
    }
    if (e.bossState === 'chargeWarn') {
      e.bossState = 'idle';
      e.bossSub = 0;
      e.bossTimer = 0;
      this.ev.emit('chargeCancel', { enemy: e });
      this.ev.emit('toast', { text: '冲锋被打断！', kind: 'good' });
    }
    return d;
  }

  /* ---------------------------- 伤害 ---------------------------- */

  damageEnemy(e: EnemyInst, raw: number, o: {
    pierce?: number; shieldMult?: number; source: string; tower?: TowerInst; crit?: boolean; silent?: boolean; armorBonus?: number;
  }): number {
    if (e.dead || e.reached) return 0;
    const now = this.time;
    if (now < e.invulnUntil) return 0;
    let mult = 1;
    if (now < e.markUntil) {
      mult += e.markAmt;
      if ((e.elite || e.boss) && e.markBoss) mult += e.markBoss;
    }
    if (now < e.vulnUntil) mult += e.vulnAmt;
    if (o.armorBonus && e.armor > 0) mult *= o.armorBonus;
    mult *= e.dmgMult;
    if (this.bastionActive) mult *= 1 + this.mods.bastion * 0.3;
    let d = raw * mult;
    if (d <= 0) return 0;

    if (e.shield > 0) {
      const sd = d * (o.shieldMult ?? 1);
      e.lastShieldHit = now;
      const absorbed = Math.min(e.shield, sd);
      e.shield -= absorbed;
      if (!o.silent) this.ev.emit('hit', { enemy: e, dmg: absorbed, kind: 'shield', crit: false, x: e.x, y: e.y, z: e.z });
      if (e.shield <= 0.01) {
        e.shield = 0;
        this.onShieldBreak(e, o);
        const excess = (sd - absorbed) / (o.shieldMult ?? 1);
        if (excess > 1) {
          const rest = Math.max(excess * 0.2, excess - e.armor * (1 - (o.pierce ?? 0)));
          e.hp -= rest;
          if (o.tower) o.tower.damageDone += rest;
          if (e.hp <= 0) this.kill(e, o.tower ?? null);
        }
      }
      return absorbed;
    }

    const armorEff = e.armor * (1 - (o.pierce ?? 0)) * (now < e.markUntil ? 1 - e.markArmor : 1);
    d = Math.max(d * 0.2, d - armorEff);
    e.hp -= d;
    if (o.tower) o.tower.damageDone += d;
    if (!o.silent) {
      e.hitFlash = 1;
      this.ev.emit('hit', { enemy: e, dmg: d, kind: o.source, crit: !!o.crit, x: e.x, y: e.y, z: e.z });
    }
    if (e.hp <= 0) this.kill(e, o.tower ?? null);
    return d;
  }

  private onShieldBreak(e: EnemyInst, o: { source: string; tower?: TowerInst }) {
    this.ev.emit('shieldBreak', { enemy: e });
    const st = o.tower && o.tower.type === 'tesla' ? this.statsOf(o.tower) : null;
    if (st && st.vulnDur) {
      e.vulnAmt = Math.max(e.vulnAmt, Math.min(CAPS.vuln, st.vulnAmt || 0));
      e.vulnUntil = Math.max(e.vulnUntil, this.time + st.vulnDur);
      this.ev.emit('vuln', { enemy: e });
    }
    if (this.mods.shieldBreaker) {
      this.damageEnemy(e, 80, { source: 'shatter', pierce: 1 });
      if (!e.dead) this.applyControl(e, 0.6, 'stun');
    }
  }

  areaDamage(x: number, z: number, r: number, dmg: number, o: { pierce?: number; source: string; tower?: TowerInst; falloff?: boolean }) {
    for (const e of this.enemies.slice()) {
      if (e.dead || e.reached) continue;
      const d = Math.hypot(e.x - x, e.z - z);
      if (d > r + e.radius) continue;
      const f = o.falloff ? 1 - 0.4 * clamp(d / r, 0, 1) : 1;
      this.damageEnemy(e, dmg * f, { pierce: o.pierce, source: o.source, tower: o.tower });
    }
  }

  private kill(e: EnemyInst, by: TowerInst | null) {
    if (e.dead) return;
    e.dead = true;
    this.enemyMap.delete(e.id);
    let bounty = e.bounty * this.mods.bounty;
    if (e.elite) bounty *= this.mods.eliteBounty;
    bounty = Math.round(bounty);
    this.supply += bounty;
    this.score += bounty * 10;
    this.stats.kills++;
    if (by) by.kills++;
    const frozen = this.time < e.frozenUntil;
    const marked = this.time < e.markUntil;
    this.ev.emit('kill', { enemy: e, by, bounty });
    this.ev.emit('supply', { amount: bounty, reason: 'kill', x: e.x, y: e.y + 1, z: e.z });
    if (e.boss) {
      this.stats.bossKills++;
      if (this.boss === e) this.boss = null;
      this.ev.emit('bossDead', { enemy: e });
      // Boss 死亡时清掉它的护卫
      for (const o of this.enemies) if (o.escortOf === e.id && !o.dead) { o.escortOf = null; }
    }
    // 分裂
    if (e.def.split) {
      for (let i = 0; i < e.def.split.count; i++) {
        const m = this.spawnEnemy(e.def.split.type, e.lane, false, { dist: Math.max(0, e.dist - 0.4 - i * 0.5), path: e.path });
        void m;
      }
    }
    // 极寒蔓延
    if (frozen && this.mods.frostSpread) {
      for (const o of this.enemies) {
        if (o.dead || o.reached || o === e) continue;
        if (Math.hypot(o.x - e.x, o.z - e.z) <= 4) this.applyControl(o, 1, 'freeze');
      }
    }
    // 弱点共享
    if (marked && this.mods.markShare) {
      for (const o of this.enemies) {
        if (o.dead || o.reached || o === e) continue;
        if (Math.hypot(o.x - e.x, o.z - e.z) <= 6) {
          o.markAmt = Math.max(o.markAmt, e.markAmt);
          o.markUntil = Math.max(o.markUntil, this.time + 4);
        }
      }
    }
    // 次级放电
    if (by && by.type === 'tesla') {
      const lvl = this.mods.teslaDischarge;
      const sig = by.level === 5 && by.branch === 'B';
      if (lvl > 0 || sig) {
        const dmg = lvl >= 2 ? 120 : lvl === 1 ? 70 : 60;
        this.ev.emit('explosion', { x: e.x, y: e.y, z: e.z, r: 3.5, kind: 'discharge' });
        this.areaDamage(e.x, e.z, 3.5, dmg * waveHpScale(this.wave, this.opts.difficulty) * 0.6, { source: 'discharge', tower: by, pierce: 0.5 });
      }
    }
  }

  /* ================================================================ */
  /* 支援塔光环                                                        */
  /* ================================================================ */

  private updateAuras() {
    let shatter = 1;
    for (const t of this.towers) {
      t.rateMult = 1; t.rangeMult = 1; t.dmgMult = 1;
      if (t.type === 'frost') shatter = Math.max(shatter, this.statsOf(t).shatter || 1);
    }
    this.shatterMult = shatter * this.mods.shatterDmg;
    const now = this.time;
    for (const r of this.towers) {
      if (r.type !== 'radar') continue;
      const st = this.statsOf(r);
      const range = st.range * (r.elevated ? 1.12 : 1) + this.mods.radarRange;
      const rate = Math.min(CAPS.auraRate, (st.auraRate || 0) * this.mods.radarBoost);
      const rg = Math.min(CAPS.auraRange, (st.auraRange || 0) * this.mods.radarBoost);
      const dm = Math.min(CAPS.auraDmg, (st.auraDmg || 0) * this.mods.radarBoost);
      for (const t of this.towers) {
        if (t === r || t.type === 'radar') continue;
        if (Math.hypot(t.x - r.x, t.z - r.z) > range) continue;
        t.rateMult = Math.max(t.rateMult, 1 + rate);
        t.rangeMult = Math.max(t.rangeMult, 1 + rg);
        t.dmgMult = Math.max(t.dmgMult, 1 + dm);
      }
      const mark = Math.min(CAPS.mark, st.markAmt || 0);
      for (const e of this.enemies) {
        if (e.dead || e.reached) continue;
        if (Math.hypot(e.x - r.x, e.z - r.z) > range + e.radius) continue;
        e.markAmt = Math.max(e.markAmt, mark);
        e.markUntil = Math.max(e.markUntil, now + 0.3);
        e.markArmor = Math.max(e.markArmor, st.markArmor || 0);
        e.markBoss = Math.max(e.markBoss, st.markBoss || 0);
      }
    }
    if (this.mods.overdrive > 0 && this.phase === 'combat' && this.waveTime < 12) {
      for (const t of this.towers) t.rateMult *= 1 + this.mods.overdrive;
    }
    if (this.mods.bastion && this.phase === 'combat' && !this.bastionActive && this.baseHp / this.baseHpMax < 0.3) {
      this.bastionActive = true;
      this.ev.emit('toast', { text: '堡垒协议启动：炮塔伤害 +30%', kind: 'warn' });
    }
  }

  /* ================================================================ */
  /* 防御塔                                                            */
  /* ================================================================ */

  private updateTowers(dt: number) {
    const now = this.time;
    for (const t of this.towers) {
      t.recoil = Math.max(0, t.recoil - dt * 6);
      t.buildAnim = Math.min(1, t.buildAnim + dt * 2.2);
      if (t.jamWarn > 0) t.jamWarn = Math.max(0, t.jamWarn - dt);
      if (t.jam > 0) { t.jam = Math.max(0, t.jam - dt); continue; }
      if (t.type === 'radar') continue;
      const st = this.statsOf(t);
      const prevCd = t.cd;
      t.cd -= dt * t.rateMult * (t.type === 'rail' ? 1 / this.mods.railHaste : 1);
      if (t.type === 'rail' && prevCd > 0.4 && t.cd <= 0.4) this.ev.emit('railCharge', { tower: t });
      if (t.sigCd > 0) t.sigCd -= dt * t.rateMult;
      if (t.cd > 0) continue;
      if (this.phase !== 'combat' && this.phase !== 'prep') continue;
      const fired = this.fire(t, st);
      t.cd = fired ? st.interval : 0.08;
    }
    void now;
  }

  private acquire(t: TowerInst, st: TowerStats, n: number): EnemyInst[] {
    const r = this.rangeOf(t, st);
    const r2 = r * r;
    const list: EnemyInst[] = [];
    for (const e of this.enemies) {
      if (e.dead || e.reached) continue;
      if (!this.canTarget(t.type, e)) continue;
      const dx = e.x - t.x, dz = e.z - t.z;
      if (dx * dx + dz * dz > r2) continue;
      list.push(e);
    }
    if (!list.length) return list;
    const rem = (e: EnemyInst) => e.path.length - e.dist;
    const p = t.priority;
    list.sort((a, b) => {
      if (p === 'strong') return b.hp - a.hp || rem(a) - rem(b);
      if (p === 'fast') return b.speed - a.speed || rem(a) - rem(b);
      if (p === 'air') return (b.flying ? 1 : 0) - (a.flying ? 1 : 0) || rem(a) - rem(b);
      return rem(a) - rem(b);
    });
    return list.slice(0, n);
  }

  private fire(t: TowerInst, st: TowerStats): boolean {
    const def = TOWERS[t.type];
    const baseDmg = st.dmg * t.dmgMult * this.mods.towerDmg;
    if (t.type === 'rapid') {
      const n = (st.multi || 1) + this.mods.rapidExtraTargets;
      const targets = this.acquire(t, st, n);
      if (!targets.length) return false;
      for (const e of targets) {
        t.shotCount++;
        const eighth = t.level === 5 && t.branch === 'A' && t.shotCount % 8 === 0;
        this.spawnProj('bullet', t, e, baseDmg * (eighth ? 3 : 1), st, 46);
      }
      // 弹幕齐射
      if (t.level === 5 && t.branch === 'B' && t.sigCd <= 0) {
        const pool = this.acquire(t, st, 12);
        if (pool.length) {
          t.sigCd = 5;
          for (let i = 0; i < 12; i++) {
            const e = pool[i % pool.length];
            this.spawnProj('volley', t, e, baseDmg * 0.7, st, 40);
          }
        }
      }
      t.recoil = 1;
      this.aimAt(t, targets[0]);
      this.ev.emit('shot', { tower: t, kind: 'rapid', targets, x: t.x, y: t.y + 1.6, z: t.z });
      return true;
    }
    if (t.type === 'mortar') {
      const targets = this.acquire(t, st, 1);
      if (!targets.length) return false;
      const e = targets[0];
      // 预判落点
      const flight = clamp(Math.hypot(e.x - t.x, e.z - t.z) / 16, 0.55, 1.1);
      const lead = e.speed * flight * 0.85;
      const tmp = { x: 0, z: 0, dirX: 0, dirZ: 0 };
      e.path.at(Math.min(e.path.length, e.dist + lead), tmp);
      this.spawnProj('mortar', t, e, baseDmg, st, 0, tmp.x, tmp.z, flight);
      t.recoil = 1;
      this.aimAt(t, e);
      this.ev.emit('shot', { tower: t, kind: 'mortar', targets, x: t.x, y: t.y + 1.8, z: t.z });
      return true;
    }
    if (t.type === 'frost') {
      if (st.pulse) {
        const r = st.pulse;
        let hit = false;
        const r2 = r * r;
        t.shotCount++;
        const freezeNow = !!st.freezeEvery && t.shotCount % st.freezeEvery === 0;
        for (const e of this.enemies) {
          if (e.dead || e.reached || !this.canTarget('frost', e)) continue;
          const dx = e.x - t.x, dz = e.z - t.z;
          if (dx * dx + dz * dz > r2) continue;
          hit = true;
          this.damageEnemy(e, baseDmg, { source: 'frost', tower: t, pierce: 0.5 });
          if (!e.dead) {
            this.applySlow(e, (st.slow || 0) + this.mods.frostSlow, st.slowDur || 2);
            if (freezeNow) this.applyControl(e, st.freezeDur || 0.8, 'freeze');
          }
        }
        if (!hit) return false;
        t.recoil = 1;
        this.ev.emit('shot', { tower: t, kind: 'frost', targets: [], x: t.x, y: t.y + 1.4, z: t.z });
        this.ev.emit('pulse', { x: t.x, y: t.y + 0.6, z: t.z, r, kind: 'frost' });
        return true;
      }
      const targets = this.acquire(t, st, 1);
      if (!targets.length) return false;
      t.shotCount++;
      const freezeNow = !!st.freezeEvery && t.shotCount % st.freezeEvery === 0;
      this.spawnProj('frost', t, targets[0], baseDmg, st, 30, undefined, undefined, undefined, freezeNow);
      t.recoil = 1;
      this.aimAt(t, targets[0]);
      this.ev.emit('shot', { tower: t, kind: 'frost', targets, x: t.x, y: t.y + 1.4, z: t.z });
      return true;
    }
    if (t.type === 'tesla') {
      const targets = this.acquire(t, st, 1);
      if (!targets.length) return false;
      const chain: EnemyInst[] = [targets[0]];
      const visited = new Set<number>([targets[0].id]);
      const sig = t.level === 5 && t.branch === 'A';
      let cur = targets[0];
      const cr = st.chainRange || 4;
      for (let i = 1; i < (st.chain || 1); i++) {
        let best: EnemyInst | null = null;
        let bd = cr * cr;
        for (const e of this.enemies) {
          if (e.dead || e.reached || !this.canTarget('tesla', e)) continue;
          if (visited.has(e.id) && !sig) continue;
          const dx = e.x - cur.x, dz = e.z - cur.z;
          const d2 = dx * dx + dz * dz;
          if (d2 <= bd) { bd = d2; best = e; }
        }
        if (!best) {
          if (sig) { visited.clear(); continue; }
          break;
        }
        chain.push(best);
        visited.add(best.id);
        cur = best;
      }
      const pts = [{ x: t.x, y: t.y + 2.2, z: t.z }];
      chain.forEach((e, i) => {
        let dmg = baseDmg * Math.pow(0.86, i);
        if (i === 0 && st.overload) dmg *= st.overload;
        const crit = this.rollCrit();
        if (crit) dmg *= 2;
        this.damageEnemy(e, dmg, { source: 'tesla', tower: t, shieldMult: st.shieldMult, pierce: 0.6, crit });
        pts.push({ x: e.x, y: e.y + 0.5, z: e.z });
      });
      this.aimAt(t, targets[0]);
      this.ev.emit('shot', { tower: t, kind: 'tesla', targets: chain, x: t.x, y: t.y + 2.2, z: t.z });
      this.ev.emit('arcChain', { points: pts, color: def.color });
      return true;
    }
    if (t.type === 'rail') {
      const targets = this.acquire(t, st, 1);
      if (!targets.length) return false;
      const primary = targets[0];
      const range = this.rangeOf(t, st);
      let dx = primary.x - t.x, dz = primary.z - t.z;
      const len = Math.hypot(dx, dz) || 1;
      dx /= len; dz /= len;
      const hits: { e: EnemyInst; d: number }[] = [];
      if (st.line) {
        for (const e of this.enemies) {
          if (e.dead || e.reached || !this.canTarget('rail', e)) continue;
          const ex = e.x - t.x, ez = e.z - t.z;
          const along = ex * dx + ez * dz;
          if (along < 0 || along > range + 4) continue;
          const perp = Math.abs(ex * dz - ez * dx);
          if (perp <= e.radius + 0.7) hits.push({ e, d: along });
        }
        hits.sort((a, b) => a.d - b.d);
      } else {
        hits.push({ e: primary, d: len });
      }
      hits.forEach((h, i) => {
        let dmg = baseDmg * Math.pow(0.85, i);
        if (i === 0 && t.level === 5 && t.branch === 'B') dmg *= 1.5;
        if (h.e.elite) {
          if (!t.firstHitDone && this.mods.railEliteFirst > 0) { dmg *= this.mods.railEliteFirst; t.firstHitDone = true; }
          dmg *= st.bossMult || 1;
        }
        if (st.rampMax) {
          if (t.rampTarget === h.e.id) t.rampStacks = Math.min(st.rampMax, t.rampStacks + 1);
          else { t.rampTarget = h.e.id; t.rampStacks = 0; }
          dmg *= 1 + 0.2 * t.rampStacks;
        }
        const crit = this.rollCrit();
        if (crit) dmg *= 2;
        const wasFrozen = this.time < h.e.frozenUntil;
        const dealt = this.damageEnemy(h.e, dmg, { source: 'rail', tower: t, pierce: st.pierce, crit });
        if (wasFrozen && !h.e.dead) this.tryShatter(h.e, dealt, t);
      });
      t.recoil = 1;
      this.aimAt(t, primary);
      const end = st.line ? range + 4 : len;
      this.ev.emit('shot', { tower: t, kind: 'rail', targets: hits.map((h) => h.e), x: t.x, y: t.y + 2.0, z: t.z });
      this.ev.emit('beam', {
        x1: t.x, y1: t.y + 2.0, z1: t.z,
        x2: t.x + dx * end, y2: primary.y + 0.4, z2: t.z + dz * end,
        kind: 'rail', color: def.color, width: st.line ? 0.34 : 0.26
      });
      return true;
    }
    return false;
  }

  private rollCrit(): boolean {
    return this.mods.crit > 0 && this.rng.chance(this.mods.crit);
  }

  /** 冻结目标被榴弹/磁轨重击 → 碎裂。 */
  tryShatter(e: EnemyInst, hitDmg: number, by: TowerInst | null) {
    const now = this.time;
    if (now < e.shatterCdUntil) return;
    e.shatterCdUntil = now + 0.5;
    const dmg = Math.max(30, hitDmg * 0.5) * this.shatterMult;
    this.stats.shatters++;
    this.ev.emit('shatter', { enemy: e, dmg, x: e.x, y: e.y, z: e.z });
    this.ev.emit('explosion', { x: e.x, y: e.y, z: e.z, r: 2.2, kind: 'shatter' });
    this.damageEnemy(e, dmg, { source: 'shatter', pierce: 1, tower: by ?? undefined });
    if (this.mods.shatterSplash > 0) {
      for (const o of this.enemies.slice()) {
        if (o === e || o.dead || o.reached) continue;
        if (Math.hypot(o.x - e.x, o.z - e.z) <= 4) this.damageEnemy(o, dmg * 0.5, { source: 'shatter', pierce: 1 });
      }
    }
  }

  private aimAt(t: TowerInst, e: EnemyInst) {
    t.aim = Math.atan2(e.x - t.x, e.z - t.z);
    t.targetId = e.id;
  }

  private spawnProj(kind: Proj['kind'], t: TowerInst, e: EnemyInst, dmg: number, st: TowerStats, speed: number, tx?: number, tz?: number, dur?: number, freeze = false) {
    const sy = t.y + (kind === 'mortar' ? 1.9 : 1.6);
    const p: Proj = {
      id: this.nextId++, kind,
      x: t.x, y: sy, z: t.z, sx: t.x, sy, sz: t.z,
      tx: tx ?? e.x, ty: e.y + 0.4, tz: tz ?? e.z,
      t: 0, dur: dur ?? Math.max(0.06, Math.hypot(e.x - t.x, e.z - t.z) / speed),
      dmg, towerId: t.id, towerType: t.type, targetId: e.id, stats: st,
      color: TOWERS[t.type].color, dead: false
    };
    if (freeze) p.freeze = true;
    this.projs.push(p);
    this.ev.emit('projSpawn', { proj: p });
  }

  /* ---------------------------- 投射物 ---------------------------- */

  private updateProjs(dt: number) {
    for (const p of this.projs) {
      if (p.dead) continue;
      p.t += dt;
      const tower = this.towers.find((t) => t.id === p.towerId) || null;
      if (p.kind === 'mortar') {
        const k = clamp(p.t / p.dur, 0, 1);
        p.x = p.sx + (p.tx - p.sx) * k;
        p.z = p.sz + (p.tz - p.sz) * k;
        const base = p.sy + (p.ty - p.sy) * k;
        p.y = base + Math.sin(k * Math.PI) * (4.5 + p.dur * 3.5);
        if (k >= 1) {
          p.dead = true;
          const st = p.stats;
          const r = (st.splash || 3) * this.mods.mortarSplash;
          this.ev.emit('projHit', { proj: p, x: p.tx, y: p.ty, z: p.tz });
          this.ev.emit('explosion', { x: p.tx, y: p.ty, z: p.tz, r, kind: 'mortar' });
          for (const e of this.enemies.slice()) {
            if (e.dead || e.reached || e.flying) continue;
            const d = Math.hypot(e.x - p.tx, e.z - p.tz);
            if (d > r + e.radius) continue;
            const wasFrozen = this.time < e.frozenUntil;
            const dealt = this.damageEnemy(e, p.dmg * (1 - 0.4 * clamp(d / r, 0, 1)), { source: 'mortar', tower: tower ?? undefined, pierce: st.pierce, crit: false });
            if (wasFrozen) this.tryShatter(e, dealt, tower);
            if (e.dead) continue;
            if (st.stunDur) this.applyControl(e, st.stunDur, 'stun');
            if (st.stunBonus) { e.vulnAmt = Math.max(e.vulnAmt, Math.min(CAPS.vuln, st.stunBonus)); e.vulnUntil = Math.max(e.vulnUntil, this.time + 2); }
            if (this.mods.mortarSlow) this.applySlow(e, this.mods.mortarSlow, 2);
          }
          if (st.burnDps) {
            this.zones.push({
              id: this.nextId++, kind: 'burn', x: p.tx, z: p.tz, r: r * 0.85, until: this.time + (st.burnDur || 4),
              dps: st.burnDps * (tower ? tower.dmgMult : 1) * this.mods.towerDmg, pierce: st.burnPierce ?? st.pierce ?? 0.3, slow: 0, tick: 0
            });
          }
        }
        continue;
      }
      // 追踪弹
      const e = this.enemyById(p.targetId);
      if (e) { p.tx = e.x; p.ty = e.y + 0.4; p.tz = e.z; }
      const k = clamp(p.t / p.dur, 0, 1);
      p.x = p.sx + (p.tx - p.sx) * k;
      p.y = p.sy + (p.ty - p.sy) * k;
      p.z = p.sz + (p.tz - p.sz) * k;
      if (k >= 1) {
        p.dead = true;
        this.ev.emit('projHit', { proj: p, x: p.tx, y: p.ty, z: p.tz });
        if (!e) continue;
        const st = p.stats;
        const crit = this.rollCrit();
        const dmg = crit ? p.dmg * 2 : p.dmg;
        this.damageEnemy(e, dmg, { source: p.towerType, tower: tower ?? undefined, pierce: st.pierce, crit, armorBonus: st.armorBonus });
        if (e.dead) continue;
        if (p.towerType === 'frost') {
          this.applySlow(e, (st.slow || 0) + this.mods.frostSlow, st.slowDur || 2);
          if (p.freeze) this.applyControl(e, st.freezeDur || 1.4, 'freeze');
        }
      }
    }
  }

  /* ---------------------------- 区域效果 ---------------------------- */

  private updateZones(dt: number) {
    const now = this.time;
    for (const z of this.zones) {
      if (now >= z.until) continue;
      if (z.kind === 'burn') {
        z.tick += dt;
        if (z.tick >= 0.25) {
          z.tick = 0;
          for (const e of this.enemies.slice()) {
            if (e.dead || e.reached || e.flying) continue;
            if (Math.hypot(e.x - z.x, e.z - z.z) <= z.r + e.radius) {
              this.damageEnemy(e, z.dps * 0.25, { source: 'burn', pierce: z.pierce, silent: true });
            }
          }
        }
      } else if (z.kind === 'frostField') {
        for (const e of this.enemies) {
          if (e.dead || e.reached) continue;
          if (Math.hypot(e.x - z.x, e.z - z.z) <= z.r + e.radius) this.applySlow(e, z.slow, 0.4);
        }
      }
    }
    if (this.zones.some((z) => now >= z.until)) this.zones = this.zones.filter((z) => now < z.until);
  }

  private updateSkills(dt: number) {
    for (const s of this.skills) {
      if (s.cd > 0) {
        s.cd -= dt;
        if (s.cd <= 0) { s.cd = 0; this.ev.emit('skillReady', { id: s.id }); }
      }
    }
  }

  private cleanup() {
    if (this.enemies.some((e) => e.dead || e.reached)) this.enemies = this.enemies.filter((e) => !e.dead && !e.reached);
    if (this.projs.some((p) => p.dead)) this.projs = this.projs.filter((p) => !p.dead);
  }

  /* ================================================================ */
  /* 存档快照                                                          */
  /* ================================================================ */

  snapshot(): Snapshot {
    return {
      v: SNAPSHOT_VERSION,
      difficulty: this.opts.difficulty,
      mode: this.opts.mode,
      wave: this.wave,
      supply: Math.round(this.supply),
      baseHp: Math.round(this.baseHp),
      score: this.score,
      elapsed: Math.round(this.time),
      perks: { ...this.perks },
      towers: this.towers.map((t) => ({ slot: t.slot, type: t.type, level: t.level, branch: t.branch, invested: t.invested, priority: t.priority })),
      skills: this.skills.map((s) => ({ id: s.id, cd: Math.round(s.cd) })),
      stats: { ...this.stats }
    };
  }

  /** 从快照恢复（波次结束时保存的战役快照）。 */
  restore(s: Snapshot): boolean {
    try {
      if (!s || typeof s !== 'object') return false;
      if (s.v !== SNAPSHOT_VERSION) return false;
      this.wave = clamp(Math.floor(Number(s.wave) || 0), 0, 999);
      this.supply = Math.max(0, Math.round(Number(s.supply) || 0));
      this.baseHp = clamp(Math.round(Number(s.baseHp) || 1), 1, this.baseHpMax);
      this.score = Math.max(0, Math.round(Number(s.score) || 0));
      this.time = Math.max(0, Number(s.elapsed) || 0);
      this.perks = {};
      for (const [k, v] of Object.entries(s.perks || {})) {
        const def = PERKS.find((p) => p.id === k);
        if (!def) continue;
        const n = clamp(Math.floor(Number(v) || 0), 0, def.max);
        for (let i = 0; i < n; i++) applyPerk(this.mods, k);
        if (n > 0) this.perks[k] = n;
      }
      this.towers = [];
      for (const ts of s.towers || []) {
        if (!TOWERS[ts.type as TowerId]) continue;
        const sd = SLOTS.find((x) => x.id === ts.slot);
        if (!sd || this.towerAtSlot(sd.id)) continue;
        const lvl = clamp(Math.floor(Number(ts.level) || 1), 1, 5);
        const br = lvl >= 4 ? (ts.branch === 'B' ? 'B' : 'A') : null;
        this.towers.push({
          id: this.nextId++, slot: sd.id, type: ts.type as TowerId, level: lvl, branch: br,
          x: sd.x, y: padHeight(sd), z: sd.z, elevated: !!sd.elevated, invested: Math.max(0, Number(ts.invested) || 0),
          priority: (['first', 'strong', 'fast', 'air'].includes(ts.priority) ? ts.priority : 'first') as TargetPriority,
          cd: 0.3, aim: Math.PI, targetId: null, rateMult: 1, rangeMult: 1, dmgMult: 1,
          shotCount: 0, sigCd: 5, rampTarget: null, rampStacks: 0, firstHitDone: false,
          jam: 0, jamWarn: 0, recoil: 0, buildAnim: 1, kills: 0, damageDone: 0
        });
      }
      this.recomputeSkillCd();
      for (const sk of s.skills || []) {
        const st = this.skills.find((x) => x.id === sk.id);
        if (st) st.cd = clamp(Number(sk.cd) || 0, 0, st.cdMax);
      }
      if (s.stats) Object.assign(this.stats, s.stats);
      this.phase = 'prep';
      this.prepTimer = PREP_TIME;
      this.tide = tideOfWave(this.wave + 1);
      this.waterY = this.tide === 'low' ? WORLD.waterLow : WORLD.waterHigh;
      this.spawnQueue = [];
      this.pending = [];
      return true;
    } catch {
      return false;
    }
  }
}

export type { SpawnGroup };
