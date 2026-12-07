/**
 * 验证打包后的 Windows 桌面版能真正启动并进入游戏。
 * 做法：用 --remote-debugging-port 启动 exe，再通过 CDP 连接到渲染进程做真实交互。
 * 用法：node scripts/verify-desktop.mjs [exe 路径]
 */
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { existsSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

/** 未指定 exe 时，自动挑最新的 release-build-* 目录下的 win-unpacked 产物。 */
function findLatestUnpacked() {
  const dirs = readdirSync('.')
    .filter((d) => d.startsWith('release-build') && statSync(d).isDirectory())
    .map((d) => ({ d, t: statSync(d).mtimeMs }))
    .sort((a, b) => b.t - a.t);
  for (const { d } of dirs) {
    const p = path.join(d, 'win-unpacked', '潮汐前线：海岸堡垒.exe');
    if (existsSync(p)) return p;
  }
  return 'release-build/win-unpacked/潮汐前线：海岸堡垒.exe';
}

const exe = path.resolve(process.argv[2] || findLatestUnpacked());
if (!existsSync(exe)) { console.error('未找到打包产物：' + exe); process.exit(1); }
const PORT = 9333;

const errors = [];
const ok = (name, cond, extra = '') => console.log(`${cond ? '✔' : '✘'} ${name}${extra ? ' — ' + extra : ''}`);

// WorkBuddy 自身是 Electron 应用，会给子进程注入 ELECTRON_RUN_AS_NODE=1，必须清掉
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;

const proc = spawn(exe, [`--remote-debugging-port=${PORT}`], { env, stdio: 'pipe' });
let bootLog = '';
proc.stderr.on('data', (d) => { bootLog += d; });

let browser;
try {
  let connected = false;
  for (let i = 0; i < 40 && !connected; i++) {
    await sleep(500);
    try {
      browser = await chromium.connectOverCDP(`http://127.0.0.1:${PORT}`);
      connected = true;
    } catch { /* 还没起来 */ }
  }
  ok('桌面版进程启动并开放调试端口', connected, exe);
  if (!connected) throw new Error('无法连接');

  const ctx = browser.contexts()[0];
  const win = ctx.pages()[0];
  win.on('pageerror', (e) => errors.push(e.message));
  win.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });

  await win.waitForSelector('#screen-menu', { timeout: 30000 });
  await sleep(1000);
  ok('显示主菜单', true, await win.title());
  await win.screenshot({ path: 'shots/desktop-menu.png' });

  await win.click('[data-act="start"]');
  await win.waitForSelector('#hud:not(.hidden)', { timeout: 15000 });
  await sleep(800);
  const hud = await win.evaluate(() => ({
    canvas: !!document.querySelector('canvas.game-canvas'),
    w: document.querySelector('canvas.game-canvas')?.width,
    h: document.querySelector('canvas.game-canvas')?.height,
    state: window.__game?.state
  }));
  ok('进入战斗并创建 WebGL 画布', hud.canvas && hud.state === 'playing', JSON.stringify(hud));

  const p = await win.evaluate(() => window.__game.view.project(13, 1.2, -5));
  await win.mouse.click(p.x, p.y);
  await sleep(400);
  await win.click('[data-act="pickBuild"][data-arg="rapid"]');
  await sleep(200);
  await win.click('[data-act="build"]');
  await sleep(500);
  const towers = await win.evaluate(() => window.__game.world.towers.length);
  ok('可建造炮塔', towers === 1, `towers=${towers}`);

  await win.click('[data-act="startWave"]');
  await sleep(5000);
  const mid = await win.evaluate(() => ({ wave: window.__game.world.wave, enemies: window.__game.world.enemies.length, phase: window.__game.world.phase }));
  ok('可开波并生成敌人', mid.wave === 1 && mid.phase === 'combat', JSON.stringify(mid));
  await win.screenshot({ path: 'shots/desktop-combat.png' });

  const audio = await win.evaluate(() => ({ state: window.__game.audio.ctx?.state, ready: window.__game.audio.ready }));
  ok('音频上下文已启动', audio.state === 'running', JSON.stringify(audio));
  ok('无运行时错误', errors.length === 0, errors.slice(0, 3).join(' | '));
} catch (err) {
  console.log('[error]', err?.stack || err);
  if (bootLog) console.log('--- 进程输出 ---\n' + bootLog.slice(0, 800));
} finally {
  if (browser) await browser.close().catch(() => {});
  proc.kill();
  await sleep(500);
  process.exit(0);
}
