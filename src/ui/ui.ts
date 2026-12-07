/** 界面层：菜单、HUD、建造/升级面板、强化、结算、研究、设置、帮助、教学。 */
import { TOWERS, TOWER_ORDER, type BranchId, type TowerId } from '../config/towers';
import { ENEMIES, ENEMY_ORDER, type EnemyId } from '../config/enemies';
import { LANE_NAME, SLOTS, tideText, type Tide } from '../config/map';
import { DIFFICULTY, type Difficulty, type GameMode } from '../config/waves';
import { SKILLS, SKILL_ORDER, type SkillId } from '../config/skills';
import { PERKS } from '../config/perks';
import { BRANCH_NAME, CHALLENGES, LOADOUTS, RESEARCH, type ResearchBranch } from '../config/research';
import type { World } from '../game/World';
import type { TargetPriority, TowerInst } from '../game/types';
import type { SaveData, Settings } from '../core/save';
import { fmt } from '../core/math';

export interface UIActions {
  start(difficulty: Difficulty, mode: GameMode, loadout: string | null): void;
  continueRun(): void;
  toMenu(): void;
  restart(): void;
  resume(): void;
  pause(): void;
  build(slot: number, type: TowerId): void;
  upgrade(towerId: number, branch?: BranchId): void;
  sell(towerId: number): void;
  setPriority(towerId: number, p: TargetPriority): void;
  startWave(): void;
  toggleSpeed(): void;
  skill(id: SkillId): void;
  confirmSkill(): void;
  cancelSkill(): void;
  choosePerk(id: string): void;
  previewBuild(slot: number | null, type: TowerId | null): void;
  selectSlot(slot: number | null): void;
  openSettings(): void;
  closeSettings(): void;
  openResearch(): void;
  openChallenges(): void;
  openHelp(): void;
  closeOverlay(): void;
  buyResearch(id: string): void;
  setSetting<K extends keyof Settings>(k: K, v: Settings[K]): void;
  resetSave(): void;
  replayTutorial(): void;
  skipTutorial(): void;
  resetCamera(): void;
  confirmReset(): void;
  doReset(): void;
}

export interface ResultInfo {
  victory: boolean;
  mode: GameMode;
  difficulty: Difficulty;
  wave: number;
  score: number;
  time: number;
  research: number;
  firstClear: number;
  challenges: { name: string; reward: number }[];
  stats: World['stats'];
  supply: number;
  towers: number;
  maxLevelTowers: number;
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
const hex = (n: number) => '#' + n.toString(16).padStart(6, '0');

const PRIORITY_LABEL: Record<TargetPriority, string> = {
  first: '最接近基地', strong: '最高生命', fast: '最快移动', air: '优先空中'
};

export class UI {
  private root: HTMLElement;
  private hud!: HTMLElement;
  private overlay!: HTMLElement;
  private toasts!: HTMLElement;
  private floatLayer: HTMLElement;
  private cache = new Map<string, string>();
  private selSlot: number | null = null;
  private selTowerId: number | null = null;
  private selBuild: TowerId | null = null;
  private selBranch: BranchId | null = null;
  private aiming: SkillId | null = null;
  private aimPoint: { x: number; z: number } | null = null;
  private waveCollapsed = false;
  private panelCollapsed = false;
  private tutorStep = -1;
  private lastResult: ResultInfo | null = null;
  private menuDifficulty: Difficulty = 'normal';
  private menuMode: GameMode = 'campaign';
  private menuLoadout: string | null = null;
  private overlayStack: string[] = [];

  constructor(container: HTMLElement, floatLayer: HTMLElement, private act: UIActions) {
    this.root = container;
    this.floatLayer = floatLayer;
    this.buildSkeleton();
    this.root.addEventListener('click', (e) => this.onClick(e));
  }

  /* ------------------------------ 骨架 ------------------------------ */

  private buildSkeleton() {
    this.root.innerHTML = `
      <div id="hud" class="hidden"></div>
      <div class="toasts" id="toasts"></div>
      <div id="overlay" class="hidden"></div>`;
    this.hud = this.root.querySelector('#hud') as HTMLElement;
    this.overlay = this.root.querySelector('#overlay') as HTMLElement;
    this.toasts = this.root.querySelector('#toasts') as HTMLElement;
  }

  private setHTML(el: HTMLElement, key: string, html: string) {
    if (this.cache.get(key) === html) return;
    this.cache.set(key, html);
    el.innerHTML = html;
  }

  /* ------------------------------ 事件 ------------------------------ */

  private onClick(e: Event) {
    const t = (e.target as HTMLElement).closest('[data-act]') as HTMLElement | null;
    if (!t) return;
    const act = t.dataset.act!;
    const arg = t.dataset.arg ?? '';
    const arg2 = t.dataset.arg2 ?? '';
    const a = this.act;
    switch (act) {
      case 'start': a.start(this.menuDifficulty, this.menuMode, this.menuLoadout); break;
      case 'continue': a.continueRun(); break;
      case 'diff': this.menuDifficulty = arg as Difficulty; this.showMenu(this.lastSave!); break;
      case 'mode': this.menuMode = arg as GameMode; this.showMenu(this.lastSave!); break;
      case 'loadout': this.menuLoadout = arg || null; this.showMenu(this.lastSave!); break;
      case 'settings': a.openSettings(); break;
      case 'research': a.openResearch(); break;
      case 'challenges': a.openChallenges(); break;
      case 'help': a.openHelp(); break;
      case 'closeOverlay': a.closeOverlay(); break;
      case 'build': a.build(Number(arg), arg2 as TowerId); break;
      case 'pickBuild': this.selBuild = arg as TowerId; if (this.selSlot != null) a.previewBuild(this.selSlot, arg as TowerId); this.refreshPanel(); break;
      case 'resetBuild': this.selBuild = null; if (this.selSlot != null) a.previewBuild(this.selSlot, null); this.refreshPanel(); break;
      case 'upgrade': a.upgrade(Number(arg), arg2 ? (arg2 as BranchId) : undefined); break;
      case 'pickBranch': this.selBranch = arg as BranchId; this.refreshPanel(); break;
      case 'sell': a.sell(Number(arg)); break;
      case 'prio': a.setPriority(Number(arg), arg2 as TargetPriority); break;
      case 'closePanel': this.select(null); break;
      case 'togglePanel': this.panelCollapsed = !this.panelCollapsed; this.refreshPanel(); break;
      case 'startWave': a.startWave(); break;
      case 'speed': a.toggleSpeed(); break;
      case 'pause': a.pause(); break;
      case 'resume': a.resume(); break;
      case 'restart': a.restart(); break;
      case 'toMenu': a.toMenu(); break;
      case 'skill': a.skill(arg as SkillId); break;
      case 'confirmSkill': a.confirmSkill(); break;
      case 'cancelSkill': a.cancelSkill(); break;
      case 'perk': a.choosePerk(arg); break;
      case 'toggleWave': this.waveCollapsed = !this.waveCollapsed; this.cache.delete('wave'); break;
      case 'buy': a.buyResearch(arg); break;
      case 'set': a.setSetting(arg as keyof Settings, (t.dataset.val ?? '') as any); break;
      case 'resetSave': a.confirmReset(); break;
      case 'doReset': a.resetSave(); break;
      case 'replayTutor': a.replayTutorial(); break;
      case 'skipTutor': a.skipTutorial(); break;
      case 'resetCam': a.resetCamera(); break;
    }
  }

  /* ------------------------------ 菜单 ------------------------------ */

  private lastSave: SaveData | null = null;

  showLoading(text = '正在生成海岛…') {
    this.hud.classList.add('hidden');
    this.overlay.classList.remove('hidden');
    this.clearOverlay();
    const loadingHTML = `<div class="screen solid" id="screen-loading"><div class="logo"><h1>潮汐前线</h1><div class="sub">海岸堡垒</div></div><div class="bar"><i></i></div><div class="muted">${esc(text)}</div></div>`;
    this.overlayStack.push('loading');
    this.overlayHTML.push(loadingHTML);
    this.overlay.innerHTML = loadingHTML;
  }

  showMenu(save: SaveData, notice?: string) {
    this.lastSave = save;
    this.hud.classList.add('hidden');
    this.overlay.classList.remove('hidden');
    this.clearOverlay();
    const endlessOk = save.records.normalCleared || save.records.hardCleared;
    if (this.menuMode === 'endless' && !endlessOk) this.menuMode = 'campaign';
    const loadoutOk = !!save.research.levels.tacLoadout;
    if (!loadoutOk) this.menuLoadout = null;
    const snap = save.snapshot;
    const r = save.records;
    const diff = DIFFICULTY[this.menuDifficulty];
    const menuHTML = `
      <div class="screen solid" id="screen-menu">
        <div class="logo">
          <h1>潮汐前线</h1>
          <div class="sub">海岸堡垒</div>
          <div class="badge">3D 沙滩塔防 · WorkBuddy + MiniMax M4 版本</div>
        </div>
        <div class="menu-card">
          ${notice ? `<div class="panel center" style="border-color:var(--coral)">${esc(notice)}</div>` : ''}
          <div class="panel" style="display:flex;flex-direction:column;gap:10px">
            <div class="row"><span class="muted" style="width:52px">难度</span>
              <div class="seg grow">
                <button data-act="diff" data-arg="normal" class="${this.menuDifficulty === 'normal' ? 'on' : ''}">普通</button>
                <button data-act="diff" data-arg="hard" class="${this.menuDifficulty === 'hard' ? 'on' : ''}">困难</button>
              </div>
            </div>
            <div class="muted" style="font-size:12px;margin-top:-6px">${esc(diff.desc)}</div>
            <div class="row"><span class="muted" style="width:52px">模式</span>
              <div class="seg grow">
                <button data-act="mode" data-arg="campaign" class="${this.menuMode === 'campaign' ? 'on' : ''}">20 波战役</button>
                <button data-act="mode" data-arg="endless" class="${this.menuMode === 'endless' ? 'on' : ''} ${endlessOk ? '' : 'disabled'}" ${endlessOk ? '' : 'disabled'}>无尽${endlessOk ? '' : '（通关解锁）'}</button>
              </div>
            </div>
            ${loadoutOk ? `<div class="row"><span class="muted" style="width:52px">配置</span>
              <div class="seg grow">
                ${LOADOUTS.map((l) => `<button data-act="loadout" data-arg="${l.id}" class="${this.menuLoadout === l.id ? 'on' : ''}">${esc(l.name)}</button>`).join('')}
              </div></div>
              <div class="muted" style="font-size:12px;margin-top:-6px">${esc(LOADOUTS.find((l) => l.id === this.menuLoadout)?.desc ?? '未选择配置：不加成')}</div>` : ''}
            <button class="btn primary big" data-act="start">开始作战</button>
            ${snap ? `<button class="btn" data-act="continue">继续作战 · ${snap.mode === 'endless' ? '无尽' : '战役'}第 ${snap.wave + 1} 波（${snap.difficulty === 'hard' ? '困难' : '普通'}）</button>` : ''}
          </div>
          <div class="menu-grid">
            <button class="btn" data-act="research">研究成长</button>
            <button class="btn" data-act="challenges">挑战目标</button>
            <button class="btn" data-act="help">帮助 / 图鉴</button>
            <button class="btn" data-act="settings">设置</button>
          </div>
          <div class="panel records">
            <div>研究点<b>${save.research.points}</b></div>
            <div>无尽最高<b>${r.endlessBestWave || '—'}</b></div>
            <div>最佳分数<b>${Math.max(r.bestScore.normal, r.bestScore.hard, r.bestScore.endless) || '—'}</b></div>
            <div>通关<b>${r.hardCleared ? '困难' : r.normalCleared ? '普通' : '未通关'}</b></div>
          </div>
        </div>
      </div>`;
    this.overlayStack.push('menu');
    this.overlayHTML.push(menuHTML);
    this.overlay.innerHTML = menuHTML;
  }

  /* ------------------------------ HUD ------------------------------ */

  showHud() {
    this.overlay.classList.add('hidden');
    this.overlay.innerHTML = '';
    this.clearOverlay();
    this.hud.classList.remove('hidden');
    this.hud.innerHTML = `
      <div class="hud-top">
        <div class="stat-group">
          <div class="stat hp"><span class="ico">🛡</span><div class="bar-wrap"><i id="hp-bar"></i></div><span id="hp-txt">100</span></div>
          <div class="stat"><span class="ico">📦</span><span id="supply">0</span></div>
          <div class="stat"><span class="ico">🌊</span><span id="wave-txt">1/20</span></div>
          <div class="stat"><span class="ico">👾</span><span id="enemy-txt">0</span></div>
          <div class="stat" id="tide-chip"><span id="tide-txt">涨潮</span></div>
        </div>
        <div class="hud-btns">
          <button class="icon-btn" data-act="resetCam" title="复位镜头">⌖</button>
          <button class="icon-btn" id="btn-speed" data-act="speed">1×</button>
          <button class="icon-btn" data-act="pause">⏸</button>
        </div>
      </div>
      <div class="wave-panel" id="wave-panel"></div>
      <div class="boss-bar hidden" id="boss-bar">
        <div class="name"><span id="boss-name"></span><span id="boss-hp"></span></div>
        <div class="bar-wrap"><i id="boss-fill"></i></div>
        <div class="state" id="boss-state"></div>
      </div>
      <div class="tutor hidden" id="tutor"></div>
      <div class="aim-bar hidden" id="aim-bar"></div>
      <div class="side-panel hidden" id="side-panel"></div>
      <div class="hud-bottom">
        <div class="skills" id="skills"></div>
        <button class="btn primary start-wave" id="btn-start" data-act="startWave">开始进攻</button>
      </div>`;
    this.cache.clear();
    this.selSlot = null; this.selTowerId = null; this.selBuild = null; this.selBranch = null;
    this.aiming = null; this.aimPoint = null;
  }

  private el(id: string) { return this.hud.querySelector('#' + id) as HTMLElement; }

  updateHud(w: World, speed: number) {
    const hpRatio = w.baseHp / w.baseHpMax;
    const bar = this.el('hp-bar');
    bar.style.width = `${Math.max(0, hpRatio * 100).toFixed(1)}%`;
    bar.className = hpRatio < 0.3 ? 'crit' : hpRatio < 0.6 ? 'warn' : '';
    this.setText('hp-txt', `${Math.ceil(w.baseHp)}${w.baseShield > 0 ? ` +${Math.ceil(w.baseShield)}` : ''}`);
    this.setText('supply', String(Math.floor(w.supply)));
    const total = w.totalWaves;
    this.setText('wave-txt', w.opts.mode === 'endless' ? `第 ${Math.max(1, w.wave)} 波` : `${Math.max(1, w.wave)}/${total}`);
    this.setText('enemy-txt', String(w.remainingEnemies()));
    this.setText('tide-txt', w.tide === 'low' ? '退潮' : '涨潮');
    const chip = this.el('tide-chip');
    chip.className = 'stat ' + (w.tide === 'low' ? 'tide-low' : '');
    const sp = this.el('btn-speed');
    this.setText('btn-speed', speed + '×');
    sp.classList.toggle('on', speed > 1);

    // 开波按钮
    const btn = this.el('btn-start');
    if (w.phase === 'prep') {
      btn.classList.remove('hidden');
      const bonus = isFinite(w.prepTimer) && w.prepTimer > 0.5 ? Math.min(90, Math.ceil(w.prepTimer * 3)) : 0;
      this.setHTML(btn, 'start', `<span>开始进攻${bonus > 0 ? `<span class="sub">提前开波 +${bonus} 补给 · ${Math.ceil(w.prepTimer)}s</span>` : '<span class="sub">第 1 波</span>'}</span>`);
    } else {
      btn.classList.add('hidden');
    }

    // 技能
    const sk = this.el('skills');
    this.setHTML(sk, 'skills', SKILL_ORDER.map((id) => {
      const s = w.skills.find((x) => x.id === id)!;
      const ready = s.cd <= 0;
      const aiming = this.aiming === id;
      return `<button class="skill ${ready ? 'ready' : ''} ${aiming ? 'aiming' : ''}" data-act="skill" data-arg="${id}" title="${esc(SKILLS[id].desc)}">
        <span class="ico">${SKILLS[id].icon}</span><span>${SKILLS[id].name}</span>
        ${ready ? '' : `<span class="cd">${Math.ceil(s.cd)}</span>`}
      </button>`;
    }).join(''));

    this.updateWavePanel(w);
    this.updateBoss(w);
    this.updateAimBar();
  }

  private setText(id: string, v: string) {
    if (this.cache.get(id) === v) return;
    this.cache.set(id, v);
    const el = this.el(id);
    if (el) el.textContent = v;
  }

  private updateWavePanel(w: World) {
    const panel = this.el('wave-panel');
    if (w.phase === 'combat') {
      const info = w.nextWaveInfo();
      const html = `<div class="head" data-act="toggleWave"><b>本波进行中</b><span class="muted">${this.waveCollapsed ? '展开 ▸' : '收起 ▾'}</span></div>
        <div class="body"><div class="muted">剩余敌人 ${w.remainingEnemies()} · 下一波：${info.items.map((i) => `${ENEMIES[i.type].name}×${i.count}`).join('、')}</div></div>`;
      this.setHTML(panel, 'wave', html);
      panel.classList.toggle('collapsed', this.waveCollapsed);
      return;
    }
    if (w.phase !== 'prep') { panel.classList.add('hidden'); return; }
    panel.classList.remove('hidden');
    const info = w.nextWaveInfo();
    const rows = info.items.map((it) => {
      const d = ENEMIES[it.type];
      const lanes = it.lanes.map((l) => LANE_NAME[l]).join('/');
      return `<div class="enemy-row"><span class="enemy-dot" style="background:${hex(d.color)}"></span>
        <b>${esc(d.name)}${it.elite ? ' <span class="tag" style="background:rgba(255,210,74,.2);color:#ffd24a">精英</span>' : ''}</b>
        <span class="muted">×${it.count}</span><span class="muted" style="margin-left:auto">${lanes}</span></div>
        <div class="wave-tip">${esc(d.threat)}</div>`;
    }).join('');
    const html = `
      <div class="head" data-act="toggleWave">
        <b>第 ${info.wave} 波情报 ${info.boss ? '<span class="chip boss">Boss</span>' : ''}</b>
        <span class="muted">${this.waveCollapsed ? '展开 ▸' : '收起 ▾'}</span>
      </div>
      <div class="body">
        <div class="tide-alert ${info.tide === 'low' ? '' : 'high'}">${info.tideChanges ? '⚠ 潮汐变化 · ' : ''}${esc(tideText(info.tide))}</div>
        ${rows}
        <div class="wave-tip">${esc(info.tip)}</div>
        <div class="muted">通关奖励 +${info.reward} 补给</div>
      </div>`;
    this.setHTML(panel, 'wave', html);
    panel.classList.toggle('collapsed', this.waveCollapsed);
  }

  private updateBoss(w: World) {
    const bar = this.el('boss-bar');
    const b = w.boss && !w.boss.dead && !w.boss.reached ? w.boss : null;
    if (!b) { bar.classList.add('hidden'); return; }
    bar.classList.remove('hidden');
    this.setText('boss-name', b.def.name + (b.shield > 0 ? ' · 护盾' : ''));
    this.setText('boss-hp', `${fmt(Math.max(0, b.hp))} / ${fmt(b.hpMax)}`);
    (this.el('boss-fill') as HTMLElement).style.width = `${Math.max(0, (b.hp / b.hpMax) * 100).toFixed(1)}%`;
    let state = '';
    if (b.type === 'bossCrab') state = b.bossState === 'exposed' ? '弱点暴露：伤害 +100%' : '缩壳：伤害 -72%';
    else if (b.type === 'bossManta') state = `护盾无人机：${w.enemies.filter((e) => e.escortOf === b.id).length} 架`;
    else state = `阶段 ${b.bossPhase}/3` + (b.bossState === 'chargeWarn' ? ' · 蓄力冲锋！' : b.bossState === 'charging' ? ' · 冲锋中' : '');
    this.setText('boss-state', state);
  }

  /* ------------------------------ 选中 / 面板 ------------------------------ */

  select(slot: number | null, w?: World) {
    this.selSlot = slot;
    this.selBuild = null;
    this.selBranch = null;
    this.panelCollapsed = false;
    if (slot == null) {
      this.selTowerId = null;
      this.act.previewBuild(null, null);
      this.act.selectSlot(null);
    } else {
      const t = w?.towerAtSlot(slot);
      this.selTowerId = t ? t.id : null;
      this.act.selectSlot(slot);
      if (!t) this.act.previewBuild(slot, null);
    }
    this.refreshPanel(w);
  }

  get selectedSlot() { return this.selSlot; }

  /** 选中塔后调用，用于在面板显示最新数据。 */
  refreshPanel(w?: World) {
    const panel = this.el('side-panel');
    if (!panel) return;
    const world = w || this.lastWorld;
    if (!world || this.selSlot == null) { panel.classList.add('hidden'); return; }
    panel.classList.remove('hidden');
    panel.classList.toggle('collapsed', this.panelCollapsed);
    const t = world.towerAtSlot(this.selSlot);
    // 竖屏：选定炮塔种类后收起选择网格，把地图和射程预览露出来
    panel.classList.toggle('picked', !t && !!this.selBuild);
    if (!t) {
      panel.innerHTML = this.buildPanelHTML(world, this.selSlot);
    } else {
      this.selTowerId = t.id;
      panel.innerHTML = this.towerPanelHTML(world, t);
    }
  }

  private lastWorld: World | null = null;
  setWorld(w: World) { this.lastWorld = w; }

  private buildPanelHTML(w: World, slot: number): string {
    const sd = SLOTS.find((s) => s.id === slot)!;
    const sel = this.selBuild;
    const cards = TOWER_ORDER.map((id) => {
      const d = TOWERS[id];
      const poor = w.supply < d.cost;
      return `<button class="build-card ${sel === id ? 'on' : ''} ${poor ? 'poor' : ''}" data-act="pickBuild" data-arg="${id}">
        <span class="n"><span class="dot" style="background:${d.cssColor}"></span>${esc(d.name)}</span>
        <span class="r">${esc(d.role)}</span>
        <span class="c">📦 ${d.cost}</span>
      </button>`;
    }).join('');
    let detail = '';
    if (sel) {
      const d = TOWERS[sel];
      const st = d.levels[0];
      const range = st.range * (sd.elevated ? 1.12 : 1);
      const target = d.target === 'both' ? '地面 + 空中' : d.target === 'ground' ? '仅地面' : '仅空中';
      const can = w.supply >= d.cost;
      detail = `
        <div class="panel" style="margin-top:10px;background:rgba(255,255,255,.04)">
          <div class="row"><b>${esc(d.name)}</b><span class="chip">${target}</span><span class="chip">射程 ${range.toFixed(1)}</span></div>
          <div class="muted" style="font-size:12px;margin:4px 0">${esc(d.desc)}</div>
          <div style="font-size:12px;color:#c9f6ff">用途：${esc(d.use)}</div>
          <div class="stat-grid">
            <div><span>伤害</span> <b>${st.dmg || '—'}</b></div>
            <div><span>攻击间隔</span> <b>${st.dmg ? st.interval + 's' : '—'}</b></div>
            <div><span>溅射</span> <b>${st.splash ? st.splash + 'm' : '—'}</b></div>
            <div><span>减速</span> <b>${st.slow ? Math.round(st.slow * 100) + '%' : '—'}</b></div>
          </div>
          <div class="row" style="margin-top:8px">
            <button class="btn primary grow" data-act="build" data-arg="${slot}" data-arg2="${sel}" ${can ? '' : 'disabled'}>建造 · 📦${d.cost}</button>
            <button class="btn ghost" data-act="resetBuild">重选</button>
            <button class="btn ghost" data-act="closePanel">取消</button>
          </div>
          ${can ? '' : `<div class="bad" style="font-size:12px;margin-top:4px">补给不足，还差 ${d.cost - Math.floor(w.supply)}</div>`}
        </div>`;
    }
    return `
      <div class="head">
        <div class="title"><span class="dot" style="background:var(--coral)"></span>建造 · ${esc(sd.name)}</div>
        <div class="row">
          <button class="btn small ghost sheet-toggle" data-act="togglePanel">${this.panelCollapsed ? '展开' : '收起'}</button>
          <button class="btn small ghost" data-act="closePanel">✕</button>
        </div>
      </div>
      <div class="panel-body">
        <div class="muted slot-note" style="font-size:12px;margin-bottom:8px">${esc(sd.note)}</div>
        <div class="build-grid">${cards}</div>
        ${detail || '<div class="muted center" style="margin-top:8px;font-size:12px">选择一种炮塔查看射程与用途</div>'}
      </div>`;
  }

  private towerPanelHTML(w: World, t: TowerInst): string {
    const d = TOWERS[t.type];
    const st = w.statsOf(t);
    const range = w.rangeOf(t, st);
    const target = d.target === 'both' ? '地面 + 空中' : d.target === 'ground' ? '仅地面' : '仅空中';
    const branch = t.branch ? d.branches[t.branch] : null;
    const stars = '★'.repeat(t.level) + '☆'.repeat(5 - t.level);
    const effInterval = st.dmg ? (st.interval / (t.rateMult * (t.type === 'rail' ? 1 / w.mods.railHaste : 1))).toFixed(2) + 's' : '—';
    const effDmg = st.dmg ? Math.round(st.dmg * t.dmgMult * w.mods.towerDmg) : 0;
    const special: string[] = [];
    if (st.splash) special.push(`溅射 ${st.splash}m`);
    if (st.slow) special.push(`减速 ${Math.round(st.slow * 100)}%`);
    if (st.freezeEvery) special.push(`每 ${st.freezeEvery} 击冻结`);
    if (st.chain) special.push(`连锁 ${st.chain}`);
    if (st.multi) special.push(`多目标 ${st.multi}`);
    if (st.pierce) special.push(`穿甲 ${Math.round(st.pierce * 100)}%`);
    if (st.line) special.push('直线贯穿');
    if (st.burnDps) special.push(`燃烧 ${st.burnDps}/s`);
    if (st.stunDur) special.push(`眩晕 ${st.stunDur}s`);
    if (st.auraRate) special.push(`攻速 +${Math.round(st.auraRate * 100)}%`);
    if (st.markAmt) special.push(`标记 +${Math.round(st.markAmt * 100)}%`);
    if (t.rateMult > 1.001) special.push(`<span class="good">支援攻速 +${Math.round((t.rateMult - 1) * 100)}%</span>`);
    if (t.rangeMult > 1.001) special.push(`<span class="good">支援射程 +${Math.round((t.rangeMult - 1) * 100)}%</span>`);
    if (t.dmgMult > 1.001) special.push(`<span class="good">支援伤害 +${Math.round((t.dmgMult - 1) * 100)}%</span>`);
    if (t.jam > 0) special.push(`<span class="bad">被干扰 ${t.jam.toFixed(1)}s</span>`);

    let upgrade = '';
    const cost = w.upgradeCost(t, this.selBranch || undefined);
    if (t.level < 3) {
      const next = d.levels[t.level];
      const diff = (a: number, b: number, unit = '', digits = 0) => (b > a ? `<span class="up-arrow">▲${(b - a).toFixed(digits)}${unit}</span>` : '');
      upgrade = `
        <div class="panel" style="background:rgba(255,255,255,.04);margin-top:8px">
          <div class="muted" style="font-size:12px">升级到 ${t.level + 1} 级：伤害 ${st.dmg}→${next.dmg} ${diff(st.dmg, next.dmg)}，射程 ${st.range}→${next.range} ${diff(st.range, next.range, '', 1)}</div>
          <button class="btn primary" style="width:100%;margin-top:8px" data-act="upgrade" data-arg="${t.id}" ${w.supply >= (cost ?? 0) ? '' : 'disabled'}>升级 · 📦${cost}</button>
          ${w.supply >= (cost ?? 0) ? '' : `<div class="bad" style="font-size:12px;margin-top:4px">补给不足，还差 ${(cost ?? 0) - Math.floor(w.supply)}</div>`}
        </div>`;
    } else if (t.level === 3) {
      const cards = (['A', 'B'] as BranchId[]).map((b) => {
        const bd = d.branches[b];
        return `<button class="branch-card ${this.selBranch === b ? 'on' : ''}" data-act="pickBranch" data-arg="${b}">
          <div class="t">${esc(bd.name)}</div>
          <div class="d">${esc(bd.desc)}</div>
          <div class="g">4 级：${esc(bd.gain4)}</div>
          <div class="g">5 级：${esc(bd.gain5)}</div>
          <div class="gold" style="margin-top:4px">📦 ${bd.cost4}</div>
        </button>`;
      }).join('');
      const sel = this.selBranch;
      const c = sel ? d.branches[sel].cost4 : 0;
      upgrade = `
        <div style="margin-top:8px">
          <div class="muted" style="font-size:12px;margin-bottom:6px">选择专精（互斥，升级后不可更改）：</div>
          <div class="branch-grid">${cards}</div>
          ${sel ? `<button class="btn primary" style="width:100%;margin-top:8px" data-act="upgrade" data-arg="${t.id}" data-arg2="${sel}" ${w.supply >= c ? '' : 'disabled'}>专精：${esc(d.branches[sel].name)} · 📦${c}</button>
          ${w.supply >= c ? '' : `<div class="bad" style="font-size:12px;margin-top:4px">补给不足，还差 ${c - Math.floor(w.supply)}</div>`}` : ''}
        </div>`;
    } else if (t.level === 4 && branch) {
      upgrade = `
        <div class="panel" style="background:rgba(255,255,255,.04);margin-top:8px">
          <div class="muted" style="font-size:12px">5 级：${esc(branch.gain5)}</div>
          <button class="btn primary" style="width:100%;margin-top:8px" data-act="upgrade" data-arg="${t.id}" ${w.supply >= (cost ?? 0) ? '' : 'disabled'}>升级 · 📦${cost}</button>
          ${w.supply >= (cost ?? 0) ? '' : `<div class="bad" style="font-size:12px;margin-top:4px">补给不足，还差 ${(cost ?? 0) - Math.floor(w.supply)}</div>`}
        </div>`;
    } else if (branch) {
      upgrade = `<div class="panel" style="background:rgba(255,255,255,.04);margin-top:8px"><div class="good" style="font-size:12px">已满级 · ${esc(branch.gain5)}</div></div>`;
    }

    const refund = w.sellRefund(t);
    return `
      <div class="head">
        <div class="title"><span class="dot" style="background:${d.cssColor}"></span>${esc(d.name)}
          <span class="gold">${stars}</span>${branch ? `<span class="chip">${esc(branch.name)}</span>` : ''}</div>
        <div class="row">
          <button class="btn small ghost sheet-toggle" data-act="togglePanel">${this.panelCollapsed ? '展开' : '收起'}</button>
          <button class="btn small ghost" data-act="closePanel">✕</button>
        </div>
      </div>
      <div class="panel-body">
        <div class="muted" style="font-size:12px">${esc(d.role)} · ${target}</div>
        <div class="stat-grid">
          <div><span>等级</span> <b>${t.level} / 5</b></div>
          <div><span>射程</span> <b>${range.toFixed(1)}</b></div>
          <div><span>伤害</span> <b>${st.dmg ? effDmg : '—'}</b></div>
          <div><span>攻击间隔</span> <b>${effInterval}</b></div>
          <div><span>击杀</span> <b>${t.kills}</b></div>
          <div><span>总伤害</span> <b>${fmt(t.damageDone)}</b></div>
        </div>
        ${special.length ? `<div class="row wrap" style="gap:4px;margin-bottom:4px">${special.map((s) => `<span class="chip">${s}</span>`).join('')}</div>` : ''}
        ${t.type !== 'radar' ? `<div class="muted" style="font-size:12px;margin:6px 0 4px">目标优先级</div>
        <div class="prio">${(['first', 'strong', 'fast', 'air'] as TargetPriority[]).map((p) => `<button class="${t.priority === p ? 'on' : ''}" data-act="prio" data-arg="${t.id}" data-arg2="${p}">${PRIORITY_LABEL[p]}</button>`).join('')}</div>` : ''}
        ${upgrade}
        <div class="row" style="margin-top:10px">
          <button class="btn danger grow" data-act="sell" data-arg="${t.id}">出售 · 返还 📦${refund}</button>
        </div>
        <div class="muted" style="font-size:11px;margin-top:4px">总投入 📦${t.invested}，返还比例 ${Math.round((refund / Math.max(1, t.invested)) * 100)}%</div>
      </div>`;
  }

  /* ------------------------------ 技能瞄准 ------------------------------ */

  setAiming(id: SkillId | null, point: { x: number; z: number } | null) {
    this.aiming = id;
    this.aimPoint = point;
    this.updateAimBar();
  }

  get aimingSkill() { return this.aiming; }
  get aimPointNow() { return this.aimPoint; }

  private updateAimBar() {
    const bar = this.el('aim-bar');
    if (!bar) return;
    if (!this.aiming) { bar.classList.add('hidden'); return; }
    const d = SKILLS[this.aiming];
    bar.classList.remove('hidden');
    if (!d.targeted) {
      this.setHTML(bar, 'aim', `<span>${d.icon} ${esc(d.name)}：${esc(d.desc)}</span>
        <button class="btn primary small" data-act="confirmSkill">确认</button>
        <button class="btn ghost small" data-act="cancelSkill">取消</button>`);
      return;
    }
    this.setHTML(bar, 'aim', this.aimPoint
      ? `<span>${d.icon} ${esc(d.name)} · 范围 ${(d.radius * (this.aiming === 'freeze' ? 1 : 1)).toFixed(1)}m</span>
         <button class="btn primary small" data-act="confirmSkill">确认释放</button>
         <button class="btn ghost small" data-act="cancelSkill">取消</button>`
      : `<span>${d.icon} ${esc(d.name)}：点击战场选择落点</span>
         <button class="btn ghost small" data-act="cancelSkill">取消</button>`);
  }

  /* ------------------------------ 提示 ------------------------------ */

  toast(text: string, kind: 'info' | 'warn' | 'good' = 'info') {
    if (!text) return;
    const el = document.createElement('div');
    el.className = `toast ${kind}`;
    el.textContent = text;
    this.toasts.appendChild(el);
    while (this.toasts.children.length > 3) this.toasts.removeChild(this.toasts.firstChild!);
    window.setTimeout(() => el.remove(), 2600);
  }

  /* ------------------------------ 教学 ------------------------------ */

  showTutorial(step: number, text: string, total: number) {
    this.tutorStep = step;
    const el = this.el('tutor');
    if (!el) return;
    if (step < 0) { el.classList.add('hidden'); return; }
    el.classList.remove('hidden');
    el.innerHTML = `<div class="step">教学 ${step + 1} / ${total}</div>
      <div class="txt">${esc(text)}</div>
      <div class="row"><button class="btn small ghost" data-act="skipTutor">跳过教学</button></div>`;
  }

  get tutorialStep() { return this.tutorStep; }

  /* ------------------------------ 覆盖层 ------------------------------ */

  private pushOverlay(name: string, html: string, solid = false) {
    this.overlay.classList.remove('hidden');
    const full = `<div class="screen ${solid ? 'solid' : ''}" id="screen-${name}">${html}</div>`;
    // 覆盖层栈：关闭时恢复上一层
    this.overlayStack.push(name);
    this.overlayHTML.push(full);
    this.overlay.innerHTML = full;
  }

  private overlayHTML: string[] = [];

  get overlayOpen() { return this.overlayStack.length > 0; }

  closeOverlay() {
    this.overlayStack.pop();
    this.overlayHTML.pop();
    const top = this.overlayHTML[this.overlayHTML.length - 1];
    if (top) this.overlay.innerHTML = top;
    else {
      this.overlay.classList.add('hidden');
      this.overlay.innerHTML = '';
    }
  }

  private clearOverlay() {
    this.overlayStack = [];
    this.overlayHTML = [];
  }

  showPause(w: World, speed: number) {
    const lv = w.towers.map((t) => `${TOWERS[t.type].name}${t.level}`).join('、') || '尚未建造';
    this.pushOverlay('pause', `
      <div class="panel result-card">
        <h2>已暂停</h2>
        <div class="muted">第 ${Math.max(1, w.wave)} 波 · 基地 ${Math.ceil(w.baseHp)}/${w.baseHpMax} · 补给 ${Math.floor(w.supply)} · 速度 ${speed}×</div>
        <div class="muted" style="font-size:12px">当前阵地：${esc(lv)}</div>
        <button class="btn primary big" data-act="resume">继续战斗</button>
        <div class="menu-grid">
          <button class="btn" data-act="settings">设置</button>
          <button class="btn" data-act="help">帮助</button>
          <button class="btn" data-act="restart">重新开始</button>
          <button class="btn danger" data-act="toMenu">返回菜单</button>
        </div>
      </div>`);
  }

  showPerk(options: string[], w: World) {
    const cards = options.map((id) => {
      const p = PERKS.find((x) => x.id === id)!;
      const have = w.perks[id] || 0;
      return `<button class="perk-card" data-act="perk" data-arg="${id}">
        <span class="ico">${p.icon}</span>
        <span class="n">${esc(p.name)}</span>
        <span class="d">${esc(p.desc)}</span>
        <span class="lv">${have > 0 ? `已有 ${have} 级 → ${have + 1} 级` : '新强化'}${p.max > 1 ? `（上限 ${p.max}）` : ''}</span>
      </button>`;
    }).join('');
    this.pushOverlay('perk', `
      <h2>战术强化 · 三选一</h2>
      <div class="muted center">战斗已暂停。选择一项强化，效果立即生效。</div>
      <div class="perk-grid">${cards}</div>`);
  }

  showResult(r: ResultInfo) {
    this.lastResult = r;
    const mm = Math.floor(r.time / 60), ss = Math.floor(r.time % 60);
    const title = r.victory ? '海岸守住了！' : '基地失守';
    const rows = [
      ['到达波次', r.mode === 'endless' ? `第 ${r.wave} 波` : `${r.wave} / 20`],
      ['得分', String(r.score)],
      ['用时', `${mm} 分 ${ss} 秒`],
      ['击杀', String(r.stats.kills)],
      ['碎裂次数', String(r.stats.shatters)],
      ['提前开波', String(r.stats.earlyCalls)],
      ['建造炮塔', String(r.stats.towersBuilt)],
      ['剩余补给', String(Math.floor(r.supply))]
    ].map(([k, v]) => `<div>${k}<b>${v}</b></div>`).join('');
    this.pushOverlay('result', `
      <div class="panel result-card">
        <h1 style="font-size:28px" class="${r.victory ? 'good' : 'bad'}">${title}</h1>
        <div class="muted center">${r.mode === 'endless' ? '无尽模式' : '战役'} · ${r.difficulty === 'hard' ? '困难' : '普通'}难度</div>
        <div class="result-stats">${rows}</div>
        <div>
          <div class="reward-line"><span>本局研究点</span><b class="gold">+${r.research}</b></div>
          ${r.firstClear > 0 ? `<div class="reward-line"><span>首次通关奖励</span><b class="gold">+${r.firstClear}</b></div>` : ''}
          ${r.challenges.map((c) => `<div class="reward-line"><span>挑战「${esc(c.name)}」</span><b class="gold">+${c.reward}</b></div>`).join('')}
        </div>
        <div class="menu-grid">
          <button class="btn primary" data-act="research">研究成长</button>
          <button class="btn primary" data-act="restart">再来一局</button>
          <button class="btn" data-act="help">帮助</button>
          <button class="btn" data-act="toMenu">返回菜单</button>
        </div>
      </div>`, true);
  }

  showSettings(s: Settings, inGame: boolean) {
    const slider = (k: keyof Settings, label: string) => `
      <div class="set-row"><label>${label}</label>
        <input type="range" min="0" max="1" step="0.05" value="${s[k]}" data-act="set" data-arg="${k}" data-val="${s[k]}" oninput="this.dataset.val=this.value">
        <b style="width:40px;text-align:right">${Math.round(Number(s[k]) * 100)}</b>
      </div>`;
    this.pushOverlay('settings', `
      <div class="panel result-card">
        <h2>设置</h2>
        ${slider('master', '总音量')}
        ${slider('music', '音乐')}
        ${slider('sfx', '音效')}
        <div class="set-row"><label>画质</label>
          <div class="seg grow">
            ${(['low', 'medium', 'high'] as const).map((q) => `<button data-act="set" data-arg="quality" data-val="${q}" class="${s.quality === q ? 'on' : ''}">${{ low: '低', medium: '中', high: '高' }[q]}</button>`).join('')}
          </div>
        </div>
        <div class="set-row"><label>特效强度</label>
          <div class="seg grow">
            ${[[0.5, '精简'], [1, '标准'], [1.4, '华丽']].map(([v, n]) => `<button data-act="set" data-arg="fxLevel" data-val="${v}" class="${Math.abs(s.fxLevel - Number(v)) < 0.05 ? 'on' : ''}">${n}</button>`).join('')}
          </div>
        </div>
        <div class="set-row"><label>震屏</label><div class="switch ${s.shake ? 'on' : ''}" data-act="set" data-arg="shake" data-val="${!s.shake}"></div></div>
        <div class="set-row"><label>伤害数字</label><div class="switch ${s.damageNumbers ? 'on' : ''}" data-act="set" data-arg="damageNumbers" data-val="${!s.damageNumbers}"></div></div>
        <div class="row">
          <button class="btn primary grow" data-act="closeOverlay">完成</button>
        </div>
        ${inGame ? '' : `<div class="row"><button class="btn danger grow" data-act="resetSave">重置全部存档</button></div>`}
      </div>`);
  }

  showConfirmReset() {
    this.pushOverlay('confirm', `
      <div class="panel result-card">
        <h2 class="bad">重置存档？</h2>
        <div class="muted">将清除研究等级、研究点、通关记录、挑战进度与战役快照，且无法恢复。</div>
        <div class="row">
          <button class="btn danger grow" data-act="doReset">确认重置</button>
          <button class="btn primary grow" data-act="closeOverlay">取消</button>
        </div>
      </div>`);
  }

  showResearch(save: SaveData) {
    const branches: ResearchBranch[] = ['eco', 'def', 'tac'];
    const html = branches.map((b) => {
      const nodes = RESEARCH.filter((n) => n.branch === b).map((n) => {
        const lv = save.research.levels[n.id] || 0;
        const maxed = lv >= n.max;
        const cost = maxed ? 0 : n.costs[lv];
        const reqOk = !n.req || (save.research.levels[n.req.id] || 0) >= n.req.level;
        const reqText = n.req && !reqOk ? `<div class="req">前置：${esc(RESEARCH.find((x) => x.id === n.req!.id)!.name)} ${n.req.level} 级</div>` : '';
        const can = !maxed && reqOk && save.research.points >= cost;
        return `<div class="node">
          <div class="t">${esc(n.name)} <span class="lv">Lv ${lv}/${n.max}</span></div>
          <div class="d">${esc(n.desc)}</div>
          <div class="lv">每级：${esc(n.perLevel)}${maxed ? '（已达上限）' : ''}</div>
          ${reqText}
          <button class="btn small ${maxed ? 'ghost' : 'primary'}" data-act="buy" data-arg="${n.id}" ${can ? '' : 'disabled'}>${maxed ? '已满级' : `升级 · ${cost} 研究点`}</button>
        </div>`;
      }).join('');
      return `<div class="branch"><h3>${BRANCH_NAME[b]}</h3><div class="node-grid">${nodes}</div></div>`;
    }).join('');
    this.pushOverlay('research', `
      <div class="research-wrap">
        <div class="row"><h2>研究成长</h2><span class="grow"></span><span class="chip">研究点 <b class="gold">${save.research.points}</b></span>
          <button class="btn small" data-act="closeOverlay">返回</button></div>
        <div class="muted" style="font-size:12px">研究点来自战役结算、首次通关与挑战目标。永久数值加成均有上限，普通难度无需强化即可通关。</div>
        ${html}
      </div>`, true);
  }

  showChallenges(save: SaveData) {
    const rows = CHALLENGES.map((c) => {
      const done = !!save.challenges[c.id];
      return `<div class="node" style="flex-direction:row;align-items:center;gap:10px">
        <div class="grow"><div class="t">${esc(c.name)} ${done ? '<span class="good">✔ 已完成</span>' : ''}</div><div class="d">${esc(c.desc)}</div></div>
        <div class="gold" style="font-weight:800">+${c.reward}</div>
      </div>`;
    }).join('');
    this.pushOverlay('challenges', `
      <div class="research-wrap" style="max-width:640px">
        <div class="row"><h2>挑战目标</h2><span class="grow"></span><button class="btn small" data-act="closeOverlay">返回</button></div>
        <div class="muted" style="font-size:12px">完成挑战可获得一次性研究点奖励。</div>
        <div style="display:flex;flex-direction:column;gap:8px">${rows}</div>
      </div>`, true);
  }

  showHelp() {
    const towers = TOWER_ORDER.map((id) => {
      const d = TOWERS[id];
      return `<div class="item"><b><span class="dot" style="background:${d.cssColor}"></span>${esc(d.name)} <span class="muted" style="font-weight:400">📦${d.cost}</span></b>
        <div class="muted">${esc(d.role)}</div><div>${esc(d.desc)}</div>
        <div style="color:#c9f6ff;margin-top:4px">A：${esc(d.branches.A.name)} — ${esc(d.branches.A.gain4)}；${esc(d.branches.A.gain5)}</div>
        <div style="color:#c9f6ff">B：${esc(d.branches.B.name)} — ${esc(d.branches.B.gain4)}；${esc(d.branches.B.gain5)}</div>
      </div>`;
    }).join('');
    const enemies = ENEMY_ORDER.map((id) => {
      const d = ENEMIES[id];
      return `<div class="item"><b><span class="dot" style="background:${hex(d.color)}"></span>${esc(d.name)}</b>
        <div class="muted">生命 ${d.hp} · 速度 ${d.speed} · 护甲 ${d.armor}${d.shield ? ` · 护盾 ${d.shield}` : ''}${d.flying ? ' · 空中' : ''}</div>
        <div>${esc(d.desc)}</div></div>`;
    }).join('');
    const bosses = (['bossCrab', 'bossManta', 'bossLeviathan'] as EnemyId[]).map((id) => {
      const d = ENEMIES[id];
      return `<div class="item"><b><span class="dot" style="background:${hex(d.color)}"></span>${esc(d.name)}</b><div>${esc(d.desc)}</div></div>`;
    }).join('');
    this.pushOverlay('help', `
      <div class="help-wrap">
        <div class="row"><h2>帮助 / 图鉴</h2><span class="grow"></span><button class="btn small" data-act="closeOverlay">返回</button></div>
        <div class="panel">
          <h3>操作</h3>
          <div>· 点击发光的<b>建造平台</b>选择位置，再选择炮塔并确认建造。</div>
          <div>· 点击已建好的炮塔：升级、选择专精、调整目标优先级或出售。</div>
          <div>· 单指拖动平移镜头，双指捏合缩放，右上角 ⌖ 复位镜头。</div>
          <div>· 技能：点击技能 → 点击战场选落点 → 确认；再次点击技能或「取消」退出。</div>
          <div>· 波次间可提前开波获得额外补给；右上角可切换 1×/2× 速度与暂停。</div>
        </div>
        <div class="panel">
          <h3>潮汐与路线</h3>
          <div>· <b>退潮</b>：西侧浅滩露出，敌人改走中央捷径（更短）。</div>
          <div>· <b>涨潮</b>：浅滩被淹没，西侧敌人绕行礁石水道（更长）。</div>
          <div>· 潮汐只在波次边界切换，情报面板会提前预告下一波的实际路线。</div>
          <div>· 炮塔都建在安全平台上，不会被潮水冲走。</div>
        </div>
        <div class="panel">
          <h3>协同</h3>
          <div>· <b>碎裂</b>：被冰霜冻结的敌人受到榴弹或磁轨重击时，追加碎裂伤害。</div>
          <div>· <b>易伤窗口</b>：电弧击破护盾后，目标在数秒内承受额外伤害。</div>
          <div>· <b>支援</b>：雷达塔为范围内炮塔提供攻速、射程与伤害加成（同类不叠加，只取最强一座）。</div>
          <div>· 控制有上限：Boss 连续被控时时长递减，并会出现短暂免疫。</div>
        </div>
        <div class="panel"><h3>防御塔</h3><div class="codex">${towers}</div></div>
        <div class="panel"><h3>敌人</h3><div class="codex">${enemies}</div></div>
        <div class="panel"><h3>Boss</h3><div class="codex">${bosses}</div></div>
        <div class="row"><button class="btn" data-act="replayTutor">重新观看教学</button><span class="grow"></span><button class="btn primary" data-act="closeOverlay">返回</button></div>
      </div>`, true);
  }

  /** 刷新当前覆盖层（研究/设置等在操作后重新渲染）。 */
  rerender(save: SaveData, settings: Settings, inGame: boolean) {
    const top = this.overlayStack[this.overlayStack.length - 1];
    if (top === 'research') this.showResearch(save);
    else if (top === 'settings') this.showSettings(settings, inGame);
    else if (top === 'challenges') this.showChallenges(save);
    else if (top === 'menu') this.showMenu(save);
  }
}

export type { Tide };
