/** 波次、难度与无尽模式配置。 */
import type { EnemyId } from './enemies';
import type { LaneId, Tide } from './map';
import { tideOfWave } from './map';

export interface SpawnGroup {
  type: EnemyId;
  count: number;
  /** 同组两只之间的间隔（秒） */
  gap: number;
  /** 组延迟（秒） */
  delay: number;
  lane: LaneId;
  elite?: boolean;
}

export interface WaveDef {
  groups: SpawnGroup[];
  reward: number;
  tip: string;
  boss?: EnemyId;
}

const g = (type: EnemyId, count: number, gap: number, delay: number, lane: LaneId, elite = false): SpawnGroup =>
  ({ type, count, gap, delay, lane, elite });

export const CAMPAIGN_WAVES = 20;

/** 20 波战役。lane: N 北滩 / S 南滩 / W 西侧登陆（受潮汐影响）/ airN,airS 空中。 */
export const WAVES: WaveDef[] = [
  /* 1 */ { reward: 80, tip: '机械兵从北滩登陆。先在路线旁建塔，再开始进攻。', groups: [g('grunt', 8, 1.7, 0, 'N')] },
  /* 2 */ { reward: 100, tip: '南滩也出现了敌人，注意分兵把守。', groups: [g('grunt', 7, 1.7, 0, 'S'), g('grunt', 4, 1.5, 7, 'N')] },
  /* 3 */ { reward: 115, tip: '退潮：西侧浅滩露出，敌人改走中央捷径！', groups: [g('grunt', 10, 1.2, 0, 'W'), g('crab', 4, 0.9, 9, 'N')] },
  /* 4 */ { reward: 130, tip: '机械蟹速度很快，减速与范围伤害很有效。', groups: [g('grunt', 6, 1.4, 0, 'N'), g('crab', 6, 0.8, 2, 'S'), g('crab', 6, 0.8, 6, 'W')] },
  /* 5 */ { reward: 220, boss: 'bossCrab', tip: 'Boss 巨型寄居蟹：缩壳时减伤 82%，弱点暴露时全力输出！', groups: [g('bossCrab', 1, 1, 0, 'W'), g('grunt', 6, 1.6, 5, 'N'), g('grunt', 6, 1.6, 9, 'S')] },
  /* 6 */ { reward: 150, tip: '飞行无人机出现！只有能对空的塔才能攻击它们。', groups: [g('crab', 8, 0.8, 0, 'N'), g('crab', 8, 0.8, 3, 'S'), g('drone', 5, 1.5, 6, 'airN')] },
  /* 7 */ { reward: 165, tip: '装甲龟车：速射炮每次只能打出很少伤害，用穿甲或磁轨。', groups: [g('turtle', 5, 2.6, 0, 'N'), g('grunt', 10, 1.2, 2, 'S'), g('drone', 4, 1.6, 10, 'airS')] },
  /* 8 */ { reward: 180, tip: '退潮：护盾单位与机械蟹从浅滩捷径涌入。', groups: [g('crab', 12, 0.7, 0, 'W'), g('shield', 4, 2.2, 3, 'N'), g('shield', 4, 2.2, 8, 'S')] },
  /* 9 */ { reward: 200, tip: '分裂水母：击毁后会分裂成小水母，留好范围伤害。', groups: [g('jelly', 6, 2.0, 0, 'S'), g('drone', 8, 1.0, 4, 'airN'), g('grunt', 8, 1.2, 6, 'W')] },
  /* 10 */ { reward: 380, boss: 'bossManta', tip: 'Boss 机械鳐鱼：空中单位，会召唤护盾无人机。优先清理无人机！', groups: [g('bossManta', 1, 1, 0, 'airN'), g('drone', 6, 1.2, 4, 'airS'), g('crab', 8, 0.8, 6, 'N'), g('crab', 8, 0.8, 10, 'S')] },
  /* 11 */ { reward: 220, tip: '维修单位会治疗友军，优先击杀；突袭艇走侧翼航道。', groups: [g('shield', 9, 1.6, 0, 'N'), g('repair', 3, 3.0, 3, 'S'), g('grunt', 8, 1.1, 4, 'S'), g('raider', 6, 1.8, 8, 'W')] },
  /* 12 */ { reward: 240, tip: '三线同时进攻：陆空混合，注意对空与侧翼。', groups: [g('turtle', 6, 2.2, 0, 'N'), g('jelly', 6, 1.8, 2, 'S'), g('drone', 8, 1.1, 6, 'airN'), g('raider', 8, 1.4, 9, 'W')] },
  /* 13 */ { reward: 260, tip: '退潮：大量敌人走浅滩捷径，中路火力要够。', groups: [g('raider', 6, 1.5, 0, 'W'), g('crab', 14, 0.55, 3, 'W'), g('repair', 4, 2.6, 5, 'N'), g('shield', 8, 1.5, 6, 'N')] },
  /* 14 */ { reward: 280, tip: '精英龟车登场：生命与赏金都大幅提高。', groups: [g('jelly', 10, 1.5, 0, 'N'), g('turtle', 4, 3.0, 2, 'S', true), g('drone', 10, 0.9, 6, 'airS'), g('grunt', 10, 1.0, 10, 'W')] },
  /* 15 */ { reward: 300, tip: '退潮：精英突袭艇沿浅滩直插基地。', groups: [g('raider', 5, 2.0, 0, 'W', true), g('shield', 8, 1.4, 4, 'N'), g('crab', 10, 0.6, 6, 'S'), g('drone', 6, 1.2, 12, 'airN')] },
  /* 16 */ { reward: 320, tip: '精英水母与精英龟车：准备好范围伤害和重火力。', groups: [g('turtle', 6, 2.4, 0, 'N', true), g('jelly', 6, 2.0, 3, 'S', true), g('crab', 12, 0.5, 6, 'W'), g('drone', 12, 0.8, 9, 'airS')] },
  /* 17 */ { reward: 340, tip: '退潮：中路压力极大，同时有维修单位护航。', groups: [g('crab', 20, 0.45, 0, 'W'), g('raider', 6, 1.4, 5, 'W'), g('repair', 6, 2.2, 4, 'N'), g('shield', 10, 1.2, 6, 'N')] },
  /* 18 */ { reward: 360, tip: '涨潮：全线压上，空中编队规模最大的一波。', groups: [g('jelly', 12, 1.3, 0, 'N'), g('turtle', 12, 1.6, 2, 'S'), g('drone', 14, 0.7, 5, 'airN'), g('raider', 10, 1.2, 9, 'W')] },
  /* 19 */ { reward: 400, tip: '退潮：精英突袭艇 + 精英护盾，最后的准备机会。', groups: [g('raider', 8, 1.3, 0, 'W', true), g('shield', 10, 1.2, 3, 'W', true), g('turtle', 10, 1.5, 4, 'N', true), g('jelly', 10, 1.4, 6, 'S', true)] },
  /* 20 */ {
    reward: 800, boss: 'bossLeviathan',
    tip: '最终 Boss 深海战争巨兽：会干扰炮塔并蓄力冲锋，冰冻脉冲可以打断冲锋！',
    groups: [g('bossLeviathan', 1, 1, 0, 'W'), g('grunt', 10, 1.2, 8, 'N'), g('crab', 10, 0.8, 14, 'S'), g('drone', 8, 1.2, 20, 'airN')]
  }
];

export type Difficulty = 'normal' | 'hard';

export interface DifficultyDef {
  id: Difficulty;
  name: string;
  desc: string;
  hpMult: number;
  bountyMult: number;
  baseHp: number;
  startSupply: number;
  /** 提前开波额外补给倍率 */
  earlyMult: number;
  scoreMult: number;
}

export const DIFFICULTY: Record<Difficulty, DifficultyDef> = {
  normal: {
    id: 'normal', name: '普通', desc: '推荐首次游玩。不需要永久强化也能通关。',
    hpMult: 1.0, bountyMult: 1.0, baseHp: 100, startSupply: 400, earlyMult: 1.0, scoreMult: 1.0
  },
  hard: {
    id: 'hard', name: '困难', desc: '敌人生命 +30%，基地耐久更少，赏金略降。',
    hpMult: 1.3, bountyMult: 0.9, baseHp: 80, startSupply: 380, earlyMult: 1.0, scoreMult: 1.6
  }
};

/** 敌人生命随波次的成长倍率。 */
export function waveHpScale(wave: number, diff: Difficulty): number {
  const w = wave - 1;
  let s = 1 + 0.085 * w + 0.0085 * w * w;
  if (wave > CAMPAIGN_WAVES) s *= Math.pow(1.13, wave - CAMPAIGN_WAVES);
  return s * DIFFICULTY[diff].hpMult;
}

/** Boss 生命成长更平缓（否则后期无法处理）。 */
export function bossHpScale(wave: number, diff: Difficulty): number {
  let s = 1 + 0.05 * (wave - 1);
  if (wave > CAMPAIGN_WAVES) s *= Math.pow(1.13, wave - CAMPAIGN_WAVES);
  return s * DIFFICULTY[diff].hpMult;
}

/** 波次奖励全局倍率。 */
export const WAVE_REWARD_MULT = 1.3;

/** 提前开波：每提前 1 秒获得的额外补给。 */
export const EARLY_BOUNTY_PER_SEC = 3;
export const EARLY_BOUNTY_MAX = 90;
/** 波间准备时间（秒）。 */
export const PREP_TIME = 12;

export type GameMode = 'campaign' | 'endless';

/** 无尽模式波次生成器：第 21 波起，组合逐渐丰富并出现更多精英。 */
export function endlessWave(wave: number): WaveDef {
  const n = wave - CAMPAIGN_WAVES; // 1 起
  const base: SpawnGroup[] = [];
  const lanes: LaneId[] = ['N', 'S', 'W'];
  const pool: EnemyId[] = ['grunt', 'crab', 'turtle', 'shield', 'repair', 'jelly', 'raider'];
  const cnt = Math.min(8 + n, 34);
  const seed = wave * 7919;
  const pick = (i: number) => pool[(seed + i * 13) % pool.length];
  const lane = (i: number) => lanes[(seed + i) % 3];
  for (let i = 0; i < 5; i++) {
    base.push(g(pick(i), Math.ceil(cnt / 5), Math.max(0.45, 1.6 - n * 0.03), i * 3.2, lane(i), n > 6 && i % 2 === 0));
  }
  const airCount = Math.min(6 + n, 26);
  base.push(g('drone', airCount, 0.8, 5, (seed % 2 === 0) ? 'airN' : 'airS'));
  // 每 5 波一个 Boss 轮换
  let boss: EnemyId | undefined;
  if (wave % 5 === 0) {
    const bosses: EnemyId[] = ['bossCrab', 'bossManta', 'bossLeviathan'];
    boss = bosses[(wave / 5) % 3 | 0];
    base.push(g(boss, 1, 1, 2, boss === 'bossManta' ? 'airN' : 'W'));
  }
  return {
    groups: base,
    reward: 300 + n * 25,
    tip: `无尽模式第 ${wave} 波：敌人生命持续成长，注意精英单位。`,
    boss
  };
}

/** 无尽模式 = 战役 20 波 + 之后无限生成的波次。 */
export function getWave(_mode: GameMode, wave: number): WaveDef {
  const def = wave <= CAMPAIGN_WAVES ? WAVES[wave - 1] : endlessWave(wave);
  return { ...def, reward: Math.round(def.reward * WAVE_REWARD_MULT) };
}

export function waveTide(wave: number): Tide {
  return tideOfWave(wave);
}
