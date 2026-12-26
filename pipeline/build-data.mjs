/**
 * 把 data/draws.json 转成 web/data.js，让页面可以直接双击打开预览。
 *
 * 为什么不用 fetch('draws.json')：file:// 协议下 fetch 会被 CORS 拦掉，
 * 而 <script src> 不会。所以把数据包成一个给 window 赋值的脚本最省事，
 * 这也正好对应 APK 里「原生取数 → 注入 H5」的方式。
 *
 * 用法：npm run build:data
 */

import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

const raw = JSON.parse(await readFile(path.join(ROOT, 'data', 'draws.json'), 'utf8'));
const draws = Array.isArray(raw.draws) ? raw.draws : [];

const payload = {
  source: raw.source ?? 'unknown',
  generatedAt: raw.generatedAt ?? null,
  draws,
};

const banner =
  '/* 自动生成，请勿手改。来源：data/draws.json\n' +
  '   重新生成：npm run build:data */\n';

await writeFile(
  path.join(ROOT, 'web', 'data.js'),
  banner + 'window.__DATA__ = ' + JSON.stringify(payload) + ';\n',
  'utf8'
);

const games = {};
for (const d of draws) games[d.game] = (games[d.game] ?? 0) + 1;
console.log(
  `web/data.js 已生成：${draws.length} 条  ` +
    Object.entries(games)
      .map(([k, v]) => `${k}=${v}`)
      .join(' · ')
);
