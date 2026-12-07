/** 游戏逻辑层类型定义（不依赖渲染）。 */
import type { Path, Vec2 } from '../core/math';
import type { EnemyDef, EnemyId } from '../config/enemies';
import type { LaneId, Tide } from '../config/map';
import type { BranchId, TowerId, TowerStats } from '../config/towers';
import type { SkillId } from '../config/skills';
import type { Difficulty, GameMode } from '../config/waves';

export type Phase = 'prep' | 'combat' | 'perk' | 'victory' | 'defeat';
export type TargetPriority = 'first' | 'strong' | 'fast' | 'air';

export interface TowerInst {
  id: number;
  slot: number;
  type: TowerId;
  level: number;          // 1..5
  branch: BranchId | null;
  x: number;
  y: number;
  z: number;
  elevated: boolean;
  invested: number;
  priority: TargetPriority;
  /** 攻击冷却 */
  cd: number;
  aim: number;            // 朝向角（弧度）
  targetId: number | null;
  // —— 支援增益（每帧刷新，只取最强的一座）——
  rateMult: number;
  rangeMult: number;
  dmgMult: number;
  // —— 计数器 ——
  shotCount: number;
  sigCd: number;
  rampTarget: number | null;
  rampStacks: number;
  firstHitDone: boolean;
  /** 被干扰剩余时间 */
  jam: number;
  /** 被干扰预警剩余时间 */
  jamWarn: number;
  /** 渲染用：后坐力 0..1 */
  recoil: number;
  /** 渲染用：建造/升级动画进度 0..1 */
  buildAnim: number;
  kills: number;
  damageDone: number;
}

export interface EnemyInst {
  id: number;
  type: EnemyId;
  def: EnemyDef;
  lane: LaneId;
  path: Path;
  dist: number;
  x: number;
  y: number;
  z: number;
  dirX: number;
  dirZ: number;
  hp: number;
  hpMax: number;
  shield: number;
  shieldMax: number;
  armor: number;
  speed: number;
  flying: boolean;
  elite: boolean;
  boss: boolean;
  radius: number;
  bounty: number;
  leak: number;
  scale: number;
  // —— 状态 ——
  slowAmt: number;
  slowUntil: number;
  stunUntil: number;
  frozenUntil: number;
  vulnAmt: number;
  vulnUntil: number;
  markAmt: number;
  markUntil: number;
  markArmor: number;
  markBoss: number;
  burnDps: number;
  burnUntil: number;
  burnPierce: number;
  controlCount: number;
  controlWindowUntil: number;
  controlImmuneUntil: number;
  lastShieldHit: number;
  shatterCdUntil: number;
  // —— Boss 状态 ——
  bossPhase: number;
  bossTimer: number;
  bossTimer2: number;
  bossTimer3: number;
  bossState: string;
  bossSub: number;
  invulnUntil: number;
  dmgMult: number;
  escortOf: number | null;
  // —— 渲染辅助 ——
  hitFlash: number;
  wobble: number;
  dead: boolean;
  reached: boolean;
  spawnTime: number;
}

export interface Proj {
  id: number;
  kind: 'bullet' | 'mortar' | 'frost' | 'volley';
  x: number;
  y: number;
  z: number;
  sx: number;
  sy: number;
  sz: number;
  tx: number;
  ty: number;
  tz: number;
  /** 飞行时间 */
  t: number;
  dur: number;
  dmg: number;
  towerId: number;
  towerType: TowerId;
  targetId: number | null;
  stats: TowerStats;
  color: number;
  /** 冰霜弹：命中时冻结 */
  freeze?: boolean;
  dead: boolean;
}

export interface Zone {
  id: number;
  kind: 'burn' | 'frostField' | 'airstrikeWarn';
  x: number;
  z: number;
  r: number;
  until: number;
  dps: number;
  pierce: number;
  slow: number;
  tick: number;
}

export interface SkillState {
  id: SkillId;
  cd: number;
  cdMax: number;
}

export interface GameEvents {
  towerBuilt: { tower: TowerInst };
  towerUpgraded: { tower: TowerInst; branch: BranchId | null };
  towerSold: { tower: TowerInst; refund: number };
  shot: { tower: TowerInst; kind: TowerId; targets: EnemyInst[]; x: number; y: number; z: number };
  projSpawn: { proj: Proj };
  projHit: { proj: Proj; x: number; y: number; z: number };
  explosion: { x: number; y: number; z: number; r: number; kind: 'mortar' | 'airstrike' | 'discharge' | 'shatter' };
  beam: { x1: number; y1: number; z1: number; x2: number; y2: number; z2: number; kind: 'rail' | 'arc'; color: number; width: number };
  arcChain: { points: { x: number; y: number; z: number }[]; color: number };
  pulse: { x: number; y: number; z: number; r: number; kind: 'frost' | 'freeze' | 'repair' | 'radar' };
  railCharge: { tower: TowerInst };
  hit: { enemy: EnemyInst; dmg: number; kind: string; crit: boolean; x: number; y: number; z: number };
  kill: { enemy: EnemyInst; by: TowerInst | null; bounty: number };
  freeze: { enemy: EnemyInst; dur: number };
  shatter: { enemy: EnemyInst; dmg: number; x: number; y: number; z: number };
  shieldBreak: { enemy: EnemyInst };
  vuln: { enemy: EnemyInst };
  statusText: { enemy: EnemyInst; text: string };
  enemySpawn: { enemy: EnemyInst };
  enemyLeak: { enemy: EnemyInst; dmg: number };
  baseDamaged: { dmg: number; hp: number; x: number; z: number };
  supply: { amount: number; reason: string; x?: number; y?: number; z?: number };
  waveStart: { wave: number; boss: EnemyId | null };
  waveEnd: { wave: number; reward: number; early: number };
  tideChange: { tide: Tide; prev: Tide; wave: number };
  skillCast: { id: SkillId; x: number; z: number; r: number };
  skillReady: { id: SkillId };
  perkOffer: { options: string[] };
  perkChosen: { id: string };
  bossSpawn: { enemy: EnemyInst };
  bossPhase: { enemy: EnemyInst; phase: number; text: string };
  bossTelegraph: { enemy: EnemyInst; kind: 'jam' | 'charge' | 'summon' | 'shell' | 'expose'; dur: number; targets?: TowerInst[]; text: string };
  bossDead: { enemy: EnemyInst };
  jamStart: { towers: TowerInst[]; dur: number };
  chargeStart: { enemy: EnemyInst };
  chargeCancel: { enemy: EnemyInst };
  victory: { score: number };
  defeat: { wave: number };
  toast: { text: string; kind: 'info' | 'warn' | 'good' };
  floatingText: { x: number; y: number; z: number; text: string; color: string; size?: number };
}

export interface WorldOptions {
  difficulty: Difficulty;
  mode: GameMode;
  research: Record<string, number>;
  loadout?: string | null;
  seed?: number;
}

export interface Snapshot {
  v: number;
  difficulty: Difficulty;
  mode: GameMode;
  wave: number;
  supply: number;
  baseHp: number;
  score: number;
  elapsed: number;
  perks: Record<string, number>;
  towers: { slot: number; type: TowerId; level: number; branch: BranchId | null; invested: number; priority: TargetPriority }[];
  skills: { id: SkillId; cd: number }[];
  stats: RunStats;
}

export interface RunStats {
  kills: number;
  shatters: number;
  earlyCalls: number;
  leaked: number;
  damageTaken: number;
  towersBuilt: number;
  bossKills: number;
  maxTowers: number;
  timeElapsed: number;
}

export type { Vec2, LaneId, Tide, TowerId, BranchId, EnemyId, SkillId, Difficulty, GameMode };
