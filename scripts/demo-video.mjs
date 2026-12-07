/**
 * 录制演示视频：逐帧确定性捕获（不受软件渲染帧率影响），最后用 ffmpeg 编码成 MP4。
 * 用法：node scripts/demo-video.mjs [输出=docs/demo.mp4] [fps=30]
 *
 * 做法：
 *  1) 页面注入虚拟定时器 + CSS 动画手动推进，保证「视频时间」与「游戏时间」一致；
 *  2) 关闭实时循环，改由 debugStep(1/fps) 逐帧推进并截图；
 *  3) JPEG 帧通过管道直接喂给 ffmpeg（不落盘）。
 */
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import path from 'node:path';

const require = createRequire(import.meta.url);
const ffmpegPath = require('@ffmpeg-installer/ffmpeg').path;

const OUT = process.argv[2] || 'docs/demo.mp4';
const FPS = Number(process.argv[3] || 30);
const W = 1280, H = 720;
mkdirSync(path.dirname(OUT), { recursive: true });

const server = spawn('npx.cmd', ['vite', 'preview', '--port', '4177', '--strictPort'], { stdio: 'pipe', shell: true });
await sleep(2500);

const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const ctx = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
const page = await ctx.newPage();
page.on('pageerror', (e) => console.log('[pageerror]', e.message));

// 虚拟时间：接管 setTimeout / CSS 动画
await page.addInitScript(() => {
  let vnow = 0;
  let seq = 0;
  let queue = [];
  window.setTimeout = (fn, ms = 0, ...args) => { const id = ++seq; queue.push({ id, t: vnow + ms, fn, args }); return id; };
  window.clearTimeout = (id) => { queue = queue.filter((e) => e.id !== id); };
  window.__vtick = (dt) => {
    vnow += dt * 1000;
    const due = queue.filter((e) => e.t <= vnow).sort((a, b) => a.t - b.t);
    queue = queue.filter((e) => e.t > vnow);
    for (const e of due) { try { e.fn(...e.args); } catch { /* ignore */ } }
    for (const a of document.getAnimations()) {
      try {
        if (a.playState !== 'paused') a.pause();
        const timing = a.effect && a.effect.getComputedTiming ? a.effect.getComputedTiming() : null;
        const end = timing && Number.isFinite(timing.endTime) ? timing.endTime : Infinity;
        const next = (Number(a.currentTime) || 0) + dt * 1000;
        a.currentTime = Math.min(next, end);
      } catch { /* ignore */ }
    }
  };
});

await page.goto('http://localhost:4177/?capture=1', { waitUntil: 'domcontentloaded' });
await page.waitForSelector('#screen-menu');
await page.evaluate(() => window.__game.setManual(true));

const ff = spawn(ffmpegPath, [
  '-y', '-hide_banner', '-loglevel', 'error',
  '-f', 'image2pipe', '-framerate', String(FPS), '-c:v', 'mjpeg', '-i', '-',
  '-c:v', 'libx264', '-preset', 'medium', '-crf', '20', '-pix_fmt', 'yuv420p',
  '-movflags', '+faststart', OUT
], { stdio: ['pipe', 'inherit', 'inherit'] });
let ffDone = false;
ff.on('close', () => { ffDone = true; });

let frameNo = 0;
const timeline = [];
const mark = (label) => { timeline.push(`${(frameNo / FPS).toFixed(1).padStart(5)}s  ${label}`); };

/** 捕获 n 帧（每帧推进 1/FPS 秒游戏时间）。 */
async function frames(n) {
  for (let i = 0; i < n; i++) {
    await page.evaluate((dt) => { window.__vtick(dt); window.__game.debugStep(dt); }, 1 / FPS);
    const buf = await page.screenshot({ type: 'jpeg', quality: 92 });
    if (!ff.stdin.write(buf)) await new Promise((r) => ff.stdin.once('drain', r));
    frameNo++;
  }
}
const secs = (s) => Math.max(1, Math.round(s * FPS));

async function click(sel, hold = 0) {
  await page.click(sel, { timeout: 5000 });
  if (hold) await frames(secs(hold));
}
async function tapWorld(x, z, y = 1.2) {
  const p = await page.evaluate(([wx, wy, wz]) => window.__game.view.project(wx, wy, wz), [x, y, z]);
  await page.mouse.click(p.x, p.y);
}
async function state() {
  return page.evaluate(() => {
    const w = window.__game.world;
    if (!w) return { state: window.__game.state };
    return { wave: w.wave, phase: w.phase, enemies: w.enemies.filter((e) => !e.dead && !e.reached).length, baseHp: Math.round(w.baseHp), supply: Math.floor(w.supply), state: window.__game.state };
  });
}
/** 快进到指定波次 / 阶段（中途出现的强化选择自动点掉）。 */
async function fastTo(goal, seconds = 900) {
  for (let i = 0; i < 24; i++) {
    await page.evaluate(([s, g]) => window.__game.debugFast(s, g), [seconds, goal.wave ?? Infinity]);
    const st = await state();
    if (st.state === 'perk') {
      await page.click('.perk-card', { timeout: 3000 }).catch(() => {});
      await frames(2);
      continue;
    }
    if (st.state === 'result') return st;
    if (goal.wave && st.wave >= goal.wave && st.phase === 'combat') return st;
    if (goal.phase && st.phase === goal.phase) return st;
  }
  return state();
}

try {
  /* ---------------- 1. 主菜单 ---------------- */
  mark('主菜单');
  await frames(secs(3.2));

  /* ---------------- 2. 进入战斗 + 教学 ---------------- */
  mark('进入战斗 / 新手教学');
  await click('[data-act="start"]', 2.0);

  /* ---------------- 3. 建造：点平台 → 选塔（射程预览）→ 建造 ---------------- */
  mark('建造速射炮塔（射程预览）');
  await tapWorld(13, -5);
  await frames(secs(0.9));
  await click('#side-panel [data-act="pickBuild"][data-arg="rapid"]', 1.3);
  await click('#side-panel [data-act="build"]', 0.8);

  mark('继续建造冰霜 / 榴弹 / 电弧');
  await page.evaluate(() => { window.__game.world.supply = Math.max(window.__game.world.supply, 900); });
  for (const [type, x, z] of [['frost', 13, 5], ['mortar', 6, -7.5], ['tesla', 6, 7.5]]) {
    await tapWorld(x, z);
    await frames(secs(0.5));
    await click(`#side-panel [data-act="pickBuild"][data-arg="${type}"]`, 0.7);
    await click('#side-panel [data-act="build"]', 0.5);
  }
  await page.click('[data-act="skipTutor"]', { timeout: 2000 }).catch(() => {});
  await frames(secs(0.4));

  /* ---------------- 4. 第 1 波：开波 + 战斗 ---------------- */
  mark('开波 · 第 1 波战斗');
  await click('[data-act="startWave"]', 0.4);
  await frames(secs(5.0));
  mark('2 倍速');
  await click('[data-act="speed"]', 2.4);

  /* ---------------- 5. 技能：空袭（瞄准 → 确认 → 爆炸） ---------------- */
  mark('技能：空袭');
  await click('[data-act="skill"][data-arg="airstrike"]', 0.9);
  await tapWorld(-8, 0, 0.3);
  await frames(secs(1.0));
  await page.click('[data-act="confirmSkill"]', { timeout: 3000 }).catch(() => {});
  await frames(secs(2.6));

  /* ---------------- 6. 升级：1 → 3 级 → 选专精 → 5 级 ---------------- */
  mark('升级与专精分支');
  await page.evaluate(() => { window.__game.world.supply = Math.max(window.__game.world.supply, 30000); });
  await tapWorld(13, -5);
  await frames(secs(0.7));
  await click('#side-panel [data-act="upgrade"]', 0.7);   // L1 → L2
  await click('#side-panel [data-act="upgrade"]', 0.7);   // L2 → L3
  await click('#side-panel [data-act="pickBranch"][data-arg="A"]', 1.0); // 选专精
  await click('#side-panel [data-act="upgrade"]', 0.9);   // L3 → L4（专精）
  await click('#side-panel [data-act="upgrade"]', 1.6);   // L4 → L5（招牌）
  await page.evaluate(() => { window.__game.world.supply = 860; });
  await click('#side-panel [data-act="closePanel"]', 0.3);

  /* ---------------- 7. 快进到第 4 波结束：战术强化三选一 ---------------- */
  mark('战术强化 · 三选一');
  await page.evaluate(() => window.__game.debugFast(900));
  await frames(secs(2.6));
  if ((await state()).state === 'perk') await click('.perk-card', 0.8);
  else await frames(secs(0.8));

  /* ---------------- 8. 第 5 波 Boss ---------------- */
  mark('Boss：巨型寄居蟹');
  await fastTo({ wave: 5 });
  await frames(secs(1.2));
  await page.evaluate(() => window.__game.debugFast(24));
  await frames(secs(7.0));

  /* ---------------- 9. 后期：满级阵地 + 第 14 波密集战斗 ---------------- */
  mark('满级阵地');
  await page.evaluate(() => {
    const w = window.__game.world;
    w.supply = 999999;
    const plan = [[11, 'rapid'], [12, 'frost'], [7, 'mortar'], [8, 'tesla'], [15, 'rapid'], [16, 'mortar'], [13, 'radar'], [14, 'rail'], [4, 'rapid'], [6, 'tesla'], [5, 'rapid'], [9, 'mortar'], [10, 'frost'], [17, 'rail'], [18, 'rapid'], [1, 'rapid'], [2, 'mortar'], [3, 'tesla']];
    for (const [slot, type] of plan) {
      if (w.towerAtSlot(slot)) continue;
      const t = w.build(slot, type);
      if (!t) continue;
      while (t.level < 5) w.upgrade(t.id, t.level === 3 ? (slot % 2 ? 'A' : 'B') : undefined);
    }
    w.supply = 1500;
  });
  await frames(secs(1.0));
  mark('后期密集战斗（第 14 波）');
  await fastTo({ wave: 14 });
  await page.evaluate(() => window.__game.debugFast(20));
  await frames(secs(7.0));

  /* ---------------- 10. 暂停 / 设置 / 帮助 / 研究 ---------------- */
  mark('暂停');
  await click('[data-act="pause"]', 1.4);
  mark('设置');
  await click('[data-act="settings"]', 1.8);
  await click('[data-act="closeOverlay"]', 0.3);
  mark('帮助');
  await click('[data-act="help"]', 1.8);
  await click('[data-act="closeOverlay"]', 0.3);
  mark('研究');
  await page.evaluate(() => window.__game.ui.showResearch(window.__game.save));
  await frames(secs(2.2));
  await click('[data-act="closeOverlay"]', 0.3);
  await click('[data-act="resume"]', 0.6);

  /* ---------------- 11. 通关结算 ---------------- */
  mark('通关结算');
  for (let i = 0; i < 30; i++) {
    await page.evaluate(() => {
      const w = window.__game.world;
      let guard = 0;
      while (!w.isOver && w.phase !== 'perk' && guard++ < 400000) {
        if (w.phase === 'prep') w.startWave(true);
        w.update(1 / 60);
        if (w.baseHp < 60) w.baseHp = 100;
      }
    });
    const st = await state();
    if (st.state === 'perk') { await click('.perk-card', 0.4); continue; }
    if (st.phase === 'victory' || st.phase === 'defeat' || st.state === 'result') break;
  }
  await page.evaluate(() => document.querySelectorAll('.toast').forEach((e) => e.remove()));
  await frames(secs(3.6));
} catch (err) {
  console.log('[error]', err?.stack || err);
  await page.screenshot({ path: 'shots/demo-error.png' }).catch(() => {});
} finally {
  ff.stdin.end();
  await new Promise((r) => (ffDone ? r(null) : ff.on('close', r)));
  console.log(`✔ 视频已生成：${OUT}（${frameNo} 帧，${(frameNo / FPS).toFixed(1)}s）`);
  console.log(timeline.join('\n'));
  console.log('最终状态：', JSON.stringify(await state().catch(() => ({}))));
  await browser.close();
  server.kill();
  process.exit(0);
}
