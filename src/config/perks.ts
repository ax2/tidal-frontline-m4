/** 局内战术强化（三选一）。每 4 波结束提供一次。 */
import type { TowerId } from './towers';

export interface PerkDef {
  id: string;
  name: string;
  desc: string;
  /** 叠加上限 */
  max: number;
  /** 与哪些塔相关（用于候选加权） */
  tags: TowerId[];
  /** 是否需要解锁（战术研究） */
  locked?: boolean;
  icon: string;
}

export const PERKS: PerkDef[] = [
  { id: 'shatterWide', name: '碎裂扩散', icon: '❄', max: 2, tags: ['frost', 'mortar', 'rail'],
    desc: '碎裂伤害 +50%，且碎裂会波及 4 米内的其他敌人（造成 50% 碎裂伤害）。' },
  { id: 'teslaDischarge', name: '次级放电', icon: '⚡', max: 2, tags: ['tesla'],
    desc: '电弧击杀敌人时产生次级放电，对 3.5 米内敌人造成 70 点伤害（2 级：120 点）。' },
  { id: 'railElite', name: '重靶优先', icon: '🎯', max: 2, tags: ['rail'],
    desc: '磁轨炮塔每波对精英/Boss 的第一次命中造成 2 倍伤害（2 级：2.6 倍）。' },
  { id: 'rapidMulti', name: '弹幕增压', icon: '🔫', max: 2, tags: ['rapid'],
    desc: '速射炮塔额外 +1 个攻击目标（2 级：+2）。' },
  { id: 'mortarSlow', name: '凝固汽油', icon: '🔥', max: 2, tags: ['mortar'],
    desc: '榴弹爆炸范围 +18%，并使命中敌人减速 25% 持续 2 秒。' },
  { id: 'frostSpread', name: '极寒蔓延', icon: '🧊', max: 1, tags: ['frost'],
    desc: '减速效果 +10%。被冻结的敌人死亡时，冻结周围 4 米内的敌人 1 秒。' },
  { id: 'markShare', name: '弱点共享', icon: '📡', max: 1, tags: ['radar'],
    desc: '被标记的敌人死亡时，标记会扩散到周围 6 米内的敌人。' },
  { id: 'radarNet', name: '协同网络', icon: '🔗', max: 2, tags: ['radar'],
    desc: '支援塔的攻速与射程增益 +25%（仍受上限约束），支援范围 +2 米。' },
  { id: 'airPower', name: '空袭装药', icon: '✈', max: 2, tags: [],
    desc: '空袭伤害 +40%，冷却 -20%。' },
  { id: 'freezePlus', name: '极地脉冲', icon: '🌨', max: 1, tags: [],
    desc: '冰冻脉冲范围 +25%，冻结时间 +1 秒。' },
  { id: 'fieldRepair', name: '战地抢修', icon: '🛠', max: 2, tags: [],
    desc: '每波结束恢复 6 点基地耐久（2 级：12 点）。' },
  { id: 'supplyLine', name: '补给线', icon: '📦', max: 3, tags: [],
    desc: '击杀赏金 +12%。' },
  { id: 'heavyShells', name: '高爆弹头', icon: '💥', max: 3, tags: ['rapid', 'mortar', 'rail', 'tesla', 'frost'],
    desc: '所有炮塔伤害 +8%。' },
  { id: 'shieldBreaker', name: '破盾专家', icon: '🛡', max: 1, tags: ['tesla'],
    desc: '护盾被击破时，对目标造成 80 点伤害并眩晕 0.6 秒。' },
  { id: 'railHaste', name: '磁轨蓄能', icon: '🧲', max: 2, tags: ['rail'],
    desc: '磁轨炮塔攻击间隔 -15%。' },
  { id: 'skillHaste', name: '应急协议', icon: '⏱', max: 2, tags: [],
    desc: '所有主动技能冷却 -15%。' },
  // —— 需要战术研究解锁 ——
  { id: 'tacOverdrive', name: '火力过载', icon: '🚀', max: 2, locked: true, tags: ['rapid', 'mortar', 'rail'],
    desc: '开波后前 12 秒，所有炮塔攻速 +25%。' },
  { id: 'tacBounty', name: '悬赏令', icon: '💰', max: 2, locked: true, tags: [],
    desc: '击杀精英与 Boss 的赏金 +60%。' },
  { id: 'tacBastion', name: '堡垒协议', icon: '🏰', max: 1, locked: true, tags: [],
    desc: '基地耐久低于 30% 时，所有炮塔伤害 +30%（触发后持续到本波结束）。' },
  { id: 'tacCrit', name: '致命一击', icon: '⚔', max: 2, locked: true, tags: ['rapid', 'tesla', 'rail'],
    desc: '所有攻击有 8% 几率造成 2 倍伤害（2 级：16%）。' }
];

/** 强化对全局修正的贡献（World 会把这些汇总成 mods）。 */
export interface Mods {
  shatterDmg: number;
  shatterSplash: number;
  teslaDischarge: number;
  railEliteFirst: number;
  rapidExtraTargets: number;
  mortarSplash: number;
  mortarSlow: number;
  frostSlow: number;
  frostSpread: number;
  markShare: number;
  radarBoost: number;
  radarRange: number;
  airDmg: number;
  airCd: number;
  freezeRadius: number;
  freezeDur: number;
  fieldRepair: number;
  bounty: number;
  towerDmg: number;
  shieldBreaker: number;
  railHaste: number;
  skillCd: number;
  overdrive: number;
  eliteBounty: number;
  bastion: number;
  crit: number;
}

export function baseMods(): Mods {
  return {
    shatterDmg: 1, shatterSplash: 0, teslaDischarge: 0, railEliteFirst: 0, rapidExtraTargets: 0,
    mortarSplash: 1, mortarSlow: 0, frostSlow: 0, frostSpread: 0, markShare: 0, radarBoost: 1,
    radarRange: 0, airDmg: 1, airCd: 1, freezeRadius: 1, freezeDur: 0, fieldRepair: 0, bounty: 1,
    towerDmg: 1, shieldBreaker: 0, railHaste: 1, skillCd: 1, overdrive: 0, eliteBounty: 1,
    bastion: 0, crit: 0
  };
}

export function applyPerk(m: Mods, id: string) {
  switch (id) {
    case 'shatterWide': m.shatterDmg += 0.5; m.shatterSplash = 1; break;
    case 'teslaDischarge': m.teslaDischarge = m.teslaDischarge >= 1 ? 2 : 1; break;
    case 'railElite': m.railEliteFirst = m.railEliteFirst >= 1 ? 2.6 : 2; break;
    case 'rapidMulti': m.rapidExtraTargets += 1; break;
    case 'mortarSlow': m.mortarSplash += 0.18; m.mortarSlow = 0.25; break;
    case 'frostSpread': m.frostSlow += 0.1; m.frostSpread = 1; break;
    case 'markShare': m.markShare = 1; break;
    case 'radarNet': m.radarBoost += 0.25; m.radarRange += 2; break;
    case 'airPower': m.airDmg += 0.4; m.airCd *= 0.8; break;
    case 'freezePlus': m.freezeRadius += 0.25; m.freezeDur += 1; break;
    case 'fieldRepair': m.fieldRepair += 6; break;
    case 'supplyLine': m.bounty += 0.12; break;
    case 'heavyShells': m.towerDmg += 0.08; break;
    case 'shieldBreaker': m.shieldBreaker = 1; break;
    case 'railHaste': m.railHaste *= 0.85; break;
    case 'skillHaste': m.skillCd *= 0.85; break;
    case 'tacOverdrive': m.overdrive += 0.25; break;
    case 'tacBounty': m.eliteBounty += 0.6; break;
    case 'tacBastion': m.bastion = 1; break;
    case 'tacCrit': m.crit += 0.08; break;
  }
}

/** 强化池解锁：研究节点 tacPerk1 / tacPerk2 依次解锁。 */
export const PERK_UNLOCKS: Record<string, string[]> = {
  tacPerk1: ['tacOverdrive', 'tacBounty'],
  tacPerk2: ['tacBastion', 'tacCrit']
};
