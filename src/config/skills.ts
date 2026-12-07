/** 主动技能配置。 */
export type SkillId = 'airstrike' | 'freeze' | 'repair';

export interface SkillDef {
  id: SkillId;
  name: string;
  desc: string;
  /** 冷却（秒） */
  cd: number;
  /** 作用半径（0 = 目标为基地） */
  radius: number;
  /** 是否需要选择落点 */
  targeted: boolean;
  /** 预警时间（秒） */
  warn: number;
  color: number;
  cssColor: string;
  icon: string;
}

export const SKILLS: Record<SkillId, SkillDef> = {
  airstrike: {
    id: 'airstrike', name: '空袭', icon: '✈', cd: 45, radius: 6.2, targeted: true, warn: 1.1, color: 0xff8a4d, cssColor: '#ff8a4d',
    desc: '指定区域，短暂预警后机群俯冲投弹，造成大范围伤害（对地对空）。伤害随波次成长。'
  },
  freeze: {
    id: 'freeze', name: '冰冻脉冲', icon: '❄', cd: 35, radius: 7.2, targeted: true, warn: 0.5, color: 0x7fe9ff, cssColor: '#7fe9ff',
    desc: '冻结范围内所有敌人 2.5 秒，随后减速 50% 持续 4 秒。可打断 Boss 冲锋。'
  },
  repair: {
    id: 'repair', name: '应急维修', icon: '🛠', cd: 70, radius: 0, targeted: false, warn: 0, color: 0x7dffb0, cssColor: '#7dffb0',
    desc: '立即恢复基地 25% 耐久上限。冷却较长，关键时刻使用。'
  }
};

export const SKILL_ORDER: SkillId[] = ['airstrike', 'freeze', 'repair'];

/** 空袭基础伤害（会乘以当前波次的生命成长倍率）。 */
export const AIRSTRIKE_BASE = 200;
export const FREEZE_DUR = 2.5;
export const FREEZE_SLOW = 0.5;
export const FREEZE_SLOW_DUR = 4;
export const REPAIR_PCT = 0.25;
