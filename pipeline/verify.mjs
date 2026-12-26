/**
 * 数据与算法自检：读取 data/draws.json，输出频度快照并做一致性断言。
 *
 * 用法：npm run stats
 */

import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import '../shared/core.js';
const { buildSnapshot, GAME_ORDER, GAME_SPEC, deviation } = globalThis.FC;

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_FILE = path.resolve(__dirname, '..', 'data', 'draws.json');

function bar(ratio, width = 12) {
  const filled = Math.max(0, Math.min(width, Math.round(ratio * width * 0.5)));
  return '█'.repeat(filled) + '·'.repeat(width - filled);
}

function check(cond, msg) {
  if (cond) {
    console.log(`  ✓ ${msg}`);
  } else {
    console.log(`  ✗ ${msg}`);
    process.exitCode = 1;
  }
}

async function main() {
  const raw = JSON.parse(await readFile(DATA_FILE, 'utf8'));
  const draws = raw.draws ?? [];
  console.log(`数据源：${raw.source}  生成于 ${raw.generatedAt}  共 ${draws.length} 条\n`);

  const snap = buildSnapshot(draws, 30);

  // ---------------- 双色球
  const ssq = snap.games.ssq;
  if (ssq?.latest) {
    const L = ssq.latest;
    console.log('=== 双色球 ===');
    console.log(
      `最新 ${L.code}  ${L.date}(${L.week})  红 ${L.nums.join(' ')}  蓝 ${L.blue}\n`
    );

    const { red, blue, expected, window } = ssq.freq;
    console.log(`近 ${window} 期红球频度（期望 ${expected.red.toFixed(2)} 次）`);
    const sorted = [...red].sort((a, b) => b.count - a.count);
    for (const it of sorted) {
      const r = deviation(it.count, expected.red);
      console.log(
        `  ${String(it.n).padStart(2, '0')}  ${String(it.count).padStart(2)} 次  ` +
          `${bar(r)}  ${r.toFixed(2)}x  遗漏 ${it.miss}`
      );
    }

    // 一致性断言：所有号码出现次数之和 = 期数 × 每期个数
    const sum = red.reduce((s, x) => s + x.count, 0);
    check(sum === window * 6, `红球次数总和 ${sum} = ${window} 期 × 6`);

    const blueSum = blue.reduce((s, x) => s + x.count, 0);
    check(blueSum === window, `蓝球次数总和 ${blueSum} = ${window} 期 × 1`);

    const missOk = red.every((x) => x.miss >= 0 && x.miss <= draws.length);
    check(missOk, '遗漏值均在合法区间');

    console.log(`\n蓝球频度（期望 ${expected.blue.toFixed(2)} 次）`);
    console.log(
      '  ' +
        [...blue]
          .sort((a, b) => b.count - a.count)
          .map((x) => `${String(x.n).padStart(2, '0')}:${x.count}`)
          .join('  ')
    );
  }

  // ---------------- 3D
  const d3 = snap.games['3d'];
  if (d3?.latest) {
    const L = d3.latest;
    console.log('\n=== 福彩3D ===');
    console.log(`最新 ${L.code}  ${L.date}(${L.week})  ${L.nums.join(' ')}\n`);
    const posName = ['百位', '十位', '个位'];
    d3.freq.positions.forEach((arr, p) => {
      console.log(
        `  ${posName[p]}：` +
          arr.map((x) => `${x.n}(${x.count})`).join(' ')
      );
    });
    const posSum = d3.freq.positions.reduce(
      (s, arr) => s + arr.reduce((a, x) => a + x.count, 0),
      0
    );
    check(posSum === d3.freq.window * 3, `3D 三位次数总和 ${posSum} = ${d3.freq.window} × 3`);
  }

  // ---------------- 快乐8
  const kl8 = snap.games.kl8;
  if (kl8?.latest) {
    const L = kl8.latest;
    console.log('\n=== 快乐8 ===');
    console.log(`最新 ${L.code}  ${L.date}  ${L.nums.join(' ')}\n`);
    const { red, expected, window } = kl8.freq;
    const sum = red.reduce((s, x) => s + x.count, 0);
    check(sum === window * 20, `快乐8 次数总和 ${sum} = ${window} × 20`);
    console.log(`  期望 ${expected.red.toFixed(2)} 次`);
    const hot = [...red].sort((a, b) => b.count - a.count).slice(0, 8);
    const cold = [...red].sort((a, b) => a.count - b.count).slice(0, 8);
    console.log('  最热：' + hot.map((x) => `${x.n}(${x.count})`).join(' '));
    console.log('  最冷：' + cold.map((x) => `${x.n}(${x.count})`).join(' '));
  }

  // ---------------- 七乐彩
  const qlc = snap.games.qlc;
  if (qlc?.latest) {
    const L = qlc.latest;
    console.log('\n=== 七乐彩 ===');
    console.log(
      `最新 ${L.code}  ${L.date}(${L.week})  基本号 ${L.nums.join(' ')}  特别号 ${L.blue}\n`
    );
    const { red, blue, window } = qlc.freq;
    const sum = red.reduce((s, x) => s + x.count, 0);
    const blueSum = blue.reduce((s, x) => s + x.count, 0);
    check(sum === window * 7, `七乐彩基本号次数总和 ${sum} = ${window} × 7`);
    check(blueSum === window, `七乐彩特别号次数总和 ${blueSum} = ${window} × 1`);
  }

  // ---------------- 开奖倒计时
  console.log('\n=== 下期开奖 ===');
  for (const g of GAME_ORDER) {
    const at = snap.games[g]?.nextDrawAt;
    console.log(`  ${GAME_SPEC[g].label.padEnd(6)} ${at ?? 'N/A'}`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
