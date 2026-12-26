/**
 * 生成合成数据，用于无网络环境下开发 UI 与验证频度算法。
 *
 * 用法：npm run sample
 *
 * 注意：号码是随机生成的，结构与真实接口一致，但数值不是真实开奖结果。
 * 一旦跑过 `npm run fetch`，data/draws.json 会被真实数据覆盖。
 */

import { writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import '../shared/core.js';
const { GAME_ORDER, GAME_SPEC, DRAW_SCHEDULE } = globalThis.FC;

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.resolve(__dirname, '..', 'data');
const DATA_FILE = path.join(DATA_DIR, 'draws.json');

const COUNT = 120; // 每玩法生成期数
const END_DATE = '2026-12-13'; // 合成数据的最后一期日期

// 固定种子的伪随机，保证每次生成结果一致，便于比对
function mulberry32(seed) {
  return function () {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pickUnique(rand, min, max, count) {
  const pool = [];
  for (let i = min; i <= max; i++) pool.push(i);
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  return pool.slice(0, count).sort((a, b) => a - b);
}

/** 从 END_DATE 往前推，按开奖日步进，生成 dates[COUNT]（倒序，第 0 条最新） */
function buildDates(game, count) {
  const days = DRAW_SCHEDULE[game].days;
  const out = [];
  const cursor = new Date(`${END_DATE}T12:00:00+08:00`);
  let guard = 0;
  while (out.length < count && guard++ < count * 8) {
    if (days.includes(cursor.getDay())) {
      out.push(formatDate(cursor));
    }
    cursor.setDate(cursor.getDate() - 1);
  }
  return out;
}

function formatDate(d) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

const WEEK_LABEL = ['日', '一', '二', '三', '四', '五', '六'];

function makeGame(game, latestSeq, seed) {
  const spec = GAME_SPEC[game];
  const rand = mulberry32(seed);
  const dates = buildDates(game, COUNT);
  const draws = [];

  dates.forEach((date, i) => {
    const seq = latestSeq - i;
    const year = Number(date.slice(0, 4));
    const code = `${year}${String(seq).padStart(3, '0')}`;

    let nums;
    if (spec.positions > 0) {
      // 3D：百 / 十 / 个 各自 0-9
      nums = [];
      for (let p = 0; p < spec.positions; p++) nums.push(Math.floor(rand() * 10));
    } else {
      nums = pickUnique(rand, spec.min, spec.max, spec.pick);
    }

    const blue = spec.blue
      ? spec.blue.min + Math.floor(rand() * (spec.blue.max - spec.blue.min + 1))
      : null;

    // 双色球奖级明细：type / 中奖注数范围 / 单注奖金范围
    var grades = [];
    if (game === 'ssq') {
      var TIERS = [
        [1, 0, 12, 5000000, 10000000],
        [2, 30, 200, 100000, 400000],
        [3, 1000, 3000, 3000, 3000],
        [4, 50000, 100000, 200, 200],
        [5, 1000000, 2000000, 10, 10],
        [6, 10000000, 20000000, 5, 5],
      ];
      for (var t = 0; t < TIERS.length; t++) {
        var tr = TIERS[t];
        var rawMoney = rand() * (tr[4] - tr[3]) + tr[3];
        grades.push({
          type: tr[0],
          num: Math.floor(rand() * (tr[2] - tr[1] + 1)) + tr[1],
          // 小额奖级（5 元 / 200 元 / 3000 元）不能按万取整，否则会被抹成 0
          money: rawMoney < 1000 ? Math.round(rawMoney) : Math.round(rawMoney / 100) * 100,
        });
      }
    }

    draws.push({
      game,
      code,
      date,
      week: WEEK_LABEL[new Date(`${date}T12:00:00+08:00`).getDay()],
      nums,
      blue,
      sales: Math.floor(rand() * 3e8) + 5e7,
      pool: Math.floor(rand() * 8e8) + 2e8,
      grades,
    });
  });

  return draws;
}

async function main() {
  await mkdir(DATA_DIR, { recursive: true });

  const all = [];
  for (const game of GAME_ORDER) {
    // 最新期号按真实规律粗估：双色球每年约 150 期，3D/快乐8 每天一期
    const latestSeq = game === 'ssq' ? 143 : game === 'qlc' ? 144 : 333;
    const draws = makeGame(
      game,
      latestSeq,
      game === 'ssq' ? 20261213 : game === '3d' ? 3 : game === 'kl8' ? 8 : 44
    );
    all.push(...draws);
    console.log(
      `${GAME_SPEC[game].label.padEnd(6)} ${draws.length} 期  ` +
        `${draws[draws.length - 1].code} … ${draws[0].code}`
    );
  }

  const payload = {
    source: 'sample-generated',
    generatedAt: new Date().toISOString(),
    draws: all,
  };
  await writeFile(DATA_FILE, JSON.stringify(payload, null, 2), 'utf8');
  console.log(`\n合成数据已写入 ${DATA_FILE}`);
  console.log('提示：这是随机数据，仅用于开发调试；联网后执行 npm run fetch 覆盖为真实数据。');
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
