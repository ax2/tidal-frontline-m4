/** 敌人与 Boss 配置。 */
export type EnemyId =
  | 'grunt' | 'crab' | 'turtle' | 'shield' | 'repair' | 'drone' | 'jelly' | 'mini' | 'raider'
  | 'bossCrab' | 'bossManta' | 'bossLeviathan';

export interface EnemyDef {
  id: EnemyId;
  name: string;
  /** 基础生命 */
  hp: number;
  speed: number;
  /** 护甲：每次受击减免固定值（最低仍造成 20% 伤害） */
  armor: number;
  /** 护盾：吸收伤害，4 秒未受击后缓慢回复 */
  shield: number;
  flying: boolean;
  bounty: number;
  /** 突破防线时对基地造成的伤害 */
  leak: number;
  radius: number;
  /** 轮廓主色 */
  color: number;
  desc: string;
  /** 下一波预告中的威胁提示 */
  threat: string;
  /** 维修：每秒为范围内友军回复的生命 */
  heal?: number;
  healRadius?: number;
  /** 分裂：死亡时生成的小型单位 */
  split?: { type: EnemyId; count: number };
  /** 突袭艇：在水中移动速度加成 */
  waterBoost?: number;
  /** 精英 / Boss 标记 */
  elite?: boolean;
  boss?: boolean;
}

export const ENEMIES: Record<EnemyId, EnemyDef> = {
  grunt: {
    id: 'grunt', name: '登陆机械兵', hp: 62, speed: 2.1, armor: 0, shield: 0, flying: false,
    bounty: 9, leak: 4, radius: 0.55, color: 0x8fa3b8,
    desc: '基础登陆单位，成群推进。', threat: '基础兵力，数量多'
  },
  crab: {
    id: 'crab', name: '快速机械蟹', hp: 36, speed: 3.9, armor: 0, shield: 0, flying: false,
    bounty: 8, leak: 3, radius: 0.5, color: 0xff8a5c,
    desc: '生命很低但跑得飞快，容易漏过防线。', threat: '速度快，需要减速或密集火力'
  },
  turtle: {
    id: 'turtle', name: '装甲龟车', hp: 270, speed: 1.3, armor: 14, shield: 0, flying: false,
    bounty: 21, leak: 9, radius: 0.85, color: 0x5f7f6a,
    desc: '厚重装甲，速射武器每次只能造成很少伤害。', threat: '高护甲：速射炮效率低，用磁轨/穿甲'
  },
  shield: {
    id: 'shield', name: '护盾单位', hp: 85, speed: 1.95, armor: 2, shield: 130, flying: false,
    bounty: 18, leak: 5, radius: 0.6, color: 0x5ad1ff,
    desc: '能量护盾会吸收伤害，短时间内不再受击会回复。', threat: '护盾：电弧线圈破盾最快'
  },
  repair: {
    id: 'repair', name: '维修单位', hp: 120, speed: 1.85, armor: 2, shield: 0, flying: false,
    bounty: 20, leak: 4, radius: 0.6, color: 0x7dffb0,
    desc: '持续为周围友军恢复生命，应优先击杀。', threat: '治疗友军：优先集火'
  },
  drone: {
    id: 'drone', name: '飞行无人机', hp: 72, speed: 3.2, armor: 0, shield: 0, flying: true,
    bounty: 13, leak: 4, radius: 0.5, color: 0xb38bff,
    desc: '沿固定空中路线飞行，无视地面炮塔。', threat: '空中单位：只有对空塔能打'
  },
  jelly: {
    id: 'jelly', name: '分裂水母机器人', hp: 135, speed: 1.9, armor: 0, shield: 0, flying: false,
    bounty: 14, leak: 6, radius: 0.7, color: 0xff7ad9,
    desc: '被击毁时会分裂出 3 个小型水母。', threat: '死亡分裂：需要范围伤害收尾'
  },
  mini: {
    id: 'mini', name: '小型水母', hp: 30, speed: 3.0, armor: 0, shield: 0, flying: false,
    bounty: 4, leak: 2, radius: 0.36, color: 0xffa8e6,
    desc: '分裂水母的碎片。', threat: '分裂产物'
  },
  raider: {
    id: 'raider', name: '两栖突袭艇', hp: 185, speed: 2.7, armor: 4, shield: 0, flying: false,
    bounty: 24, leak: 7, radius: 0.75, color: 0x4de3ff,
    desc: '走侧翼航道的快艇，在水中速度更快，专门绕后。', threat: '侧翼突袭：会走另一条路线'
  },
  bossCrab: {
    id: 'bossCrab', name: '巨型寄居蟹', hp: 3800, speed: 1.0, armor: 12, shield: 0, flying: false,
    bounty: 180, leak: 45, radius: 2.0, color: 0xd9743a, elite: true, boss: true,
    desc: '缩壳时几乎刀枪不入，弱点暴露时才应该倾泻火力。', threat: 'Boss：把握弱点暴露的爆发窗口'
  },
  bossManta: {
    id: 'bossManta', name: '机械鳐鱼', hp: 9500, speed: 1.15, armor: 6, shield: 600, flying: true,
    bounty: 300, leak: 55, radius: 2.2, color: 0x9a7bff, elite: true, boss: true,
    desc: '空中 Boss，周期性召唤护盾无人机为它补充护盾。', threat: '空中 Boss：需要足够对空火力'
  },
  bossLeviathan: {
    id: 'bossLeviathan', name: '深海战争巨兽', hp: 30000, speed: 0.75, armor: 18, shield: 0, flying: false,
    bounty: 800, leak: 100, radius: 2.8, color: 0x2f6f8f, elite: true, boss: true,
    desc: '三阶段战争机器：召唤援军、干扰炮塔、蓄力冲锋。', threat: '最终 Boss：注意技能预警'
  }
};

export const ENEMY_ORDER: EnemyId[] = ['grunt', 'crab', 'turtle', 'shield', 'repair', 'drone', 'jelly', 'raider'];

/** 精英化：生命、赏金倍率。 */
export const ELITE = { hpMult: 2.8, bountyMult: 3, leakMult: 2, scale: 1.28 };

/** Boss 机制参数。 */
export const BOSS = {
  crab: {
    /** 缩壳（减伤）持续 / 弱点暴露持续 / 间隔 */
    shellDur: 3.6, exposeDur: 5.5, cycle: 7.0,
    shellReduce: 0.72, exposeBonus: 1.0
  },
  manta: {
    /** 召唤护盾无人机间隔 */
    summonEvery: 9.0, summonCount: 2, droneShield: 220,
    /** 无人机存活时 Boss 护盾回复 / 秒 */
    shieldRegen: 90
  },
  leviathan: {
    phase2: 0.66, phase3: 0.33,
    /** 召唤援军 */
    summonEvery: 12.0,
    /** 干扰：使范围内炮塔停火 */
    jamEvery: 15.0, jamRange: 11, jamCount: 3, jamWarn: 2.0, jamDur: 4.0,
    /** 冲锋 */
    chargeEvery: 18.0, chargeWarn: 1.6, chargeDist: 13, chargeSpeed: 9.0
  }
};
