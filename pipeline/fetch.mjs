/**
 * 从中国福利彩票官网拉取三玩法最近 N 期，归一化后合并进 data/draws.json。
 *
 * 用法：npm run fetch
 *
 * 设计要点：
 * - 每次拉 100 期全量合并，而不是只拉增量：一次请求覆盖，能自动修正历史数据，
 *   比增量比对简单且不易出错。
 * - 以 (game, code) 为幂等键，期号相同不产生重复记录。
 * - 网络/解析失败退避重试 3 次；全部失败则保留本地旧数据，不覆盖、不写空文件。
 */

import { readFile, writeFile, mkdir, rename } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import '../shared/core.js';
const { GAME_ORDER, GAME_SPEC, normalizeNotice, mergeDraws } = globalThis.FC;

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.resolve(__dirname, '..', 'data');
const DATA_FILE = path.join(DATA_DIR, 'draws.json');

const API = 'https://www.cwl.gov.cn/cwl_admin/front/cwlkj/search/kjxx/findDrawNotice';
const ISSUE_COUNT = 100;
const KEEP_MAX = 200;
const RETRY_DELAYS = [5000, 15000, 45000];

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
  '(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function fetchOnce(game) {
  const url = `${API}?name=${encodeURIComponent(game)}&issueCount=${ISSUE_COUNT}`;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 20000);
  try {
    const res = await fetch(url, {
      headers: {
        'User-Agent': UA,
        Referer: 'https://www.cwl.gov.cn/',
        Accept: 'application/json, text/javascript, */*; q=0.01',
      },
      signal: ctrl.signal,
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const json = await res.json();
    if (json?.state !== 0 || !Array.isArray(json.result)) {
      throw new Error(`响应结构异常: ${json?.message ?? 'unknown'}`);
    }
    const items = json.result.map((it) => normalizeNotice(game, it)).filter(Boolean);
    if (!items.length) throw new Error('未解析出任何记录');
    return items;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchGame(game) {
  let lastErr;
  for (let attempt = 0; attempt <= RETRY_DELAYS.length; attempt++) {
    try {
      return await fetchOnce(game);
    } catch (err) {
      lastErr = err;
      const wait = RETRY_DELAYS[attempt];
      if (wait == null) break;
      console.warn(`  ${game} 第 ${attempt + 1} 次失败：${err.message}，${wait / 1000}s 后重试`);
      await sleep(wait);
    }
  }
  throw lastErr;
}

async function readExisting() {
  try {
    const raw = await readFile(DATA_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed?.draws) ? parsed.draws : [];
  } catch {
    return [];
  }
}

async function main() {
  await mkdir(DATA_DIR, { recursive: true });
  const existing = await readExisting();
  console.log(`本地已有 ${existing.length} 条记录\n`);

  const collected = [];
  const failed = [];

  for (const game of GAME_ORDER) {
    const label = GAME_SPEC[game].label;
    process.stdout.write(`拉取 ${label}(${game}) … `);
    try {
      const items = await fetchGame(game);
      collected.push(...items);
      console.log(`OK  ${items.length} 期，最新 ${items[0].code}（${items[0].date}）`);
    } catch (err) {
      failed.push(game);
      console.log(`FAIL  ${err.message}`);
    }
  }

  if (!collected.length) {
    console.error('\n全部玩法拉取失败，保留本地数据不变。');
    process.exitCode = 1;
    return;
  }

  // 分玩法合并，各自保留最近 KEEP_MAX 期
  const merged = [];
  for (const game of GAME_ORDER) {
    const before = existing.filter((d) => d.game === game);
    const after = collected.filter((d) => d.game === game);
    const list = mergeDraws(before, after).slice(0, KEEP_MAX);
    merged.push(...list);
  }

  const payload = {
    source: 'www.cwl.gov.cn',
    generatedAt: new Date().toISOString(),
    failedGames: failed,
    draws: merged,
  };

  // 原子写：先写临时文件再改名，避免中途断电留下半个 JSON
  const tmp = `${DATA_FILE}.tmp`;
  await writeFile(tmp, JSON.stringify(payload, null, 2), 'utf8');
  await rename(tmp, DATA_FILE);

  console.log(`\n完成：共 ${merged.length} 条 → ${DATA_FILE}`);
  console.log(`本次未能更新：${failed.length ? failed.join(', ') : '无'}`);
  if (failed.length) process.exitCode = 1;
}

main().catch((err) => {
  console.error('未捕获异常：', err);
  process.exitCode = 1;
});
