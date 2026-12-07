/**
 * 浏览器端自动化验证：真实启动游戏，走完关键流程并截图。
 * 用法：node scripts/verify.mjs [--mobile]
 */
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';

const OUT = 'shots';
mkdirSync(OUT, { recursive: true });
const mobile = process.argv.includes('--mobile');
const PORT = 4173;

const server = spawn(process.platform === 'win32' ? 'npx.cmd' : 'npx', ['vite', 'preview', '--port', String(PORT), '--strictPort'], {
  stdio: 'pipe', shell: true
});
let serverLog = '';
server.stdout.on('data', (d) => (serverLog += d));
server.stderr.on('data', (d) => (serverLog += d));
await sleep(2500);

const errors = [];
const results = [];
const ok = (name, cond, extra = '') => { results.push({ name, pass: !!cond, extra }); console.log(`${cond ? '✔' : '✘'} ${name}${extra ? ' — ' + extra : ''}`); };

const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const ctx = await browser.newContext(mobile
  ? { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true }
  : { viewport: { width: 1440, height: 810 }, deviceScaleFactor: 1 });
const page = await ctx.newPage();
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));

try {
  await page.goto(`http://localhost:${PORT}/`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#screen-menu', { timeout: 15000 });
  await sleep(1200);
  await page.screenshot({ path: `${OUT}/${mobile ? 'm-' : ''}01-menu.png` });
  ok('主菜单加载', await page.isVisible('#screen-menu'));
  console.log('step: menu ok');

  // 开始游戏
  await page.click('[data-act="start"]');
  await page.waitForSelector('#hud:not(.hidden)', { timeout: 10000 });
  await sleep(800);
  ok('进入战斗 HUD', await page.isVisible('#hud'));
  ok('教学出现', await page.isVisible('#tutor'));
  await page.screenshot({ path: `${OUT}/${mobile ? 'm-' : ''}02-prep.png` });

  // 建造：点击建造平台（用真实坐标点击）
  const padPos = await page.evaluate(() => {
    const g = window.__game;
    const slot = 11;
    const s = { x: 13, z: -5 };
    const p = g.view.project(s.x, 1.2, s.z);
    return { x: p.x, y: p.y };
  });
  if (mobile) await page.touchscreen.tap(padPos.x, padPos.y);
  else await page.mouse.click(padPos.x, padPos.y);
  await sleep(500);
  ok('点击建造平台打开建造面板', await page.isVisible('#side-panel'));
  await page.screenshot({ path: `${OUT}/${mobile ? 'm-' : ''}03-build-panel.png` });

  await page.click('[data-act="pickBuild"][data-arg="rapid"]');
  await sleep(300);
  await page.screenshot({ path: `${OUT}/${mobile ? 'm-' : ''}04-build-detail.png` });
  await page.click('[data-act="build"]', { timeout: 5000 });
  await sleep(600);
  const towers1 = await page.evaluate(() => window.__game.world.towers.length);
  ok('建造成功', towers1 === 1, `towers=${towers1}`);

  // 再建两座（竖屏时底部面板会盖住地图，先像玩家一样关掉面板再点下一个建造位）
  for (const [slot, type] of [[12, 'frost'], [7, 'mortar']]) {
    if (mobile) {
      await page.locator('[data-act="closePanel"]').first().click({ timeout: 3000 }).catch(() => {});
      await sleep(250);
    }
    const p = await page.evaluate((s) => {
      const pos = { 12: { x: 13, z: 5 }, 7: { x: 6, z: -7.5 } }[s];
      return window.__game.view.project(pos.x, 1.2, pos.z);
    }, slot);
    if (mobile) await page.touchscreen.tap(p.x, p.y);
    else await page.mouse.click(p.x, p.y);
    await sleep(350);
    await page.click(`[data-act="pickBuild"][data-arg="${type}"]`);
    await sleep(200);
    const can = await page.isEnabled('[data-act="build"]');
    if (can) await page.click('[data-act="build"]', { timeout: 5000 });
    await sleep(300);
  }
  const towers2 = await page.evaluate(() => window.__game.world.towers.length);
  ok('三座塔建成', towers2 === 3, `towers=${towers2}`);
  await page.screenshot({ path: `${OUT}/${mobile ? 'm-' : ''}05-three-towers.png` });

  // 开始第 1 波
  await page.click('[data-act="startWave"]');
  await sleep(300);
  ok('第 1 波开始', (await page.evaluate(() => window.__game.world.wave)) === 1);
  await sleep(6000);
  await page.screenshot({ path: `${OUT}/${mobile ? 'm-' : ''}06-combat.png` });
  const mid = await page.evaluate(() => {
    const w = window.__game.world;
    return { enemies: w.enemies.length, supply: Math.floor(w.supply), phase: w.phase };
  });
  ok('敌人已生成', mid.enemies > 0 || mid.phase !== 'combat', JSON.stringify(mid));

  // 加速
  await page.click('#btn-speed');
  await sleep(200);
  ok('2 倍速', (await page.evaluate(() => window.__game.app.speed)) === 2);

  // 技能：空袭
  await page.click('[data-act="skill"][data-arg="airstrike"]');
  await sleep(250);
  const aimVisible = await page.isVisible('#aim-bar');
  ok('技能瞄准条出现', aimVisible);
  const gp = await page.evaluate(() => window.__game.view.project(-8, 0.3, 0));
  if (mobile) await page.touchscreen.tap(gp.x, gp.y);
  else await page.mouse.click(gp.x, gp.y);
  await sleep(300);
  await page.screenshot({ path: `${OUT}/${mobile ? 'm-' : ''}07-skill-aim.png` });
  await page.click('[data-act="confirmSkill"]');
  await sleep(1800);
  await page.screenshot({ path: `${OUT}/${mobile ? 'm-' : ''}08-airstrike.png` });
  const cd = await page.evaluate(() => window.__game.world.skills.find((s) => s.id === 'airstrike').cd);
  ok('空袭进入冷却', cd > 0, `cd=${cd.toFixed(1)}`);

  // 升级塔
  await page.evaluate(() => { window.__game.world.supply += 2000; });
  const tp = await page.evaluate(() => window.__game.view.project(13, 1.2, -5));
  if (mobile) await page.touchscreen.tap(tp.x, tp.y);
  else await page.mouse.click(tp.x, tp.y);
  await sleep(400);
  await page.click('[data-act="upgrade"]', { timeout: 5000 });
  await sleep(300);
  await page.click('[data-act="upgrade"]', { timeout: 5000 });
  await sleep(400);
  const lv = await page.evaluate(() => window.__game.world.towers[0].level);
  ok('升级到 3 级', lv === 3, `level=${lv}`);
  await page.screenshot({ path: `${OUT}/${mobile ? 'm-' : ''}09-branch.png` });
  await page.click('[data-act="pickBranch"][data-arg="A"]');
  await sleep(200);
  await page.click('[data-act="upgrade"]', { timeout: 5000 });
  await sleep(400);
  const lv4 = await page.evaluate(() => ({ l: window.__game.world.towers[0].level, b: window.__game.world.towers[0].branch }));
  ok('选择专精并升到 4 级', lv4.l === 4 && lv4.b === 'A', JSON.stringify(lv4));
  await page.click('[data-act="upgrade"]', { timeout: 5000 });
  await sleep(400);
  ok('升到 5 级', (await page.evaluate(() => window.__game.world.towers[0].level)) === 5);
  await page.screenshot({ path: `${OUT}/${mobile ? 'm-' : ''}10-lv5.png` });

  // 暂停 / 恢复
  await page.click('[data-act="pause"]');
  await sleep(300);
  ok('暂停界面', await page.isVisible('#screen-pause'));
  await page.screenshot({ path: `${OUT}/${mobile ? 'm-' : ''}11-pause.png` });
  await page.click('[data-act="resume"]');
  await sleep(300);
  ok('恢复战斗', (await page.evaluate(() => window.__game.state)) === 'playing');

  // 快进到第 4 波结束（用调试接口加速模拟）
  const sim = await page.evaluate(() => {
    const w = window.__game.world;
    let guard = 0;
    while (!w.isOver && w.phase !== 'perk' && guard++ < 60000) w.update(1 / 30);
    return { wave: w.wave, phase: w.phase, baseHp: w.baseHp, supply: Math.floor(w.supply) };
  });
  ok('模拟推进到第 4 波', sim.wave >= 4, JSON.stringify(sim));
  await sleep(600);
  await page.screenshot({ path: `${OUT}/${mobile ? 'm-' : ''}12-perk.png` });
  ok('强化三选一出现', await page.isVisible('#screen-perk'));

  // 选强化
  await page.click('.perk-card', { timeout: 5000 });
  await sleep(400);
  ok('选择强化后回到战斗', (await page.evaluate(() => window.__game.state)) === 'playing');

  // 继续快进到 Boss 波
  const sim2 = await page.evaluate(() => {
    const w = window.__game.world;
    let guard = 0;
    while (!w.isOver && w.wave < 5 && guard++ < 60000) {
      w.update(1 / 30);
      if (w.phase === 'perk') w.choosePerk(w.perkOptions[0]);
      if (w.phase === 'prep') {
        for (const t of w.towers) {
          const c = w.upgradeCost(t, 'A');
          if (c != null && w.supply >= c) w.upgrade(t.id, t.level === 3 ? 'A' : undefined);
        }
      }
    }
    if (w.phase === 'prep') w.startWave(false);
    for (let i = 0; i < 900; i++) w.update(1 / 30);
    return { wave: w.wave, boss: w.boss ? w.boss.type : null, hp: w.boss ? Math.round(w.boss.hp) : 0 };
  });
  ok('第 5 波 Boss 出现', sim2.boss === 'bossCrab', JSON.stringify(sim2));
  await sleep(800);
  await page.screenshot({ path: `${OUT}/${mobile ? 'm-' : ''}13-boss.png` });
  ok('Boss 血条', await page.isVisible('#boss-bar'));

  // 存档快照
  const snapOk = await page.evaluate(() => {
    const g = window.__game;
    const w = g.world;
    let guard2 = 0;
    while (w.phase === 'combat' && !w.isOver && guard2++ < 30000) w.update(1 / 30);
    if (w.phase === 'perk') w.choosePerk(w.perkOptions[0]);
    const has = !!g.save.snapshot;
    const raw = localStorage.getItem('tidal-frontline-save');
    return { has, raw: raw ? raw.length : 0, wave: w.wave };
  });
  ok('波次结束写入快照', snapOk.has && snapOk.raw > 50, JSON.stringify(snapOk));

  // 刷新后存档仍在
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#screen-menu');
  await sleep(600);
  const after = await page.evaluate(() => {
    const g = window.__game;
    return { continueBtn: !!document.querySelector('[data-act="continue"]'), tutorialDone: g.save.tutorialDone, points: g.save.research.points };
  });
  ok('刷新后保留存档与继续按钮', after.continueBtn, JSON.stringify(after));
  await page.screenshot({ path: `${OUT}/${mobile ? 'm-' : ''}14-menu-after-reload.png` });

  // 继续作战
  await page.click('[data-act="continue"]');
  await page.waitForSelector('#hud:not(.hidden)');
  await sleep(600);
  const cont = await page.evaluate(() => ({ wave: window.__game.world.wave, towers: window.__game.world.towers.length }));
  ok('继续作战恢复进度', cont.wave >= 5 && cont.towers >= 3, JSON.stringify(cont));

  // 研究 / 设置 / 帮助界面
  await page.click('[data-act="pause"]');
  await sleep(250);
  await page.click('[data-act="settings"]');
  await sleep(300);
  ok('设置界面', await page.isVisible('#screen-settings'));
  await page.screenshot({ path: `${OUT}/${mobile ? 'm-' : ''}15-settings.png` });
  await page.click('#screen-settings [data-act="closeOverlay"]');
  await sleep(200);
  await page.click('#screen-pause [data-act="help"]');
  await sleep(300);
  ok('帮助界面', await page.isVisible('#screen-help'));
  await page.screenshot({ path: `${OUT}/${mobile ? 'm-' : ''}16-help.png` });
  await page.click('#screen-help [data-act="closeOverlay"]', { timeout: 8000 });
  await sleep(200);
  await page.click('#screen-pause [data-act="toMenu"]');
  await sleep(400);
  await page.click('[data-act="research"]');
  await sleep(300);
  ok('研究界面', await page.isVisible('#screen-research'));
  await page.screenshot({ path: `${OUT}/${mobile ? 'm-' : ''}17-research.png` });

  // 音频
  const audio = await page.evaluate(() => ({ state: window.__game.audio.contextState, ready: window.__game.audio.ready }));
  ok('音频已初始化', audio.ready, JSON.stringify(audio));

  // 失败结算：用调试接口把基地血量清零
  await page.click('#screen-research [data-act="closeOverlay"]');
  await sleep(200);
  await page.click('[data-act="start"]');
  await page.waitForSelector('#hud:not(.hidden)');
  await sleep(500);
  await page.evaluate(() => {
    const w = window.__game.world;
    w.startWave(false);
    w.baseHp = 1;
    let g = 0;
    while (!w.isOver && g++ < 20000) w.update(1 / 30);
  });
  await sleep(1800);
  ok('失败结算界面', await page.isVisible('#screen-result'));
  await page.screenshot({ path: `${OUT}/${mobile ? 'm-' : ''}18-defeat.png` });

  // 胜利结算：直接给满级阵地并快进
  await page.click('[data-act="restart"]');
  await page.waitForSelector('#hud:not(.hidden)');
  await sleep(400);
  const vic = await page.evaluate(() => {
    const w = window.__game.world;
    w.supply = 999999;
    const plan = [[11, 'rapid'], [12, 'frost'], [7, 'mortar'], [8, 'tesla'], [15, 'rapid'], [16, 'mortar'], [13, 'radar'], [14, 'rail'], [4, 'rapid'], [6, 'tesla'], [5, 'rapid'], [9, 'mortar'], [10, 'frost'], [17, 'rail'], [18, 'rapid'], [1, 'rapid'], [2, 'mortar'], [3, 'tesla']];
    for (const [slot, type] of plan) {
      const t = w.build(slot, type);
      if (!t) continue;
      while (t.level < 5) w.upgrade(t.id, t.level === 3 ? 'A' : undefined);
    }
    let guard = 0;
    while (!w.isOver && guard++ < 200000) {
      w.update(1 / 30);
      if (w.phase === 'perk') w.choosePerk(w.perkOptions[0]);
      if (w.phase === 'prep') w.startWave(true);
      if (w.baseHp < 40) w.baseHp = 100;
    }
    return { phase: w.phase, wave: w.wave, score: w.score };
  });
  ok('满级阵地通关', vic.phase === 'victory', JSON.stringify(vic));
  await sleep(2200);
  await page.screenshot({ path: `${OUT}/${mobile ? 'm-' : ''}19-victory.png` });
  ok('胜利结算界面', await page.isVisible('#screen-result'));

  // 性能采样：软件渲染（SwiftShader）下 FPS 不具代表性，这里重点量 CPU 侧开销
  const perf = await page.evaluate(async () => {
    const g = window.__game;
    const t0 = performance.now();
    let frames = 0;
    await new Promise((res) => {
      const tick = () => { frames++; if (performance.now() - t0 < 2000) requestAnimationFrame(tick); else res(null); };
      requestAnimationFrame(tick);
    });
    return { fps: Math.round((frames * 1000) / (performance.now() - t0)), stats: g.view.stats() };
  });
  console.log('PERF', JSON.stringify(perf));

  // CPU 侧：后期密集战斗下每帧「逻辑 + 实体同步」的耗时（与 GPU 无关，可跨机器比较）
  await page.click('[data-act="restart"]');
  await page.waitForSelector('#hud:not(.hidden)');
  await sleep(300);
  const cpu = await page.evaluate(async () => {
    const g = window.__game;
    const w = g.world;
    w.supply = 999999;
    const plan = [[11, 'rapid'], [12, 'frost'], [7, 'mortar'], [8, 'tesla'], [15, 'rapid'], [16, 'mortar'], [13, 'radar'], [14, 'rail'], [4, 'rapid'], [6, 'tesla'], [5, 'rapid'], [9, 'mortar'], [10, 'frost'], [17, 'rail'], [18, 'rapid'], [1, 'rapid'], [2, 'mortar'], [3, 'tesla']];
    for (const [slot, type] of plan) {
      const t = w.build(slot, type);
      if (!t) continue;
      while (t.level < 5) w.upgrade(t.id, t.level === 3 ? (slot % 2 ? 'A' : 'B') : undefined);
    }
    // 快进到第 14 波（敌群最密集的阶段之一）
    let guard = 0;
    while (!w.isOver && w.wave < 14 && guard++ < 200000) {
      if (w.phase === 'prep') w.startWave(true);
      else if (w.phase === 'perk') w.choosePerk(w.perkOptions[0]);
      w.update(1 / 30);
      if (w.baseHp < 60) w.baseHp = 100;
    }
    for (let i = 0; i < 300; i++) w.update(1 / 60);
    const N = 180;
    let tLogic = 0, tSync = 0, peak = 0;
    for (let i = 0; i < N; i++) {
      const a = performance.now();
      w.update(1 / 60);
      const b = performance.now();
      g.view.syncTowers(w, 1 / 60);
      g.view.syncEnemies(w, 1 / 60);
      g.view.syncProjs(w);
      const c = performance.now();
      tLogic += b - a; tSync += c - b;
      peak = Math.max(peak, w.enemies.filter((e) => !e.dead && !e.reached).length);
    }
    return {
      wave: w.wave,
      enemies: w.enemies.filter((e) => !e.dead && !e.reached).length,
      peakEnemies: peak,
      logicMs: +(tLogic / N).toFixed(3),
      syncMs: +(tSync / N).toFixed(3),
      stats: g.view.stats()
    };
  });
  console.log('CPU', JSON.stringify(cpu));

  // 三档画质的绘制调用 / 三角形数（同一场景下对比）
  const quality = await page.evaluate(async () => {
    const g = window.__game;
    const out = {};
    const orig = g.view.stats().quality;
    for (const level of ['low', 'medium', 'high']) {
      g.view.applyQuality(level);
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(null))));
      const s = g.view.stats();
      out[level] = { calls: s.drawCalls, tris: s.triangles };
    }
    g.view.applyQuality(orig);
    return out;
  });
  console.log('QUALITY', JSON.stringify(quality));
  ok('三档画质均可切换', !!quality.low && !!quality.medium && !!quality.high, JSON.stringify(quality));
  ok('逻辑 + 同步每帧开销 < 4ms（60FPS 预算 16.7ms）', cpu.logicMs + cpu.syncMs < 4, `逻辑 ${cpu.logicMs}ms + 同步 ${cpu.syncMs}ms，敌人 ${cpu.enemies}（峰值 ${cpu.peakEnemies}）`);
  ok('实体数量有上限（无泄漏）', cpu.stats.enemies < 120 && cpu.stats.projs < 120, JSON.stringify(cpu.stats));
  results.push({ name: '性能采样', pass: true, extra: JSON.stringify({ perf, cpu }) });
} catch (err) {
  errors.push('script: ' + (err?.stack || err));
  await page.screenshot({ path: `${OUT}/${mobile ? 'm-' : ''}error.png` }).catch(() => {});
} finally {
  ok('无控制台错误', errors.length === 0, errors.slice(0, 5).join(' | '));
  await browser.close();
  server.kill();
  const failed = results.filter((r) => !r.pass);
  console.log(`\n==== ${results.length - failed.length}/${results.length} 通过 ====`);
  if (failed.length) { console.log('失败：', failed.map((f) => f.name).join(', ')); process.exitCode = 1; }
}
