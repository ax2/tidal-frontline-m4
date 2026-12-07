// 场景对象统计：node scripts/count.mjs
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';

const server = spawn('npx.cmd', ['vite', 'preview', '--port', '4176', '--strictPort'], { stdio: 'pipe', shell: true });
await sleep(2500);
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 1440, height: 810 } });
page.on('pageerror', (e) => console.log('[pageerror]', e.message));
await page.goto('http://localhost:4176/', { waitUntil: 'domcontentloaded' });
await page.waitForSelector('#screen-menu');
await page.click('[data-act="start"]');
await page.waitForSelector('#hud:not(.hidden)');
const out = await page.evaluate(() => {
  const g = window.__game;
  const w = g.world;
  w.supply = 999999;
  const plan = [[11, 'rapid'], [12, 'frost'], [7, 'mortar'], [8, 'tesla'], [15, 'rapid'], [16, 'mortar'], [13, 'radar'], [14, 'rail'], [4, 'rapid'], [6, 'tesla'], [5, 'rapid'], [9, 'mortar'], [10, 'frost'], [17, 'rail'], [18, 'rapid'], [1, 'rapid'], [2, 'mortar'], [3, 'tesla']];
  for (const [slot, type] of plan) {
    const t = w.build(slot, type);
    if (!t) continue;
    while (t.level < 5) w.upgrade(t.id, t.level === 3 ? (slot % 2 ? 'A' : 'B') : undefined);
  }
  let guard = 0;
  while (!w.isOver && w.wave < 14 && guard++ < 200000) {
    if (w.phase === 'prep') w.startWave(true);
    else if (w.phase === 'perk') w.choosePerk(w.perkOptions[0]);
    w.update(1 / 30);
    if (w.baseHp < 60) w.baseHp = 100;
  }
  for (let i = 0; i < 200; i++) w.update(1 / 60);
  g.view.frame(w, 0, 0.016, { lanes: ['N', 'S', 'W'], tide: 'high', flank: false, dim: false });
  // 统计
  const byTop = {}; const list = [];
  const scene = g.view.scene;
  for (const child of scene.children) {
    let n = 0;
    child.traverseVisible((o) => { if (o.isMesh || o.isPoints || o.isLine) n++; });
    list.push({ key: child.name || child.type, n, pos: [Math.round(child.position.x), Math.round(child.position.z)] });
  }
  let total = 0;
  scene.traverseVisible((o) => { if (o.isMesh || o.isPoints || o.isLine) total++; });
  
  list.sort((a,b)=>b.n-a.n);
  const tm = g.view.towerModels ? [...g.view.towerModels.values()][0] : null;
  const dump = [];
  if (tm) tm.group.traverseVisible((o) => { if (o.isMesh) dump.push((o.parent===tm.group?'G':(o.parent===tm.turret?'T':'sub')) + ':' + (o.material.color?o.material.color.getHexString():'-') + ':' + (o.material.type) + ':' + o.geometry.attributes.position.count); });
  return { top: list.slice(0,6), total, groups: list.length, tower: dump };

});
console.log(JSON.stringify(out, null, 1));
await browser.close();
server.kill();
process.exit(0);
