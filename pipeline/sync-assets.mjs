/**
 * 把 web/ 与 shared/ 同步进 Android 工程的 assets，保证 H5 只有一份源码。
 *
 * 资源结构必须保持相对路径不变：
 *   assets/www/index.html   引用 ../shared/core.js
 *   assets/www/data.js
 *   assets/shared/core.js
 *
 * 用法：npm run sync:assets
 */

import { readFile, writeFile, mkdir, copyFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const ASSETS = path.join(ROOT, 'android', 'app', 'src', 'main', 'assets');

const FILES = [
  ['web/index.html', 'www/index.html'],
  ['web/styles.css', 'www/styles.css'],
  ['web/app.js', 'www/app.js'],
  ['web/tools.js', 'www/tools.js'],
  ['web/data.js', 'www/data.js'],
  ['web/orange.png', 'www/orange.png'],
  ['shared/core.js', 'shared/core.js'],
];

await mkdir(path.join(ASSETS, 'www'), { recursive: true });
await mkdir(path.join(ASSETS, 'shared'), { recursive: true });

let total = 0;
for (const [src, dst] of FILES) {
  const from = path.join(ROOT, src);
  const to = path.join(ASSETS, dst);
  const buf = await readFile(from);
  await writeFile(to, buf);
  total += buf.length;
  console.log(`  ${src}  ->  assets/${dst}`);
}

console.log(`\n已同步 ${FILES.length} 个文件，合计 ${(total / 1024).toFixed(1)} KB`);
console.log('提示：改完 web/ 之后重跑本脚本，再重新打包 APK。');
