/** 局外研究（永久成长）、挑战目标与出战配置。 */
import type { Mods } from './perks';

export type ResearchBranch = 'eco' | 'def' | 'tac';

export interface ResearchNode {
  id: string;
  branch: ResearchBranch;
  name: string;
  desc: string;
  max: number;
  /** 每级费用 */
  costs: number[];
  /** 前置节点（需达到指定等级） */
  req?: { id: string; level: number };
  /** 每级效果文本 */
  perLevel: string;
}

export const RESEARCH: ResearchNode[] = [
  // —— 经济 ——
  { id: 'ecoStart', branch: 'eco', name: '前线仓储', desc: '提高开局补给。', max: 5, costs: [20, 35, 50, 70, 90], perLevel: '初始补给 +25' },
  { id: 'ecoSell', branch: 'eco', name: '装备回收', desc: '提高出售炮塔的返还比例。', max: 5, costs: [25, 40, 55, 75, 95], perLevel: '出售返还 +3%' },
  { id: 'ecoWave', branch: 'eco', name: '后勤调度', desc: '提高每波结束时的补给奖励。', max: 5, costs: [30, 45, 60, 80, 100], req: { id: 'ecoStart', level: 2 }, perLevel: '波次奖励 +4%' },
  // —— 防御 ——
  { id: 'defBase', branch: 'def', name: '加固工事', desc: '提高基地耐久上限。', max: 5, costs: [20, 35, 50, 70, 90], perLevel: '基地耐久 +10' },
  { id: 'defRepair', branch: 'def', name: '抢修班组', desc: '强化应急维修技能。', max: 5, costs: [30, 45, 60, 80, 100], req: { id: 'defBase', level: 2 }, perLevel: '维修量 +3%，冷却 -6%' },
  { id: 'defTower', branch: 'def', name: '弹药改良', desc: '小幅提高所有炮塔伤害。', max: 5, costs: [40, 60, 80, 110, 140], req: { id: 'defBase', level: 1 }, perLevel: '全部炮塔伤害 +2%' },
  // —— 战术 ——
  { id: 'tacPerk1', branch: 'tac', name: '战术教范 I', desc: '解锁 2 个新的战术强化。', max: 1, costs: [60], perLevel: '解锁「火力过载」「悬赏令」' },
  { id: 'tacPerk2', branch: 'tac', name: '战术教范 II', desc: '再解锁 2 个新的战术强化。', max: 1, costs: [120], req: { id: 'tacPerk1', level: 1 }, perLevel: '解锁「堡垒协议」「致命一击」' },
  { id: 'tacAir', branch: 'tac', name: '空袭变体：地毯式轰炸', desc: '空袭改为 3 波连续落弹，覆盖更大范围。', max: 1, costs: [90], perLevel: '空袭范围 +35%，分 3 波落弹' },
  { id: 'tacFreeze', branch: 'tac', name: '冰冻变体：极寒领域', desc: '冰冻脉冲结束后留下持续减速区。', max: 1, costs: [90], perLevel: '脉冲后留下 4 秒 50% 减速区' },
  { id: 'tacRepair', branch: 'tac', name: '维修变体：护盾过载', desc: '溢出的维修量转化为基地护盾。', max: 1, costs: [90], perLevel: '溢出治疗转化为护盾（上限 40）' },
  { id: 'tacLoadout', branch: 'tac', name: '出战配置', desc: '解锁战前配置选择，三选一。', max: 1, costs: [150], req: { id: 'tacPerk1', level: 1 }, perLevel: '可在开战前选择出战配置' }
];

export const BRANCH_NAME: Record<ResearchBranch, string> = { eco: '经济研究', def: '防御研究', tac: '战术研究' };

/** 出战配置（需研究 tacLoadout）。 */
export interface LoadoutDef { id: string; name: string; desc: string; }
export const LOADOUTS: LoadoutDef[] = [
  { id: 'heavy', name: '重火力', desc: '空袭伤害 +25%' },
  { id: 'bastion', name: '固守', desc: '基地耐久 +25' },
  { id: 'mobile', name: '机动', desc: '所有技能冷却 -15%' }
];

export interface ChallengeDef {
  id: string;
  name: string;
  desc: string;
  reward: number;
}

export const CHALLENGES: ChallengeDef[] = [
  { id: 'noLeak', name: '滴水不漏', desc: '通关普通难度且基地未受任何损伤', reward: 150 },
  { id: 'speedrun', name: '速战速决', desc: '在 14 分钟内通关普通难度', reward: 120 },
  { id: 'hardClear', name: '铁壁', desc: '通关困难难度', reward: 200 },
  { id: 'endless30', name: '无尽先锋', desc: '无尽模式到达第 30 波', reward: 150 },
  { id: 'earlyBird', name: '兵贵神速', desc: '单局内提前开波 10 次', reward: 60 },
  { id: 'master', name: '专精大师', desc: '通关时拥有 3 座 5 级炮塔', reward: 80 },
  { id: 'icebreaker', name: '碎冰者', desc: '单局触发 150 次碎裂', reward: 80 },
  { id: 'rich', name: '满仓', desc: '单局结束时持有 1500 补给', reward: 60 }
];

/** 结算时按到达波次发放的研究点。 */
export function researchForRun(waveReached: number, diff: 'normal' | 'hard', cleared: boolean): number {
  const base = Math.floor(Math.min(waveReached, 40) * 1.2);
  const mult = diff === 'hard' ? 1.6 : 1;
  return Math.round(base * mult + (cleared ? 60 : 0));
}

export const FIRST_CLEAR_BONUS = { normal: 120, hard: 200 };

/** 研究等级 → 全局修正。 */
export interface ResearchMods {
  startSupply: number;
  sellRefund: number;
  waveReward: number;
  baseHp: number;
  repairMult: number;
  repairCd: number;
  towerDmg: number;
  perks: string[];
  airCarpet: boolean;
  freezeField: boolean;
  repairShield: boolean;
  loadout: boolean;
}

export function researchMods(levels: Record<string, number>): ResearchMods {
  const L = (id: string) => Math.max(0, Math.min(5, levels[id] || 0));
  const perks: string[] = [];
  if (L('tacPerk1')) perks.push('tacOverdrive', 'tacBounty');
  if (L('tacPerk2')) perks.push('tacBastion', 'tacCrit');
  return {
    startSupply: L('ecoStart') * 25,
    sellRefund: L('ecoSell') * 0.03,
    waveReward: L('ecoWave') * 0.04,
    baseHp: L('defBase') * 10,
    repairMult: 1 + L('defRepair') * 0.03,
    repairCd: 1 - L('defRepair') * 0.06,
    towerDmg: 1 + L('defTower') * 0.02,
    perks,
    airCarpet: !!L('tacAir'),
    freezeField: !!L('tacFreeze'),
    repairShield: !!L('tacRepair'),
    loadout: !!L('tacLoadout')
  };
}

/** 研究对局内 Mods 的影响。 */
export function applyResearchToMods(m: Mods, r: ResearchMods) {
  m.towerDmg *= r.towerDmg;
}
