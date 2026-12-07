/**
 * 桌面版主进程（Electron）。
 * 直接加载打包后的 dist/index.html（vite base 为相对路径），无需本地服务器。
 */
const { app, BrowserWindow, shell, Menu } = require('electron');
const path = require('node:path');
const fs = require('node:fs');

// 启动日志（排查打包后无法启动的问题）
const logFile = path.join(app.getPath('temp'), 'tidal-frontline-boot.log');
const log = (...a) => {
  try { fs.appendFileSync(logFile, `[${new Date().toISOString()}] ${a.join(' ')}\n`); } catch { /* ignore */ }
};
log('main loaded', process.version, app.getVersion());

// 无独显 / 驱动异常时允许回退到软件渲染，避免黑屏
app.commandLine.appendSwitch('ignore-gpu-blocklist');

let win = null;

function createWindow() {
  log('createWindow');
  win = new BrowserWindow({
    width: 1366,
    height: 768,
    minWidth: 900,
    minHeight: 540,
    title: '潮汐前线：海岸堡垒',
    backgroundColor: '#061824',
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false
    }
  });

  Menu.setApplicationMenu(null);
  const file = path.join(__dirname, '..', 'dist', 'index.html');
  log('loadFile', file, fs.existsSync(file) ? 'exists' : 'MISSING');
  win.loadFile(file).then(() => log('loadFile ok')).catch((e) => log('loadFile failed', e && e.message));

  win.once('ready-to-show', () => { log('ready-to-show'); win && win.show(); });
  win.webContents.on('render-process-gone', (_e, d) => log('render-process-gone', JSON.stringify(d)));
  win.webContents.on('did-fail-load', (_e, code, desc) => log('did-fail-load', code, desc));

  // 外部链接交给系统浏览器
  win.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: 'deny' };
  });

  win.on('closed', () => { log('window closed'); win = null; });
}

process.on('uncaughtException', (e) => log('uncaughtException', e && e.stack));
process.on('unhandledRejection', (e) => log('unhandledRejection', e && (e.stack || e)));

app.whenReady().then(() => {
  log('app ready');
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
}).catch((e) => log('whenReady failed', e && e.stack));

app.on('window-all-closed', () => {
  log('window-all-closed');
  if (process.platform !== 'darwin') app.quit();
});
