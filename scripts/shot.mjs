// 快速截图：node scripts/shot.mjs [宽] [高] [场景]
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { mkdirSync } from 'node:fs';
const W = Number(process.argv[2] || 1440), H = Number(process.argv[3] || 810);
const scene = process.argv[4] || 'combat';
mkdirSync('shots', { recursive: true });
const server = spawn('npx.cmd', ['vite', 'preview', '--port', '4174', '--strictPort'], { stdio: 'pipe', shell: true });
await sleep(2500);
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: W, height: H } });
page.on('pageerror', (e) => console.log('[pageerror]', e.message));
await page.goto('http://localhost:4174/', { waitUntil: 'domcontentloaded' });
await page.waitForSelector('#screen-menu');
await sleep(600);
if (scene === 'menu') { await page.screenshot({ path: `shots/s-menu-${W}x${H}.png` }); }
else {
  await page.click('[data-act="start"]');
  await page.waitForSelector('#hud:not(.hidden)');
  await page.evaluate((sc) => {
    const w = window.__game.world;
    w.supply = 99999;
    const plan = [[11,'rapid'],[12,'frost'],[7,'mortar'],[8,'tesla'],[15,'rapid'],[16,'mortar'],[13,'radar'],[14,'rail'],[4,'rapid'],[6,'tesla'],[5,'rapid'],[9,'mortar'],[10,'frost'],[17,'rail'],[18,'rapid'],[1,'rapid'],[2,'mortar'],[3,'tesla']];
    for (const [slot, type] of plan) {
      const t = w.build(slot, type);
      if (!t) continue;
      const max = sc === 'combat' ? (slot % 3) + 1 : 5;
      while (t.level < max) w.upgrade(t.id, t.level === 3 ? (slot % 2 ? 'A' : 'B') : undefined);
    }
    w.supply = 500;
    window.__game.ui.select(null, w);
    document.getElementById('tutor')?.classList.add('hidden');
    // 推进到战斗中段（逐波开波 + 自动选强化，走真实 UI 事件保持 App 状态一致）
    const click = (sel) => { const el = document.querySelector(sel); if (el) el.click(); };
    let guard = 0;
    const targetWave = sc === 'boss' ? 5 : sc === 'late' ? 14 : 3;
    while (!w.isOver && w.wave < targetWave && guard++ < 60000) {
      if (w.phase === 'prep') click('#btn-start');
      else if (w.phase === 'perk') click('.perk-card');
      w.update(1 / 30);
    }
    if (w.phase === 'prep') click('#btn-start');
    // Boss 场景：推进到 Boss 已经在场上一段时间
    const extra = sc === 'boss' ? 1150 : 420;
    for (let i = 0; i < extra; i++) {
      if (w.phase === 'perk') click('.perk-card');
      w.update(1 / 30);
    }
    console.log('state', JSON.stringify({ wave: w.wave, phase: w.phase, enemies: w.enemies.filter((e) => !e.dead && !e.reached).length, baseHp: w.baseHp, perk: w.perkOptions }));
    return { wave: w.wave, phase: w.phase, enemies: w.enemies.filter((e) => !e.dead && !e.reached).length, baseHp: w.baseHp, perk: w.perkOptions, state: window.__game.state };
  }, scene).then((s) => console.log('state', JSON.stringify(s)));
  await sleep(1500);
  await page.screenshot({ path: `shots/s-${scene}-${W}x${H}.png` });
}
await browser.close();
server.kill();
process.exit(0);
