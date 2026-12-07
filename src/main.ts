import './ui/styles.css';
import { App } from './app';

const stage = document.getElementById('stage')!;
const ui = document.getElementById('ui')!;
const floatLayer = document.getElementById('float-layer')!;

function boot() {
  try {
    const app = new App(stage, ui, floatLayer);
    (window as any).__game = app.debug();
  } catch (err) {
    console.error(err);
    ui.innerHTML = `<div class="screen solid"><div class="panel center" style="max-width:520px">
      <h2 class="bad">无法启动游戏</h2>
      <div class="muted">当前浏览器或设备不支持 WebGL，或初始化时发生错误。</div>
      <div class="muted" style="font-size:12px;margin-top:8px">${String((err as Error)?.message || err)}</div>
    </div></div>`;
  }
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
else boot();
