/** 应用控制器：状态机、主循环、输入、存档、教学与结算。 */
import { World } from './game/World';
import type { Snapshot } from './game/types';
import { View } from './render/view';
import { AudioEngine } from './audio/audio';
import { UI, type ResultInfo } from './ui/ui';
import { TOWERS, type BranchId, type TowerId } from './config/towers';
import { ENEMIES, type EnemyId } from './config/enemies';
import { SLOTS, type LaneId } from './config/map';
import { CAMPAIGN_WAVES, DIFFICULTY, getWave, type Difficulty, type GameMode } from './config/waves';
import { SKILLS, type SkillId } from './config/skills';
import { CHALLENGES, FIRST_CLEAR_BONUS, RESEARCH, researchForRun } from './config/research';
import { loadSave, writeSave, clearSave, defaultSave, type SaveData, type Settings } from './core/save';
import type { TargetPriority } from './game/types';

type AppState = 'menu' | 'playing' | 'paused' | 'perk' | 'result';

const STEP = 1 / 60;
const TUTOR_STEPS = [
  '点击海岛上发光的建造平台，开始布防。',
  '选择「速射炮塔」，再点「建造」。',
  '点击右下角「开始进攻」，敌人会沿发光路线推进。',
  '战斗中点击已建好的炮塔，可以升级或调整目标优先级。',
  '点击左下角技能，再点击战场选择落点并确认。'
];

export class App {
  private view: View;
  private audio = new AudioEngine();
  private ui: UI;
  private save: SaveData;
  private world: World | null = null;
  private state: AppState = 'menu';
  private speed = 1;
  private acc = 0;
  private last = 0;
  private raf = 0;
  private lastOpts: { difficulty: Difficulty; mode: GameMode; loadout: string | null } | null = null;
  private tutor = -1;
  private tutorTimer = 0;
  private pointers = new Map<number, { x: number; y: number; sx: number; sy: number; t: number }>();
  private dragged = false;
  private pinchDist = 0;
  private lastPan: { x: number; y: number } | null = null;
  private saveNotice: string | undefined;

  constructor(private stage: HTMLElement, uiRoot: HTMLElement, floatLayer: HTMLElement) {
    const loaded = loadSave();
    this.save = loaded.data;
    if (loaded.reset) this.saveNotice = '检测到旧版本或损坏的存档，已重置成长进度（设置已保留）。';
    this.view = new View(stage, floatLayer);
    this.ui = new UI(uiRoot, floatLayer, {
      start: (d, m, l) => this.startGame(d, m, l, false),
      continueRun: () => this.continueRun(),
      toMenu: () => this.toMenu(),
      restart: () => this.restart(),
      resume: () => this.resume(),
      pause: () => this.pause(),
      build: (slot, type) => this.build(slot, type),
      upgrade: (id, branch) => this.upgrade(id, branch),
      sell: (id) => this.sell(id),
      setPriority: (id, p) => this.setPriority(id, p),
      startWave: () => this.startWave(),
      toggleSpeed: () => this.toggleSpeed(),
      skill: (id) => this.skill(id),
      confirmSkill: () => this.confirmSkill(),
      cancelSkill: () => this.cancelSkill(),
      choosePerk: (id) => this.choosePerk(id),
      previewBuild: (slot, type) => this.previewBuild(slot, type),
      selectSlot: (slot) => this.selectSlot(slot),
      openSettings: () => this.ui.showSettings(this.save.settings, this.state !== 'menu'),
      closeSettings: () => this.ui.closeOverlay(),
      openResearch: () => this.ui.showResearch(this.save),
      openChallenges: () => this.ui.showChallenges(this.save),
      openHelp: () => this.ui.showHelp(),
      closeOverlay: () => this.ui.closeOverlay(),
      buyResearch: (id) => this.buyResearch(id),
      setSetting: (k, v) => this.setSetting(k, v),
      resetSave: () => this.ui.showConfirmReset(),
      confirmReset: () => this.ui.showConfirmReset(),
      replayTutorial: () => this.replayTutorial(),
      skipTutorial: () => this.endTutorial(),
      resetCamera: () => this.view.resetCamera(),
      doReset: () => this.doResetSave()
    });
    this.applySettings();
    this.ui.showMenu(this.save, this.saveNotice);
    this.audio.setMusic('menu');
    this.bindInput();
    window.addEventListener('resize', () => this.view.resize());
    window.addEventListener('orientationchange', () => window.setTimeout(() => this.view.resize(), 250));
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        if (this.state === 'playing') this.pause();
        this.audio.suspend();
      } else {
        this.audio.resume();
        this.last = performance.now();
      }
    });
    // 首次交互后初始化音频（浏览器自动播放策略）
    const unlock = () => { this.audio.init(); };
    window.addEventListener('pointerdown', unlock, { once: true });
    window.addEventListener('keydown', unlock, { once: true });
    this.last = performance.now();
    this.raf = requestAnimationFrame((t) => this.frame(t));
  }

  /* ------------------------------ 设置 ------------------------------ */

  private applySettings() {
    const s = this.save.settings;
    this.audio.setSettings({ master: s.master, music: s.music, sfx: s.sfx });
    this.view.applyQuality(s.quality);
    this.view.setSettings({ shake: s.shake, damageNumbers: s.damageNumbers, fxLevel: s.fxLevel });
  }

  private setSetting<K extends keyof Settings>(k: K, v: any) {
    const s = this.save.settings;
    if (k === 'quality') s.quality = v;
    else if (k === 'shake' || k === 'damageNumbers') (s as any)[k] = v === 'true' || v === true;
    else if (k === 'fxLevel') s.fxLevel = Number(v);
    else (s as any)[k] = Number(v);
    this.applySettings();
    writeSave(this.save);
    this.ui.rerender(this.save, s, this.state !== 'menu');
  }

  private doResetSave() {
    const settings = this.save.settings;
    clearSave();
    this.save = defaultSave();
    this.save.settings = settings;
    writeSave(this.save);
    this.ui.closeOverlay();
    this.ui.closeOverlay();
    this.ui.showMenu(this.save, '存档已重置。');
    this.audio.setMusic('menu');
    this.state = 'menu';
    this.world = null;
    this.view.reset();
  }

  /* ------------------------------ 开局 / 结束 ------------------------------ */

  private startGame(difficulty: Difficulty, mode: GameMode, loadout: string | null, fromSnapshot: boolean) {
    this.audio.init();
    this.lastOpts = { difficulty, mode, loadout };
    const w = new World({ difficulty, mode, research: this.save.research.levels, loadout });
    if (fromSnapshot && this.save.snapshot) {
      if (!w.restore(this.save.snapshot)) {
        this.ui.toast('存档快照无法读取，已开始新战役', 'warn');
      }
    }
    this.world = w;
    this.ui.setWorld(w);
    this.view.reset();
    this.view.bind(w);
    this.bindWorldAudio(w);
    this.ui.showHud();
    this.ui.select(null, w);
    this.state = 'playing';
    this.speed = 1;
    this.acc = 0;
    this.audio.setMusic('battle');
    this.audio.intensity = 0;
    this.save.runs++;
    writeSave(this.save);
    this.view.resetCamera(true);
    if (!this.save.tutorialDone && !fromSnapshot) {
      this.tutor = 0;
      this.tutorTimer = 0;
      this.ui.showTutorial(0, TUTOR_STEPS[0], TUTOR_STEPS.length);
    } else {
      this.tutor = -1;
      this.ui.showTutorial(-1, '', 0);
    }
    const info = w.nextWaveInfo();
    this.ui.toast(`第 1 波：${info.tip}`, 'info');
  }

  private continueRun() {
    const s = this.save.snapshot;
    if (!s) return;
    this.startGame(s.difficulty, s.mode, this.save.loadout, true);
  }

  private restart() {
    if (!this.lastOpts) return;
    this.save.snapshot = null;
    writeSave(this.save);
    this.startGame(this.lastOpts.difficulty, this.lastOpts.mode, this.lastOpts.loadout, false);
  }

  private toMenu() {
    this.state = 'menu';
    this.world = null;
    this.view.reset();
    this.audio.setMusic('menu');
    this.ui.showMenu(this.save);
  }

  private pause() {
    if (this.state !== 'playing' || !this.world) return;
    this.state = 'paused';
    this.ui.showPause(this.world, this.speed);
  }

  private resume() {
    if (this.state !== 'paused') return;
    this.ui.closeOverlay();
    this.state = 'playing';
    this.last = performance.now();
  }

  /* ------------------------------ 操作 ------------------------------ */

  private build(slot: number, type: TowerId) {
    const w = this.world;
    if (!w) return;
    const t = w.build(slot, type);
    if (!t) { this.audio.error(); this.ui.toast('补给不足或位置已被占用', 'warn'); return; }
    this.view.setRangePreview(null, null);
    this.ui.select(slot, w);
    if (this.tutor === 1) this.advanceTutorial(2);
  }

  private upgrade(id: number, branch?: BranchId) {
    const w = this.world;
    if (!w) return;
    if (!w.upgrade(id, branch)) { this.audio.error(); this.ui.toast('补给不足', 'warn'); return; }
    this.ui.refreshPanel(w);
  }

  private sell(id: number) {
    const w = this.world;
    if (!w) return;
    const t = w.towers.find((x) => x.id === id);
    if (!t) return;
    w.sell(id);
    this.ui.select(null, w);
  }

  private setPriority(id: number, p: TargetPriority) {
    const w = this.world;
    if (!w) return;
    w.setPriority(id, p);
    this.audio.click();
    this.ui.refreshPanel(w);
  }

  private startWave() {
    const w = this.world;
    if (!w || w.phase !== 'prep') return;
    const early = isFinite(w.prepTimer) && w.prepTimer > 0.5;
    w.startWave(early);
    if (this.tutor === 2) this.advanceTutorial(3);
  }

  private toggleSpeed() {
    this.speed = this.speed === 1 ? 2 : 1;
    this.audio.click();
  }

  private skill(id: SkillId) {
    const w = this.world;
    if (!w) return;
    const s = w.skills.find((x) => x.id === id)!;
    if (s.cd > 0) { this.audio.error(); this.ui.toast(`${SKILLS[id].name} 冷却中（${Math.ceil(s.cd)}s）`, 'warn'); return; }
    if (this.ui.aimingSkill === id) { this.cancelSkill(); return; }
    this.ui.select(null, w);
    this.ui.setAiming(id, null);
    if (!SKILLS[id].targeted) this.ui.setAiming(id, { x: 0, z: 0 });
    this.audio.click();
  }

  private confirmSkill() {
    const w = this.world;
    const id = this.ui.aimingSkill;
    if (!w || !id) return;
    const p = this.ui.aimPointNow || { x: 0, z: 0 };
    if (w.castSkill(id, p.x, p.z)) {
      if (this.tutor === 4) this.advanceTutorial(5);
    } else {
      this.audio.error();
    }
    this.ui.setAiming(null, null);
    this.view.setRangePreview(null, null);
  }

  private cancelSkill() {
    this.ui.setAiming(null, null);
    this.view.setRangePreview(null, null);
  }

  private choosePerk(id: string) {
    const w = this.world;
    if (!w) return;
    if (w.choosePerk(id)) {
      this.ui.closeOverlay();
      this.state = 'playing';
      this.last = performance.now();
      this.audio.perk();
    }
  }

  private previewBuild(slot: number | null, type: TowerId | null) {
    if (slot == null || !type || !this.world) { this.view.setRangePreview(null, null); return; }
    const sd = SLOTS.find((s) => s.id === slot)!;
    const st = TOWERS[type].levels[0];
    this.view.setRangePreview(slot, st.range * (sd.elevated ? 1.12 : 1), TOWERS[type].color);
  }

  private selectSlot(slot: number | null) {
    const w = this.world;
    if (!w) return;
    if (slot == null) { this.view.setRangePreview(null, null); this.view.setSelectedTower(null); return; }
    const t = w.towerAtSlot(slot);
    if (t) {
      this.view.setRangePreview(slot, w.rangeOf(t), TOWERS[t.type].color);
      this.view.setSelectedTower(t.id);
      if (this.tutor === 3) this.advanceTutorial(4);
    } else {
      this.view.setSelectedTower(null);
      if (this.tutor === 0) this.advanceTutorial(1);
    }
  }

  /* ------------------------------ 教学 ------------------------------ */

  private advanceTutorial(next: number) {
    if (this.tutor < 0) return;
    if (next >= TUTOR_STEPS.length) { this.endTutorial(); return; }
    this.tutor = next;
    this.tutorTimer = 0;
    this.ui.showTutorial(next, TUTOR_STEPS[next], TUTOR_STEPS.length);
  }

  private endTutorial() {
    this.tutor = -1;
    this.ui.showTutorial(-1, '', 0);
    if (!this.save.tutorialDone) {
      this.save.tutorialDone = true;
      writeSave(this.save);
    }
  }

  private replayTutorial() {
    this.ui.closeOverlay();
    if (this.state !== 'playing') { this.ui.toast('请先开始一局游戏', 'info'); return; }
    this.tutor = 0;
    this.tutorTimer = 0;
    this.ui.showTutorial(0, TUTOR_STEPS[0], TUTOR_STEPS.length);
  }

  /* ------------------------------ 世界事件 → 声音 / 提示 ------------------------------ */

  private bindWorldAudio(w: World) {
    const a = this.audio;
    w.ev.on('shot', ({ kind }) => a.shot(kind));
    w.ev.on('hit', () => a.hit());
    w.ev.on('explosion', ({ kind }) => { if (kind === 'mortar' || kind === 'airstrike') a.explosion(kind === 'airstrike'); });
    w.ev.on('kill', ({ enemy }) => a.kill(enemy.boss || enemy.elite));
    w.ev.on('freeze', () => a.freeze());
    w.ev.on('shatter', () => a.shatter());
    w.ev.on('shieldBreak', () => a.shieldBreak());
    w.ev.on('towerBuilt', () => a.build());
    w.ev.on('towerUpgraded', () => a.upgrade());
    w.ev.on('towerSold', () => a.sell());
    w.ev.on('skillCast', ({ id }) => a.skill(id));
    w.ev.on('supply', ({ reason }) => { if (reason === 'kill') a.coin(); });
    w.ev.on('baseDamaged', () => { a.baseHit(); this.view.addShake(0.4); });
    w.ev.on('tideChange', ({ tide }) => {
      a.tide();
      this.ui.toast(tide === 'low' ? '退潮：浅滩露出，西侧敌人改走中央捷径' : '涨潮：浅滩淹没，西侧敌人绕行水道', 'warn');
    });
    w.ev.on('waveStart', ({ wave, boss }) => {
      a.waveStart();
      this.audio.intensity = 1;
      this.audio.setMusic(boss ? 'boss' : 'battle');
      if (boss) { a.bossWarn(); this.ui.toast(`Boss 来袭：${ENEMIES[boss as EnemyId].name}`, 'warn'); }
      void wave;
    });
    w.ev.on('waveEnd', ({ wave, reward }) => {
      a.waveEnd();
      this.audio.intensity = 0;
      this.audio.setMusic('battle');
      this.ui.toast(`第 ${wave} 波完成 · 补给 +${reward}`, 'good');
      // 波次结束保存快照
      this.save.snapshot = w.snapshot();
      writeSave(this.save);
      this.ui.refreshPanel(w);
    });
    w.ev.on('perkOffer', ({ options }) => {
      this.state = 'perk';
      this.ui.showPerk(options, w);
    });
    w.ev.on('bossTelegraph', ({ text }) => { if (text) this.ui.toast(text, 'warn'); });
    w.ev.on('bossPhase', ({ text }) => { this.ui.toast(text, 'warn'); a.bossWarn(); });
    w.ev.on('toast', ({ text, kind }) => this.ui.toast(text, kind));
    w.ev.on('victory', () => { a.victory(); this.finish(true); });
    w.ev.on('defeat', () => { a.defeat(); this.finish(false); });
  }

  /* ------------------------------ 结算 ------------------------------ */

  private finish(victory: boolean) {
    const w = this.world;
    if (!w) return;
    this.state = 'result';
    const diff = w.opts.difficulty;
    const mode = w.opts.mode;
    const cleared = victory && mode === 'campaign';
    const rec = this.save.records;
    const research = researchForRun(w.wave, diff, cleared);
    let firstClear = 0;
    if (cleared) {
      if (diff === 'normal' && !rec.normalCleared) { rec.normalCleared = true; firstClear = FIRST_CLEAR_BONUS.normal; }
      if (diff === 'hard' && !rec.hardCleared) { rec.hardCleared = true; firstClear = FIRST_CLEAR_BONUS.hard; }
      if (rec.bestTime == null || w.time < rec.bestTime) rec.bestTime = Math.round(w.time);
    }
    if (mode === 'endless') rec.endlessBestWave = Math.max(rec.endlessBestWave, w.wave);
    const key = mode === 'endless' ? 'endless' : diff;
    rec.bestScore[key] = Math.max(rec.bestScore[key], w.score);
    const done: { name: string; reward: number }[] = [];
    const maxLv = w.towers.filter((t) => t.level === 5).length;
    const check = (id: string, ok: boolean) => {
      if (!ok || this.save.challenges[id]) return;
      this.save.challenges[id] = true;
      const c = CHALLENGES.find((x) => x.id === id)!;
      done.push({ name: c.name, reward: c.reward });
    };
    check('noLeak', cleared && diff === 'normal' && w.stats.damageTaken === 0);
    check('speedrun', cleared && diff === 'normal' && w.time < 840);
    check('hardClear', cleared && diff === 'hard');
    check('endless30', mode === 'endless' && w.wave >= 30);
    check('earlyBird', w.stats.earlyCalls >= 10);
    check('master', cleared && maxLv >= 3);
    check('icebreaker', w.stats.shatters >= 150);
    check('rich', w.supply >= 1500);
    this.save.research.points += research + firstClear + done.reduce((s, c) => s + c.reward, 0);
    if (victory) this.save.wins++;
    this.save.snapshot = null;
    writeSave(this.save);
    const info: ResultInfo = {
      victory, mode, difficulty: diff, wave: w.wave, score: w.score, time: w.time,
      research, firstClear, challenges: done, stats: { ...w.stats }, supply: w.supply,
      towers: w.towers.length, maxLevelTowers: maxLv
    };
    window.setTimeout(() => {
      if (this.state === 'result') this.ui.showResult(info);
    }, victory ? 1400 : 900);
  }

  private buyResearch(id: string) {
    const node = RESEARCH.find((n) => n.id === id);
    if (!node) return;
    const lv = this.save.research.levels[id] || 0;
    if (lv >= node.max) return;
    if (node.req && (this.save.research.levels[node.req.id] || 0) < node.req.level) { this.audio.error(); return; }
    const cost = node.costs[lv];
    if (this.save.research.points < cost) { this.audio.error(); return; }
    this.save.research.points -= cost;
    this.save.research.levels[id] = lv + 1;
    writeSave(this.save);
    this.audio.upgrade();
    this.ui.showResearch(this.save);
  }

  /* ------------------------------ 输入 ------------------------------ */

  private bindInput() {
    const el = this.view.renderer.domElement;
    el.addEventListener('pointerdown', (e) => {
      el.setPointerCapture?.(e.pointerId);
      this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY, t: performance.now() });
      this.dragged = false;
      if (this.pointers.size === 2) {
        const [a, b] = Array.from(this.pointers.values());
        this.pinchDist = Math.hypot(a.x - b.x, a.y - b.y);
      }
      this.lastPan = { x: e.clientX, y: e.clientY };
    });
    el.addEventListener('pointermove', (e) => {
      const p = this.pointers.get(e.pointerId);
      if (!p) return;
      const prev = { x: p.x, y: p.y };
      p.x = e.clientX; p.y = e.clientY;
      if (Math.hypot(p.x - p.sx, p.y - p.sy) > 10) this.dragged = true;
      if (this.pointers.size === 1 && this.dragged) {
        this.view.pan(e.clientX - prev.x, e.clientY - prev.y);
      } else if (this.pointers.size === 2) {
        const [a, b] = Array.from(this.pointers.values());
        const d = Math.hypot(a.x - b.x, a.y - b.y);
        if (this.pinchDist > 0 && d > 0) this.view.zoomBy(this.pinchDist / d);
        this.pinchDist = d;
      }
    });
    const up = (e: PointerEvent) => {
      const p = this.pointers.get(e.pointerId);
      this.pointers.delete(e.pointerId);
      if (!p) return;
      const quick = performance.now() - p.t < 400;
      if (!this.dragged && quick && this.pointers.size === 0) this.onTap(e.clientX, e.clientY);
      this.lastPan = null;
    };
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', (e) => { this.pointers.delete(e.pointerId); });
    el.addEventListener('wheel', (e) => { e.preventDefault(); this.view.zoomBy(e.deltaY > 0 ? 1.1 : 0.9); }, { passive: false });
    el.addEventListener('contextmenu', (e) => e.preventDefault());
    // 防止页面滚动 / 缩放
    document.addEventListener('gesturestart', (e) => e.preventDefault());
    document.addEventListener('touchmove', (e) => { if ((e.target as HTMLElement).tagName === 'CANVAS') e.preventDefault(); }, { passive: false });
  }

  private onTap(x: number, y: number) {
    const w = this.world;
    if (!w || this.state !== 'playing') return;
    const aiming = this.ui.aimingSkill;
    if (aiming && SKILLS[aiming].targeted) {
      // 落点：屏幕 → 地面
      const pt = this.view.pickGround(x, y);
      if (pt) {
        this.ui.setAiming(aiming, pt);
        this.view.setRangePreviewAt(pt.x, pt.z, SKILLS[aiming].radius * (aiming === 'freeze' ? w.mods.freezeRadius : 1), SKILLS[aiming].color);
        this.audio.click();
      }
      return;
    }
    const slot = this.view.pick(x, y);
    if (slot == null) { this.ui.select(null, w); return; }
    this.audio.click();
    this.ui.select(slot, w);
    this.ui.refreshPanel(w);
  }

  /* ------------------------------ 主循环 ------------------------------ */

  private frame(now: number) {
    this.raf = requestAnimationFrame((t) => this.frame(t));
    // 逐帧录制模式：由外部调用 debugStep 推进，这里不再自动运行
    if (this.manual) return;
    this.step(Math.min(0.1, Math.max(0, (now - this.last) / 1000)));
    this.last = now;
  }

  /** 推进一帧（实时循环与逐帧录制共用）。 */
  private step(realDt: number) {
    const w = this.world;
    let simDt = 0;
    if (w && this.state === 'playing') {
      this.acc += realDt * this.speed;
      let steps = 0;
      while (this.acc >= STEP && steps < 8) {
        w.update(STEP);
        this.acc -= STEP;
        simDt += STEP;
        steps++;
      }
      if (steps >= 8) this.acc = 0;
      // 教学超时自动推进
      if (this.tutor >= 0) {
        this.tutorTimer += realDt;
        if (this.tutor === 3 && this.tutorTimer > 18) this.advanceTutorial(4);
        if (this.tutorTimer > 60) this.endTutorial();
      }
      this.ui.updateHud(w, this.speed);
      // 选中塔的射程环随增益刷新
      const slot = this.ui.selectedSlot;
      if (slot != null) {
        const t = w.towerAtSlot(slot);
        if (t) this.view.setRangePreview(slot, w.rangeOf(t), TOWERS[t.type].color);
      }
      this.view.setPanelInset(slot != null ? 360 : 0);
    }
    if (w) {
      const routes = this.routesFor(w);
      this.view.frame(w, simDt, realDt, routes);
    } else {
      this.view.idle(realDt);
    }
  }

  private manual = false;

  /** 自动化录制：停掉实时循环并逐帧推进。 */
  debugStep(dt: number) {
    this.step(dt);
  }
  setManual(v: boolean) { this.manual = v; this.last = performance.now(); }

  /**
   * 自动化录制：不渲染地快进若干秒。
   * 遇到强化选择 / 结算 / 到达指定波次时停下，交给外部脚本处理（保证 UI 状态一致）。
   */
  debugFast(seconds: number, untilWave = Infinity) {
    const w = this.world;
    if (!w) return;
    const t0 = w.time;
    let guard = 0;
    while (w.time - t0 < seconds && guard++ < 200000) {
      if (w.phase === 'perk' || w.phase === 'victory' || w.phase === 'defeat') break;
      if (w.wave >= untilWave && w.phase === 'combat') break;
      if (w.phase === 'prep') w.startWave(true);
      w.update(STEP);
    }
    this.ui.updateHud(w, this.speed);
  }

  private routesFor(w: World): { lanes: LaneId[]; tide: 'high' | 'low'; flank: boolean; dim: boolean } {
    const wave = w.phase === 'prep' ? w.wave + 1 : Math.max(1, w.wave);
    const def = getWave(w.opts.mode, wave);
    const lanes = new Set<LaneId>();
    let flank = false;
    for (const g of def.groups) {
      lanes.add(g.lane);
      if (g.type === 'raider') flank = true;
    }
    const tide = w.phase === 'prep' ? w.nextWaveInfo().tide : w.tide;
    return { lanes: Array.from(lanes), tide, flank, dim: false };
  }

  /** 调试 / 自动化测试接口。 */
  debug() {
    const self = this;
    return {
      app: self,
      get world() { return self.world; },
      get state() { return self.state; },
      get speed() { return self.speed; },
      view: self.view,
      get save() { return self.save; },
      ui: self.ui,
      audio: self.audio,
      campaignWaves: CAMPAIGN_WAVES,
      difficulty: DIFFICULTY,
      // 逐帧录制 / 自动化用的手动推进接口
      debugStep: (dt: number) => self.debugStep(dt),
      setManual: (v: boolean) => self.setManual(v),
      debugFast: (seconds: number, untilWave = Infinity) => self.debugFast(seconds, untilWave)
    };
  }
}

export type { Snapshot };
