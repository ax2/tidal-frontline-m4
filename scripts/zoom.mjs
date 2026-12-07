// 放大截图：node scripts/zoom.mjs <场景> <x> <y> <w> <h> [缩放=2] [宽=1440] [高=810]
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { mkdirSync } from 'node:fs';

const scene = process.argv[2] || 'combat';
const clip = { x: Number(process.argv[3] || 0), y: Number(process.argv[4] || 0), width: Number(process.argv[5] || 400), height: Number(process.argv[6] || 300) };
const dsf = Number(process.argv[7] || 2);
const W = Number(process.argv[8] || 1440), H = Number(process.argv[9] || 810);
mkdirSync('shots', { recursive: true });

const server = spawn('npx.cmd', ['vite', 'preview', '--port', '4175', '--strictPort'], { stdio: 'pipe', shell: true });
await sleep(2500);
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const ctx = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: dsf });
const page = await ctx.newPage();
page.on('pageerror', (e) => console.log('[pageerror]', e.message));
await page.goto('http://localhost:4175/', { waitUntil: 'domcontentloaded' });
await page.waitForSelector('#screen-menu');
await sleep(500);
await page.click('[data-act="start"]');
await page.waitForSelector('#hud:not(.hidden)');
await page.evaluate((sc) => {
  const w = window.__game.world;
  w.supply = 99999;
  const plan = [[11, 'rapid'], [12, 'frost'], [7, 'mortar'], [8, 'tesla'], [15, 'rapid'], [16, 'mortar'], [13, 'radar'], [14, 'rail'], [4, 'rapid'], [6, 'tesla'], [5, 'rapid'], [9, 'mortar'], [10, 'frost'], [17, 'rail'], [18, 'rapid'], [1, 'rapid'], [2, 'mortar'], [3, 'tesla']];
  for (const [slot, type] of plan) {
    const t = w.build(slot, type);
    if (!t) continue;
    const max = sc === 'max' ? 5 : (slot % 3) + 1;
    while (t.level < max) w.upgrade(t.id, t.level === 3 ? (slot % 2 ? 'A' : 'B') : undefined);
  }
  w.supply = 500;
  window.__game.ui.select(null, w);
  document.getElementById('tutor')?.classList.add('hidden');
  let guard = 0;
  const targetWave = sc === 'boss' ? 5 : sc === 'late' ? 14 : 3;
  while (!w.isOver && w.wave < targetWave && guard++ < 60000) {
    w.update(1 / 30);
    if (w.phase === 'perk') w.choosePerk(w.perkOptions[0]);
  }
  if (w.phase === 'prep') w.startWave(false);
  for (let i = 0; i < 420; i++) w.update(1 / 30);
}, scene);
await sleep(1200);
await page.screenshot({ path: `shots/z-${scene}-${clip.x}-${clip.y}.png`, clip });
await browser.close();
server.kill();
process.exit(0);
