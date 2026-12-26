/**
 * 无浏览器冒烟测试：用最小 DOM / Canvas 桩执行 web/app.js 的完整启动与渲染路径。
 *
 * 覆盖四种视图：
 *   - 首页（四宫格入口）
 *   - 单玩法全屏面板（双色球 / 福彩3D / 快乐8）
 *   - 综合面板
 *   - AndroidBridge 数据通道
 *
 * 用法：npm run smoke
 */

import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

await import('../shared/core.js');
const FC = globalThis.FC;

// ---------------------------------------------------------------- Canvas 桩

const calls = [];

const ctx = new Proxy(
  {},
  {
    get(_t, prop) {
      return (...args) => {
        calls.push([String(prop), ...args]);
      };
    },
    set() {
      return true;
    },
  }
);

// ---------------------------------------------------------------- DOM 桩

function makeEl(tag) {
  const el = {
    tagName: String(tag).toUpperCase(),
    children: [],
    style: {},
    className: '',
    textContent: '',
    _html: '',
    width: 0,
    height: 0,
    appendChild(child) {
      el.children.push(child);
      return child;
    },
    addEventListener() {},
    getContext() {
      return ctx;
    },
    set innerHTML(v) {
      el._html = v;
      el.children.length = 0;
    },
    get innerHTML() {
      return el._html;
    },
  };
  return el;
}

const IDS = [
  'board',
  'tabs',
  'hint',
  'clock',
  'countdown',
  'syncState',
  'gameIdx',
  'stage',
  'debug',
  'viewport',
  'refreshBtn',
  'backBtn',
];

const noopTimer = () => 0;

// data.js 里写的是 window.__DATA__ = ...，Node 里没有 window，必须先注入
const dataSrc = await readFile(path.join(ROOT, 'web', 'data.js'), 'utf8');
const dataWindow = {};
new Function('window', dataSrc)(dataWindow);
if (!dataWindow.__DATA__) {
  console.error('data.js 未注入 window.__DATA__');
  process.exit(1);
}

const appSrc = await readFile(path.join(ROOT, 'web', 'app.js'), 'utf8');
const toolsSrc = await readFile(path.join(ROOT, 'web', 'tools.js'), 'utf8');

/**
 * 起一个干净的页面环境并执行 app.js。
 * @param {string} hash  例如 '#panel=ssq'
 * @param {object} extraWindow 额外注入（如 AndroidBridge）
 */
function runPage(hash, extraWindow) {
  calls.length = 0;

  const byId = {};
  for (const id of IDS) byId[id] = makeEl('div');

  const docListeners = {};
  const document = {
    readyState: 'complete',
    body: makeEl('body'),
    getElementById(id) {
      return byId[id] || null;
    },
    createElement(tag) {
      return makeEl(tag);
    },
    addEventListener(type, fn) {
      (docListeners[type] = docListeners[type] || []).push(fn);
    },
  };

  const window = {
    FC,
    __DATA__: dataWindow.__DATA__,
    innerWidth: 1920,
    innerHeight: 1080,
    devicePixelRatio: 2,
    location: { search: '', hash: hash || '' },
    screen: { width: 1920, height: 1080 },
    addEventListener() {},
    history: { pushState() {} },
  };
  if (extraWindow) Object.assign(window, extraWindow);

  new Function('window', toolsSrc)(window);

  const runApp = new Function(
    'window',
    'document',
    'navigator',
    'location',
    'setInterval',
    'setTimeout',
    'clearTimeout',
    'console',
    appSrc
  );
  runApp(
    window,
    document,
    { userAgent: 'smoke-test' },
    window.location,
    noopTimer,
    noopTimer,
    noopTimer,
    console
  );

  return {
    byId,
    calls: calls.slice(),
    window,
    press(key) {
      const ev = { key, preventDefault() {}, stopPropagation() {} };
      for (const fn of docListeners.keydown || []) fn(ev);
    },
  };
}

// ---------------------------------------------------------------- 断言工具

let failed = 0;
function check(cond, msg, extra) {
  if (cond) {
    console.log(`  OK   ${msg}`);
  } else {
    console.log(`  FAIL ${msg}${extra === undefined ? '' : '  → 实际 ' + extra}`);
    failed++;
  }
}

function labelTexts(stats) {
  return stats.children.map((c) => (c.children[0] ? c.children[0].textContent : ''));
}
function valueTexts(stats) {
  return stats.children.map((c) =>
    (c.children[1] ? c.children[1].children : []).map((x) => x.textContent).join(' ')
  );
}

function findTable(byId) {
  const board = byId.board;
  if (!board.children.length) return null;
  // 单玩法：board 直接是 tableCard；综合面板：board 第二个子节点是 tableCard
  if (board.className.indexOf('single-board') >= 0) return board.children[0];
  return board.children.find((c) => c.className.indexOf('matrix-table') >= 0) || null;
}

function canvasOf(table) {
  return table && table.children.find((x) => x.tagName === 'CANVAS');
}

// ================================================================ 首页

console.log('=== 首页（3+2 入口）===');
{
  const { byId, calls: c } = runPage('');
  const board = byId.board;

  check(board.className.indexOf('home-board') >= 0, 'board 为 home-board', board.className);
  check(byId.stage.className === 'mode-home', 'stage 为 mode-home', byId.stage.className);

  const wrap = board.children[0];
  const grid = wrap ? wrap.children.find((x) => x.className === 'home-grid') : null;
  check(!!grid, '存在入口容器');
  check(!!grid && grid.children.length === 6, '6 个入口', grid ? grid.children.length : 0);

  if (grid) {
    const titles = grid.children.map((t) => t.children[0].textContent);
    check(
      titles.join(',') === '综合面板,双色球,福彩3D,快乐8,七乐彩,常用工具',
      '入口顺序：综合面板 / 双色球 / 福彩3D / 快乐8 / 七乐彩 / 常用工具',
      titles.join(',')
    );
  }
  check(c.filter((x) => x[0] === 'arc').length === 0, '首页不绘制表格');
}

// ================================================================ 双色球单玩法

console.log('\n=== 双色球（单玩法全屏）===');
{
  const { byId, calls: c } = runPage('#panel=ssq');
  const board = byId.board;

  check(board.className === 'single-board', 'board 为 single-board', board.className);
  check(byId.stage.className === 'mode-single', 'stage 为 mode-single', byId.stage.className);
  check(board.children.length === 1, '只渲染表格卡片（无上期开奖条）', board.children.length);

  const table = findTable(byId);
  check(!!table && table.className.indexOf('matrix-table') >= 0, '表格卡片存在');

  const canvasEl = canvasOf(table);
  check(!!canvasEl, '含独立 canvas');

  const arcs = c.filter((x) => x[0] === 'arc');
  const texts = c.filter((x) => x[0] === 'fillText');
  // 新版双色球用「数字 + 小格子」，不再画圆点
  check(arcs.length === 0, '新双色球不画圆点', arcs.length);
  check(texts.length === 290, '文本 290 = 表头 50 + 期数 30 + 号码 210', texts.length);

  const W = canvasEl ? parseFloat(canvasEl.style.width) : 0;
  const H = canvasEl ? parseFloat(canvasEl.style.height) : 0;
  check(W === 1864, '画布宽 1864（全屏版）', W);
  check(H === 1016, '画布高 1016（全屏版）', H);

  const oob = texts.filter((x) => !(x[2] >= 0 && x[2] <= W && x[3] >= 0 && x[3] <= H));
  check(oob.length === 0, '文字坐标在画布内', oob.length);
}

// ================================================================ 快乐8单玩法

console.log('\n=== 快乐8（单玩法全屏）===');
{
  const { byId, calls: c } = runPage('#panel=kl8');
  const board = byId.board;

  check(board.className === 'single-board', 'board 为 single-board', board.className);
  check(board.children.length === 1, '只渲染表格卡片', board.children.length);

  const canvasEl = canvasOf(findTable(byId));
  check(!!canvasEl, '含独立 canvas');

  const arcs = c.filter((x) => x[0] === 'arc');
  const texts = c.filter((x) => x[0] === 'fillText');
  // 新版快乐8用数字 + 分区底色，不再画圆点
  check(arcs.length === 0, '新快乐8不画圆点', arcs.length);
  check(texts.length === 711, '文本 711 = 表头 81 + 期数 30 + 号码 600', texts.length);

  const W = canvasEl ? parseFloat(canvasEl.style.width) : 0;
  const H = canvasEl ? parseFloat(canvasEl.style.height) : 0;
  // 104(期数) + 80×22(列) = 1864
  check(W === 1864, '画布宽 1864（全屏版）', W);
  check(H === 1008, '画布高 1008（全屏版）', H);

  // 8 个分区，每区 10×22 = 220 宽
  const zoneStarts = [104, 324, 544, 764, 984, 1204, 1424, 1644];
  let inZone = 0;
  const numTexts = texts.filter((t) => /^\d{2}$/.test(String(t[1])) && t[2] >= 104);
  for (const t of numTexts) {
    if (zoneStarts.some((s) => t[2] >= s && t[2] <= s + 220)) inZone++;
  }
  check(
    inZone === numTexts.length,
    '所有号码都落在八个区域内',
    inZone + '/' + numTexts.length
  );
}

// ================================================================ 福彩3D单玩法

console.log('\n=== 福彩3D（单玩法全屏）===');
{
  const { byId, calls: c } = runPage('#panel=3d');
  const board = byId.board;

  check(board.className === 'single-board', 'board 为 single-board', board.className);
  check(board.children.length === 1, '只渲染表格卡片', board.children.length);

  const canvasEl = canvasOf(findTable(byId));
  check(!!canvasEl, '含独立 canvas');

  const arcs = c.filter((x) => x[0] === 'arc');
  const texts = c.filter((x) => x[0] === 'fillText');
  // 新版 3D 走势表用「数字 + 折线」，不再画圆点
  check(arcs.length === 0, '新 3D 表不画圆点（纯数字 + 折线）', arcs.length);

  const d3rows = dataWindow.__DATA__.draws
    .filter((d) => d.game === '3d')
    .sort((a, b) => (a.code < b.code ? 1 : -1))
    .slice(0, 30);
  const distinct = d3rows.reduce((s, d) => s + new Set(d.nums).size, 0);
  // 表头 116（16 个组/列标题 + 100 个子列标签），每行 19 项 + 组选分布去重数字
  const expectedTexts = 116 + 30 * 19 + distinct;
  check(
    texts.length === expectedTexts,
    `文本 ${expectedTexts} = 表头 116 + 30×19 + 去重 ${distinct}`,
    texts.length
  );

  const W = canvasEl ? parseFloat(canvasEl.style.width) : 0;
  const H = canvasEl ? parseFloat(canvasEl.style.height) : 0;
  // 50+64 + 40格×17 + 6格×18 + 34 + 51 + 28×14.5 + 170 + 51 + 40 + 40 = 1864
  check(W === 1864, '画布宽 1864（全屏版）', W);
  check(H === 986, '画布高 986（全屏版）', H);
}

// ================================================================ 七乐彩单玩法

console.log('\n=== 七乐彩（单玩法全屏）===');
{
  const { byId, calls: c } = runPage('#panel=qlc');
  const board = byId.board;

  check(board.className === 'single-board', 'board 为 single-board', board.className);
  check(board.children.length === 1, '只渲染表格卡片', board.children.length);

  const canvasEl = canvasOf(findTable(byId));
  check(!!canvasEl, '含独立 canvas');

  const arcs = c.filter((x) => x[0] === 'arc');
  const texts = c.filter((x) => x[0] === 'fillText');
  check(arcs.length === 0, '七乐彩不画圆点', arcs.length);
  check(
    texts.length === 304,
    '文本 304 = 表头 34 + 30×9（期号 + 7 基本号 + 1 特别号）',
    texts.length
  );

  const W = canvasEl ? parseFloat(canvasEl.style.width) : 0;
  const H = canvasEl ? parseFloat(canvasEl.style.height) : 0;
  check(W === 1866, '画布宽 1866（全屏版）', W);
  check(H === 1016, '画布高 1016（全屏版）', H);
}

// ================================================================ 常用工具

console.log('\n=== 常用工具 ===');
{
  const r = runPage('#panel=tools');
  const board = r.byId.board;

  check(r.byId.stage.className === 'mode-single', '工具面板 stage 为 mode-single', r.byId.stage.className);
  check(board.className === 'tools-board', 'board 为 tools-board', board.className);

  let wrap = board.children[0];
  let head = wrap.children.find((x) => x.className === 'tools-head');
  let tabs = head && head.children.find((x) => x.className === 'tools-tabs');
  check(!!tabs && tabs.children.length === 9, '9 个固定表格标签', tabs ? tabs.children.length : 0);
  check(tabs && tabs.children[0].className.indexOf('on') >= 0, '默认选中第一张表');

  let card = wrap.children.find((x) => x.className === 'tool-card');
  let tw = card && card.children.find((x) => x.className === 'tool-table-wrap');
  check(!!tw && tw._html.indexOf('<table') >= 0, '表格 HTML 已渲染');
  check(!!tw && tw._html.indexOf('1,240,320') >= 0, '双色球 20 红 × 16 蓝 = 1,240,320 元');

  r.press('ArrowRight');
  r.press('ArrowRight');
  r.press('ArrowRight');
  wrap = board.children[0];
  head = wrap.children.find((x) => x.className === 'tools-head');
  tabs = head.children.find((x) => x.className === 'tools-tabs');
  check(tabs.children[3].className.indexOf('on') >= 0, '左右键切换到第 4 张表', tabs.children[3].className);
  card = wrap.children.find((x) => x.className === 'tool-card');
  tw = card.children.find((x) => x.className === 'tool-table-wrap');
  check(
    !!tw && tw._html.indexOf('福彩3D和值与跨度对照表') >= 0,
    '标题为“福彩3D和值与跨度对照表”'
  );
  check(
    !!tw &&
      tw._html.indexOf('sumspan-box') >= 0 &&
      tw._html.indexOf('sumspan-title') >= 0,
    '标题直接写在表格上方，使用黄色加粗样式'
  );
  check(!!tw && tw._html.indexOf('跨度／和值') >= 0, '和值跨度矩阵已渲染');
  check(!!tw && tw._html.indexOf('sumspan-frame') >= 0, '红色外框已渲染');
  check(
    !!tw &&
      tw._html.indexOf('<span class="num-bao">000</span>') >= 0 &&
      tw._html.indexOf('<span class="num-bao">999</span>') >= 0,
    '0 跨豹子号 000 / 999 标蓝'
  );
  check(
    !!tw && tw._html.indexOf('hdr-even') >= 0 && tw._html.indexOf('hdr-odd') >= 0,
    '跨度和值的奇偶表头底色已区分'
  );
  check(
    !!tw && tw._html.indexOf('067<br>148<br><span class="num-pair">229</span>') >= 0,
    '和值 13 / 跨度 7 列出 067 148 229，其中 229 标红'
  );
  check(!!tw && tw._html.indexOf('<th class="rowhead">注数</th>') >= 0, '增加“注数”列');
  check(
    !!tw && tw._html.indexOf('<th class="rowhead hdr-odd">1</th><td class="total">18</td>') >= 0,
    '跨度 1 行注数 = 18'
  );
  check(
    !!tw && tw._html.indexOf('<th class="rowhead total">合计</th><td class="total">220</td>') >= 0,
    '底部合计行：总注数 220，逐列统计'
  );
}

console.log('\n=== 常用工具：双色球频度 ===');
{
  const r = runPage('#panel=tools');
  r.press('ArrowRight');
  const board = r.byId.board;
  const wrap = board.children[0];
  const head = wrap.children.find((x) => x.className === 'tools-head');
  const tabs = head.children.find((x) => x.className === 'tools-tabs');
  check(tabs.children[1].textContent === '双色球频度', '新增“双色球频度”标签', tabs.children[1].textContent);
  check(tabs.children[1].className.indexOf('on') >= 0, '左右键切换到双色球频度表', tabs.children[1].className);

  const card = wrap.children.find((x) => x.className === 'tool-card');
  const tw = card.children.find((x) => x.className === 'tool-table-wrap');
  const freqTitle = card.children.find((x) => x.className === 'tool-title');
  check(!!freqTitle && freqTitle.textContent.indexOf('柱状图') >= 0, '频度表改为柱状图标题');
  check(!!tw && tw._html.indexOf('统计范围：最近 100 期') >= 0, '频度表统计最近 100 期');
  check(!!tw && tw._html.indexOf('红球（共 600 次）') >= 0, '红球 100 期合计 600 次');
  check(!!tw && tw._html.indexOf('蓝球（共 100 次）') >= 0, '蓝球 100 期合计 100 次');
  check(
    !!tw &&
      tw._html.indexOf('freq-chart freq-red') >= 0 &&
      tw._html.indexOf('freq-chart freq-blue') >= 0,
    '红蓝球柱状图已渲染'
  );
  const bars = tw ? (tw._html.match(/class="freq-bar"/g) || []).length : 0;
  check(bars === 49, '柱状图共 49 根柱（红 33 + 蓝 16）', bars);
}

console.log('\n=== 常用工具：3D频度 / 快乐8频度 ===');
{
  const r = runPage('#panel=tools');
  const board = r.byId.board;
  for (let i = 0; i < 4; i++) r.press('ArrowRight');
  let wrap = board.children[0];
  let head = wrap.children.find((x) => x.className === 'tools-head');
  let tabs = head.children.find((x) => x.className === 'tools-tabs');
  check(tabs.children[4].textContent === '3D频度', '新增“3D频度”标签', tabs.children[4].textContent);
  check(tabs.children[4].className.indexOf('on') >= 0, '左右键切换到 3D 频度图', tabs.children[4].className);

  let card = wrap.children.find((x) => x.className === 'tool-card');
  let tw = card.children.find((x) => x.className === 'tool-table-wrap');
  const title3d = card.children.find((x) => x.className === 'tool-title');
  check(!!title3d && title3d.textContent.indexOf('百 / 十 / 个位') >= 0, '3D 频度标题区分百十个位');
  check(!!tw && tw._html.indexOf('统计范围：最近 100 期') >= 0, '3D 频度统计最近 100 期');
  check(!!tw && tw._html.indexOf('百位（共 100 次）') >= 0, '3D 百位合计 100 次');
  check(!!tw && tw._html.indexOf('十位（共 100 次）') >= 0, '3D 十位合计 100 次');
  check(!!tw && tw._html.indexOf('个位（共 100 次）') >= 0, '3D 个位合计 100 次');
  check(!!tw && tw._html.indexOf('共 300 次') >= 0, '3D 数字 100 期合计 300 次');
  const posCharts = tw ? (tw._html.match(/freq-chart freq-3d/g) || []).length : 0;
  check(posCharts === 3, '3D 分百位/十位/个位三张柱状图', posCharts);
  let bars = tw ? (tw._html.match(/class="freq-bar"/g) || []).length : 0;
  check(bars === 30, '3D 共 30 根数字柱（每位 10 个数字）', bars);

  r.press('ArrowRight');
  r.press('ArrowRight');
  wrap = board.children[0];
  head = wrap.children.find((x) => x.className === 'tools-head');
  tabs = head.children.find((x) => x.className === 'tools-tabs');
  check(tabs.children[6].textContent === '快乐8频度', '新增“快乐8频度”标签', tabs.children[6].textContent);
  check(tabs.children[6].className.indexOf('on') >= 0, '左右键切换到快乐8频度图', tabs.children[6].className);

  card = wrap.children.find((x) => x.className === 'tool-card');
  tw = card.children.find((x) => x.className === 'tool-table-wrap');
  check(!!tw && tw._html.indexOf('统计范围：最近 100 期') >= 0, '快乐8 频度统计最近 100 期');
  const zones = tw ? (tw._html.match(/freq-chart freq-zone/g) || []).length : 0;
  check(zones === 8, '快乐8 分 8 个区域', zones);
  bars = tw ? (tw._html.match(/class="freq-bar"/g) || []).length : 0;
  check(bars === 80, '快乐8 共 80 根号码柱', bars);
  check(!!tw && tw._html.indexOf('共 2000 次') >= 0, '快乐8 100 期合计 2000 次');
}

// ================================================================ 综合面板

console.log('\n=== 综合面板 ===');
{
  const { byId, calls: c } = runPage('#panel=composite');
  const board = byId.board;

  check(board.className.indexOf('table-mode') >= 0, 'board 为 table-mode', board.className);
  check(board.children.length === 2, '上期开奖条 + 走势表两个子节点', board.children.length);

  const canvasEl = canvasOf(findTable(byId));
  const W = canvasEl ? parseFloat(canvasEl.style.width) : 0;
  check(W === 1803, '综合面板双色球画布宽 1803（紧凑版）', W);

  check(c.filter((x) => x[0] === 'arc').length === 0, '综合面板双色球不画圆点', c.filter((x) => x[0] === 'arc').length);
}

// ================================================================ 遥控器操作

console.log('\n=== 遥控器操作 ===');
{
  // 综合面板：上键聚焦标签栏，左移到首页，确定进入
  const r = runPage('#panel=composite');
  r.press('ArrowUp');
  r.press('ArrowLeft');
  const homeTab = r.byId.tabs.children[0];
  check(
    !!homeTab && homeTab.className.indexOf('focus') >= 0,
    '上键聚焦标签栏 + 左移到首页',
    homeTab && homeTab.className
  );
  r.press('Enter');
  check(r.byId.stage.className === 'mode-home', '确定键进入首页', r.byId.stage.className);

  // 遥控器返回键（原生转发的 window.onNativeBack）
  const r2 = runPage('#panel=ssq');
  r2.window.onNativeBack();
  check(r2.byId.stage.className === 'mode-home', '返回键从单玩法回首页', r2.byId.stage.className);

  const r3 = runPage('#panel=composite');
  r3.window.onNativeBack();
  check(r3.byId.stage.className === 'mode-home', '返回键从综合面板回首页', r3.byId.stage.className);

  // 不按上键：综合面板左右键循环里包含首页
  const r4 = runPage('#panel=composite');
  r4.press('ArrowLeft');
  check(r4.byId.stage.className === 'mode-home', '综合面板左键从双色球直接回首页', r4.byId.stage.className);

  const r5 = runPage('#panel=composite');
  r5.press('ArrowRight');
  check(r5.byId.stage.className !== 'mode-home', '综合面板右键仍可切换玩法', r5.byId.stage.className);

  // 首页 5 个入口的 3+2 方向导航
  const r6 = runPage('');
  r6.press('ArrowRight');
  r6.press('ArrowDown');
  const wrap = r6.byId.board.children[0];
  const grid = wrap.children.find((x) => x.className === 'home-grid');
  const sel = grid.children.findIndex((t) => t.className.indexOf('sel') >= 0);
  check(sel === 4, '首页 3×2 导航：右→下选中第 5 个入口（七乐彩）', sel);
  r6.press('ArrowRight');
  const grid2 = r6.byId.board.children[0].children.find((x) => x.className === 'home-grid');
  const sel2 = grid2.children.findIndex((t) => t.className.indexOf('sel') >= 0);
  check(sel2 === 5, '首页 3×2 导航：可选中常用工具', sel2);

  // 综合面板：上键两次聚焦刷新按钮，确定触发刷新
  let refreshed = false;
  const r7 = runPage('#panel=composite', {
    AndroidBridge: {
      refresh() {
        refreshed = true;
      },
    },
  });
  r7.press('ArrowUp');
  r7.press('ArrowUp');
  check(
    r7.byId.refreshBtn.className.indexOf('focus') >= 0,
    '上键两次聚焦刷新按钮',
    r7.byId.refreshBtn.className
  );
  r7.press('Enter');
  check(refreshed, '确定键触发刷新', refreshed);
}

// ================================================================ APK 数据通道

console.log('\n=== APK 数据通道（AndroidBridge）===');
{
  const rawSsq = JSON.stringify({
    state: 0,
    result: [
      {
        code: '2026142',
        date: '2026-12-10(四)',
        week: '四',
        red: '01,03,05,15,21,22',
        blue: '08',
        sales: '400318746',
        poolmoney: '1236129561',
        prizegrades: [
          { type: 1, typenum: '4', typemoney: '9162729' },
          { type: 2, typenum: '85', typemoney: '244866' },
        ],
      },
    ],
  });

  const payload = JSON.stringify({
    source: 'www.cwl.gov.cn',
    fetchedAt: '2026-12-13T10:00:00+08:00',
    raw: { ssq: rawSsq },
  });

  const { byId, calls: c } = runPage('#panel=composite', {
    __DATA__: undefined,
    AndroidBridge: { getData: () => payload },
  });

  const board = byId.board;
  check(board.children.length === 2, '用裸响应也能渲染出上期开奖 + 走势表', board.children.length);

  const strip = board.children[0];
  const stats = strip ? strip.children.find((x) => x.className.indexOf('ls-stats') >= 0) : null;
  if (stats) {
    const vals = valueTexts(stats);
    check(vals[0].indexOf('4 注') >= 0, '从裸响应解析出一等奖注数', vals[0]);
    console.log('        ' + vals.join('   |   '));
  } else {
    check(false, '统计区存在');
  }
  check(c.filter((x) => x[0] === 'fillText').length > 0, '仅 1 期数据时表格正常绘制文字', c.filter((x) => x[0] === 'fillText').length);
}

console.log('');
if (failed) {
  console.log(`失败 ${failed} 项`);
  process.exitCode = 1;
} else {
  console.log('全部通过');
}
