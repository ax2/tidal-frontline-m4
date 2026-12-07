/**
 * 打包 Windows 桌面版（免安装单文件 exe）。
 * 用法：node scripts/build-desktop.mjs
 * 产物：release/tidal-frontline-<版本号>-portable.exe
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync, existsSync, copyFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const run = (cmd, args, opts = {}) => {
  const r = spawnSync(cmd, args, { cwd: root, stdio: 'inherit', shell: process.platform === 'win32', ...opts });
  if (r.status !== 0) process.exit(r.status ?? 1);
};

const pkg = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));

// 1) 先出最新的前端产物
run('npm', ['run', 'build']);

// 2) 准备 electron-builder 配置（写在仓库里，便于 CI 复现）
//    中间产物放到带时间戳的独立目录：旧目录的 app.asar 可能被杀毒软件 / 残留进程占用，
//    复用同一目录会导致 electron-builder 清空失败。
const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
const outDir = `release-build-${stamp}`;
const buildConfig = {
  appId: 'com.workbuddy.tidalfrontline',
  productName: '潮汐前线：海岸堡垒',
  copyright: 'Copyright © 2026 ax2',
  directories: { output: outDir },
  files: ['dist/**/*', 'electron/**/*', 'package.json'],
  extraMetadata: { main: 'electron/main.cjs' },
  win: {
    target: [{ target: 'portable', arch: ['x64'] }],
    // 资产名用 ASCII：GitHub Release 会把非 ASCII 文件名清洗成 "-.-"，导致下载链接不可读
    artifactName: 'tidal-frontline-${version}-portable.${ext}',
    // 不签名 / 不改写 exe 资源：避免需要管理员权限的 winCodeSign 符号链接
    signAndEditExecutable: false
  },
  portable: { artifactName: 'tidal-frontline-${version}-portable.${ext}' },
  compression: 'maximum'
};
writeFileSync(path.join(root, 'electron-builder.json'), JSON.stringify(buildConfig, null, 2) + '\n');

// 3) 打包
run('npx', ['electron-builder', '--win', '--x64', '--config', 'electron-builder.json']);

const built = path.join(root, outDir, `tidal-frontline-${pkg.version}-portable.exe`);
if (!existsSync(built)) {
  console.error('未找到预期的产物：' + built);
  process.exit(1);
}
mkdirSync(path.join(root, 'release'), { recursive: true });
const out = path.join(root, 'release', path.basename(built));
copyFileSync(built, out);
console.log('✔ 桌面版已生成：' + out);
