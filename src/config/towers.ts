/**
 * 防御塔配置：6 种塔 × 5 级 × 双分支。
 * 所有数值集中在此，平衡调整只需要改这个文件。
 */
export type TowerId = 'rapid' | 'mortar' | 'frost' | 'tesla' | 'rail' | 'radar';
export type BranchId = 'A' | 'B';
export type TargetKind = 'ground' | 'air' | 'both';

export interface TowerStats {
  dmg: number;
  interval: number;
  range: number;
  /** 溅射半径 */
  splash?: number;
  /** 护甲穿透 0..1 */
  pierce?: number;
  /** 对装甲单位的额外伤害倍率 */
  armorBonus?: number;
  /** 同时攻击的目标数 */
  multi?: number;
  /** 减速比例 0..0.7 */
  slow?: number;
  slowDur?: number;
  /** 每 N 次命中冻结一次 */
  freezeEvery?: number;
  freezeDur?: number;
  /** 碎裂伤害倍率（冻结目标被重击时的额外伤害） */
  shatter?: number;
  /** 寒潮脉冲半径（冰霜 B 分支） */
  pulse?: number;
  /** 连锁目标数 */
  chain?: number;
  chainRange?: number;
  /** 对护盾的伤害倍率 */
  shieldMult?: number;
  /** 主目标过载倍率（电弧 B） */
  overload?: number;
  vulnDur?: number;
  vulnAmt?: number;
  /** 燃烧区域 */
  burnDps?: number;
  burnDur?: number;
  burnPierce?: number;
  /** 眩晕时长（榴弹 A） */
  stunDur?: number;
  stunBonus?: number;
  /** 磁轨贯穿 */
  line?: boolean;
  /** 对 Boss / 精英的额外倍率 */
  bossMult?: number;
  /** 连续命中同一目标的叠加上限 */
  rampMax?: number;
  /** 雷达：攻速增益 */
  auraRate?: number;
  auraRange?: number;
  auraDmg?: number;
  markAmt?: number;
  markArmor?: number;
  markBoss?: number;
}

export interface BranchDef {
  name: string;
  desc: string;
  cost4: number;
  cost5: number;
  l4: TowerStats;
  l5: TowerStats;
  /** 4 级新增能力说明 */
  gain4: string;
  /** 5 级标志性能力说明 */
  gain5: string;
  /** 标志性能力的实现标识 */
  sig?: string;
}

export interface TowerDef {
  id: TowerId;
  name: string;
  role: string;
  desc: string;
  use: string;
  cost: number;
  /** 能量色（用于模型发光件与 UI 强调） */
  color: number;
  cssColor: string;
  target: TargetKind;
  attack: 'bullet' | 'mortar' | 'frost' | 'arc' | 'rail' | 'support';
  /** 1-3 级属性 */
  levels: [TowerStats, TowerStats, TowerStats];
  /** 升到 2 / 3 级的费用 */
  cost2: number;
  cost3: number;
  branches: Record<BranchId, BranchDef>;
}

export const TOWERS: Record<TowerId, TowerDef> = {
  rapid: {
    id: 'rapid',
    name: '速射炮塔',
    role: '持续输出 · 陆空兼顾',
    desc: '双联转管炮，射速极快，能同时对付地面与空中目标。',
    use: '前期主力、补漏对空。对重甲单位效率低。',
    cost: 100,
    color: 0xffc94a,
    cssColor: '#ffc94a',
    target: 'both',
    attack: 'bullet',
    levels: [
      { dmg: 9, interval: 0.22, range: 9.0, pierce: 0.1 },
      { dmg: 13, interval: 0.21, range: 9.5, pierce: 0.15 },
      { dmg: 18, interval: 0.2, range: 10.0, pierce: 0.2 }
    ],
    cost2: 85,
    cost3: 140,
    branches: {
      A: {
        name: '穿甲连射',
        desc: '钨芯弹链，稳定击穿装甲。',
        cost4: 230,
        cost5: 400,
        l4: { dmg: 27, interval: 0.19, range: 10.5, pierce: 0.65, armorBonus: 1.35 },
        l5: { dmg: 36, interval: 0.17, range: 11.0, pierce: 0.8, armorBonus: 1.5 },
        gain4: '护甲穿透 65%，对装甲单位伤害 +35%',
        gain5: '标志能力「穿甲弹链」：每第 8 发造成 3 倍伤害',
        sig: 'rapidA5'
      },
      B: {
        name: '多目标弹幕',
        desc: '分导弹幕，同时压制多个轻型目标。',
        cost4: 230,
        cost5: 400,
        l4: { dmg: 19, interval: 0.2, range: 10.0, pierce: 0.2, multi: 3 },
        l5: { dmg: 24, interval: 0.19, range: 10.5, pierce: 0.25, multi: 4 },
        gain4: '同时攻击 3 个目标',
        gain5: '标志能力「弹幕齐射」：每 5 秒额外打出 12 发环形弹幕',
        sig: 'rapidB5'
      }
    }
  },
  mortar: {
    id: 'mortar',
    name: '榴弹炮塔',
    role: '范围伤害 · 仅对地',
    desc: '抛物线榴弹，落点爆炸造成范围伤害。',
    use: '清理成群地面单位。无法对空，炮弹飞行需要时间。',
    cost: 170,
    color: 0xff6a3d,
    cssColor: '#ff6a3d',
    target: 'ground',
    attack: 'mortar',
    levels: [
      { dmg: 46, interval: 2.2, range: 12.0, splash: 3.0, pierce: 0.25 },
      { dmg: 66, interval: 2.1, range: 12.5, splash: 3.3, pierce: 0.3 },
      { dmg: 92, interval: 2.0, range: 13.0, splash: 3.6, pierce: 0.35 }
    ],
    cost2: 120,
    cost3: 190,
    branches: {
      A: {
        name: '高爆震击',
        desc: '加大装药，爆炸范围更大并震晕敌人。',
        cost4: 280,
        cost5: 460,
        l4: { dmg: 126, interval: 2.0, range: 13.5, splash: 4.4, pierce: 0.4, stunDur: 0.8 },
        l5: { dmg: 172, interval: 1.9, range: 14.0, splash: 5.0, pierce: 0.45, stunDur: 1.2, stunBonus: 0.25 },
        gain4: '爆炸范围 +22%，命中眩晕 0.8 秒',
        gain5: '标志能力「震爆」：被震晕的敌人额外承受 25% 伤害',
        sig: 'mortarA5'
      },
      B: {
        name: '燃烧区域',
        desc: '铝热弹头，在落点留下持续燃烧的火海。',
        cost4: 280,
        cost5: 460,
        l4: { dmg: 112, interval: 2.0, range: 13.5, splash: 3.8, pierce: 0.35, burnDps: 26, burnDur: 4 },
        l5: { dmg: 142, interval: 1.9, range: 14.0, splash: 4.0, pierce: 0.35, burnDps: 46, burnDur: 6, burnPierce: 0.5 },
        gain4: '命中区域留下 4 秒火海（26/秒）',
        gain5: '标志能力「火海」：火海持续 6 秒、46/秒，并无视 50% 护甲',
        sig: 'mortarB5'
      }
    }
  },
  frost: {
    id: 'frost',
    name: '冰霜炮塔',
    role: '减速控制 · 陆空兼顾',
    desc: '液氮喷射，伤害很低但能大幅拖慢敌人。',
    use: '为其他塔争取输出时间。冻结目标被榴弹/磁轨重击会触发碎裂。',
    cost: 130,
    color: 0x7fe9ff,
    cssColor: '#7fe9ff',
    target: 'both',
    attack: 'frost',
    levels: [
      { dmg: 6, interval: 0.8, range: 8.0, slow: 0.3, slowDur: 1.6, shatter: 1.0 },
      { dmg: 9, interval: 0.78, range: 8.5, slow: 0.36, slowDur: 1.8, shatter: 1.0 },
      { dmg: 12, interval: 0.7, range: 9.0, slow: 0.42, slowDur: 2.0, shatter: 1.2 }
    ],
    cost2: 95,
    cost3: 150,
    branches: {
      A: {
        name: '深度冻结',
        desc: '把单个目标彻底冻住，并强化碎裂。',
        cost4: 240,
        cost5: 390,
        l4: { dmg: 16, interval: 0.68, range: 9.5, slow: 0.55, slowDur: 2.2, freezeEvery: 4, freezeDur: 1.4, shatter: 1.6 },
        l5: { dmg: 22, interval: 0.62, range: 10.0, slow: 0.6, slowDur: 2.4, freezeEvery: 3, freezeDur: 1.9, shatter: 2.2 },
        gain4: '每第 4 次命中冻结目标 1.4 秒，碎裂伤害 +60%',
        gain5: '标志能力「极寒」：每 3 次命中冻结 1.9 秒，碎裂伤害 +120%',
        sig: 'frostA5'
      },
      B: {
        name: '广域寒潮',
        desc: '改为周期性的环形寒潮，覆盖范围内全部敌人。',
        cost4: 240,
        cost5: 390,
        l4: { dmg: 14, interval: 1.0, range: 9.0, slow: 0.4, slowDur: 2.2, pulse: 6.0, shatter: 1.2 },
        l5: { dmg: 18, interval: 0.95, range: 9.5, slow: 0.5, slowDur: 2.6, pulse: 7.5, freezeEvery: 3, freezeDur: 0.8, shatter: 1.4 },
        gain4: '改为寒潮脉冲：半径 6 内所有敌人减速 40%',
        gain5: '标志能力「寒潮」：脉冲半径 7.5、减速 50%，每第 3 次脉冲短暂冻结',
        sig: 'frostB5'
      }
    }
  },
  tesla: {
    id: 'tesla',
    name: '电弧线圈',
    role: '连锁攻击 · 破盾专家',
    desc: '释放高压电弧，在敌人之间跳跃，对护盾有额外伤害。',
    use: '对付护盾单位与成群敌人。击破护盾会制造易伤窗口。',
    cost: 190,
    color: 0xb07bff,
    cssColor: '#b07bff',
    target: 'both',
    attack: 'arc',
    levels: [
      { dmg: 22, interval: 1.1, range: 8.0, chain: 3, chainRange: 4.0, shieldMult: 2.5, vulnDur: 2.0, vulnAmt: 0.25 },
      { dmg: 30, interval: 1.05, range: 8.5, chain: 3, chainRange: 4.2, shieldMult: 2.6, vulnDur: 2.0, vulnAmt: 0.25 },
      { dmg: 40, interval: 1.0, range: 9.0, chain: 4, chainRange: 4.5, shieldMult: 2.8, vulnDur: 2.2, vulnAmt: 0.28 }
    ],
    cost2: 130,
    cost3: 200,
    branches: {
      A: {
        name: '连锁扩散',
        desc: '电弧跳得更远、命中更多目标。',
        cost4: 290,
        cost5: 470,
        l4: { dmg: 46, interval: 0.95, range: 9.5, chain: 7, chainRange: 6.2, shieldMult: 2.8, vulnDur: 2.2, vulnAmt: 0.28 },
        l5: { dmg: 54, interval: 0.9, range: 10.0, chain: 10, chainRange: 7.5, shieldMult: 3.0, vulnDur: 2.4, vulnAmt: 0.3 },
        gain4: '连锁目标增至 7 个，跳跃距离 +40%',
        gain5: '标志能力「电网」：连锁增至 10 个，电弧可以折返重复命中',
        sig: 'teslaA5'
      },
      B: {
        name: '单体过载',
        desc: '把全部能量集中到主目标，瞬间击穿护盾。',
        cost4: 290,
        cost5: 470,
        l4: { dmg: 40, interval: 1.0, range: 9.5, chain: 2, chainRange: 4.5, shieldMult: 4.0, overload: 3.0, vulnDur: 3.0, vulnAmt: 0.3 },
        l5: { dmg: 44, interval: 0.95, range: 10.0, chain: 2, chainRange: 4.5, shieldMult: 5.0, overload: 4.5, vulnDur: 4.0, vulnAmt: 0.35 },
        gain4: '主目标伤害 ×3，对护盾伤害 ×4，易伤窗口 3 秒 +30%',
        gain5: '标志能力「过载」：主目标伤害 ×4.5，击杀时产生次级放电',
        sig: 'teslaB5'
      }
    }
  },
  rail: {
    id: 'rail',
    name: '磁轨炮塔',
    role: '超远狙击 · 重甲克星',
    desc: '电磁加速弹丸，射速慢但单发威力巨大，无视护甲。',
    use: '狙杀精英与 Boss。需要其他塔拖住敌人。',
    cost: 250,
    color: 0x4de3ff,
    cssColor: '#4de3ff',
    target: 'both',
    attack: 'rail',
    levels: [
      { dmg: 150, interval: 3.2, range: 18, pierce: 1.0, bossMult: 1.15 },
      { dmg: 220, interval: 3.1, range: 19, pierce: 1.0, bossMult: 1.2 },
      { dmg: 320, interval: 3.0, range: 20, pierce: 1.0, bossMult: 1.25 }
    ],
    cost2: 170,
    cost3: 260,
    branches: {
      A: {
        name: '超远狙击',
        desc: '加长轨道，射程与单发爆发大幅提升。',
        cost4: 360,
        cost5: 560,
        l4: { dmg: 480, interval: 2.9, range: 27, pierce: 1.0, bossMult: 1.5 },
        l5: { dmg: 700, interval: 2.8, range: 31, pierce: 1.0, bossMult: 1.6, rampMax: 3 },
        gain4: '射程 27，对 Boss/精英伤害 +50%',
        gain5: '标志能力「狙击校准」：连续命中同一目标每次 +20%（最多 3 层）',
        sig: 'railA5'
      },
      B: {
        name: '贯穿射击',
        desc: '弹丸沿直线贯穿所有敌人。',
        cost4: 360,
        cost5: 560,
        l4: { dmg: 380, interval: 3.0, range: 21, pierce: 1.0, bossMult: 1.25, line: true },
        l5: { dmg: 480, interval: 2.8, range: 22, pierce: 1.0, bossMult: 1.3, line: true },
        gain4: '弹道贯穿直线上所有敌人（每穿透一个衰减 15%）',
        gain5: '标志能力「贯穿」：直线上的首个目标承受 1.5 倍伤害',
        sig: 'railB5'
      }
    }
  },
  radar: {
    id: 'radar',
    name: '雷达支援塔',
    role: '增益支援 · 弱点标记',
    desc: '不开火。为周围炮塔提供攻速与射程加成，并标记危险目标。',
    use: '放在输出塔密集处。同类增益不叠加，只取最强的一座。',
    cost: 210,
    color: 0x7dffb0,
    cssColor: '#7dffb0',
    target: 'both',
    attack: 'support',
    levels: [
      { dmg: 0, interval: 1, range: 9.5, auraRate: 0.12, auraRange: 0.08, auraDmg: 0, markAmt: 0.15 },
      { dmg: 0, interval: 1, range: 10.0, auraRate: 0.16, auraRange: 0.1, auraDmg: 0, markAmt: 0.18 },
      { dmg: 0, interval: 1, range: 10.5, auraRate: 0.2, auraRange: 0.12, auraDmg: 0, markAmt: 0.22 }
    ],
    cost2: 140,
    cost3: 210,
    branches: {
      A: {
        name: '攻速指挥',
        desc: '数据链直接驱动火控，显著提升附近炮塔射速。',
        cost4: 300,
        cost5: 480,
        l4: { dmg: 0, interval: 1, range: 11.0, auraRate: 0.32, auraRange: 0.15, auraDmg: 0, markAmt: 0.22 },
        l5: { dmg: 0, interval: 1, range: 11.5, auraRate: 0.45, auraRange: 0.15, auraDmg: 0.15, markAmt: 0.25 },
        gain4: '范围内炮塔攻速 +32%、射程 +15%',
        gain5: '标志能力「协同火力」：范围内炮塔伤害 +15%',
        sig: 'radarA5'
      },
      B: {
        name: '弱点侦测',
        desc: '高精度扫描，让被标记的敌人承受更多伤害。',
        cost4: 300,
        cost5: 480,
        l4: { dmg: 0, interval: 1, range: 12.0, auraRate: 0.2, auraRange: 0.2, auraDmg: 0, markAmt: 0.38 },
        l5: { dmg: 0, interval: 1, range: 13.5, auraRate: 0.22, auraRange: 0.22, auraDmg: 0, markAmt: 0.5, markArmor: 0.3, markBoss: 0.25 },
        gain4: '标记增伤 38%，范围内炮塔射程 +20%',
        gain5: '标志能力「锁定」：标记增伤 50%，被标记敌人护甲 -30%、Boss/精英再 +25%',
        sig: 'radarB5'
      }
    }
  }
};

export const TOWER_ORDER: TowerId[] = ['rapid', 'mortar', 'frost', 'tesla', 'rail', 'radar'];

/** 出售返还比例（总投入）。 */
export const SELL_REFUND = 0.7;

/** 增益与控制的硬上限（防止无限叠加）。 */
export const CAPS = {
  auraRate: 0.6,
  auraRange: 0.3,
  auraDmg: 0.25,
  mark: 0.6,
  vuln: 0.5,
  slow: 0.7,
  /** 单次控制时长上限（秒） */
  control: 2.5,
  /** Boss 连续控制：每次递减到 60%，第 3 次后免疫 */
  controlDecay: 0.6,
  controlImmuneAfter: 3,
  controlImmuneDur: 3.0,
  controlWindow: 8.0
};
