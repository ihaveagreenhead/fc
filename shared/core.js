/**
 * 核心纯函数模块：玩法规格、开奖时间表、响应归一化、频度计算。
 *
 * 同时被两处使用，保证「开发期算出来的数」与「电视上显示的数是同一套逻辑」：
 *   - Node（pipeline/*.mjs）:  import '../shared/core.js' 后取 globalThis.FC
 *   - 浏览器（web/*.js）    :  <script src="../shared/core.js"> 后取 window.FC
 *
 * 因此本文件必须是「经典脚本 + IIFE」：不能出现 import/export，也不能用会被
 * 老 WebView 卡住的语法（可选链、空值合并一律不用）。
 */

(function (root) {
  'use strict';

  // ---------------------------------------------------------------- 玩法规格

  var GAME_SPEC = {
    ssq: {
      key: 'ssq',
      label: '双色球',
      pick: 6,
      min: 1,
      max: 33,
      blue: { min: 1, max: 16 },
      positions: 0, // 组合型，展示时升序
      listLen: 10,
    },
    '3d': {
      key: '3d',
      label: '福彩3D',
      pick: 3,
      min: 0,
      max: 9,
      blue: null,
      positions: 3, // 百位 / 十位 / 个位，不可排序
      // 左栏可用高度约 476px，每行约 46px，15 行会溢出被裁掉，取 10 行
      listLen: 10,
    },
    kl8: {
      key: 'kl8',
      label: '快乐8',
      pick: 20,
      min: 1,
      max: 80,
      blue: null,
      positions: 0,
      listLen: 5,
    },
    qlc: {
      key: 'qlc',
      label: '七乐彩',
      pick: 7,
      min: 1,
      max: 30,
      blue: { min: 1, max: 30 },
      positions: 0,
      listLen: 10,
    },
  };

  var GAME_ORDER = ['ssq', '3d', 'kl8', 'qlc'];

  // ---------------------------------------------------------------- 开奖时间表

  // JS getDay(): 0=周日, 1=周一 … 6=周六
  var DRAW_SCHEDULE = {
    ssq: { days: [0, 2, 4], time: '21:15' },
    '3d': { days: [0, 1, 2, 3, 4, 5, 6], time: '21:15' },
    kl8: { days: [0, 1, 2, 3, 4, 5, 6], time: '21:30' },
    qlc: { days: [1, 3, 5], time: '21:15' },
  };

  function nextDrawAt(game, now) {
    var sch = DRAW_SCHEDULE[game];
    if (!sch) return null;
    now = now || new Date();
    var parts = sch.time.split(':');
    var hh = Number(parts[0]);
    var mm = Number(parts[1]);
    for (var i = 0; i <= 8; i++) {
      var d = new Date(now.getTime());
      d.setDate(d.getDate() + i);
      d.setHours(hh, mm, 0, 0);
      if (sch.days.indexOf(d.getDay()) < 0) continue;
      if (d.getTime() > now.getTime()) return d;
    }
    return null;
  }

  // ---------------------------------------------------------------- 归一化

  function parseNumList(raw) {
    if (raw === null || raw === undefined || raw === '') return [];
    return String(raw)
      .split(',')
      .map(function (s) {
        return Number(String(s).trim());
      })
      .filter(function (n) {
        return Number.isInteger(n);
      });
  }

  function toNum(raw) {
    if (raw === null || raw === undefined || raw === '') return null;
    var n = Number(String(raw).trim());
    return isFinite(n) ? n : null;
  }

  function parseDate(raw) {
    var m = String(raw === null || raw === undefined ? '' : raw).match(/^(\d{4}-\d{2}-\d{2})/);
    return m ? m[1] : null;
  }

  /**
   * 官方接口单条记录 -> 内部结构。校验失败返回 null（宽进严出，
   * 避免一条脏数据污染整批）。
   */
  function normalizeNotice(game, item) {
    var spec = GAME_SPEC[game];
    if (!spec || !item) return null;

    var code = String(item.code === null || item.code === undefined ? '' : item.code).trim();
    if (!/^\d{5,9}$/.test(code)) return null;

    var date = parseDate(item.date);
    if (!date) return null;

    var nums = parseNumList(item.red);
    if (nums.length !== spec.pick) return null;
    for (var i = 0; i < nums.length; i++) {
      if (nums[i] < spec.min || nums[i] > spec.max) return null;
    }
    if (spec.positions === 0) {
      nums = nums.slice().sort(function (a, b) {
        return a - b;
      });
    }

    var blue = null;
    if (spec.blue) {
      var b = parseNumList(item.blue);
      if (b.length !== 1) return null;
      if (b[0] < spec.blue.min || b[0] > spec.blue.max) return null;
      blue = b[0];
    }

    var week = item.week === null || item.week === undefined ? '' : String(item.week);

    // 奖级明细：官方字段为 type(1..n) / typenum(注数) / typemoney(单注奖金)。
    // 快乐8 的 type 是 "x10z10" 这类字符串，本模块只保留数值型（双色球、3D）。
    var grades = [];
    var rawGrades = item.prizegrades;
    if (Array.isArray(rawGrades)) {
      for (var gi = 0; gi < rawGrades.length; gi++) {
        var gr = rawGrades[gi];
        if (!gr) continue;
        var gt = Number(gr.type);
        if (!isFinite(gt)) continue;
        var gnum = toNum(gr.typenum);
        var gmoney = toNum(gr.typemoney);
        // 官方对未开出的奖级返回空串，这类记录直接跳过
        if (gnum === null && gmoney === null) continue;
        grades.push({ type: gt, num: gnum, money: gmoney });
      }
    }

    return {
      game: game,
      code: code,
      date: date,
      week: week.trim(),
      nums: nums,
      blue: blue,
      sales: toNum(item.sales),
      pool: toNum(item.poolmoney),
      grades: grades,
    };
  }

  /** 合并两批记录：按 code 去重（新覆盖旧），按期号倒序 */
  function mergeDraws(existing, incoming) {
    var byCode = new Map();
    var i;
    for (i = 0; i < (existing || []).length; i++) byCode.set(existing[i].code, existing[i]);
    for (i = 0; i < (incoming || []).length; i++) byCode.set(incoming[i].code, incoming[i]);
    var out = [];
    byCode.forEach(function (v) {
      out.push(v);
    });
    return out.sort(function (a, b) {
      return a.code < b.code ? 1 : a.code > b.code ? -1 : 0;
    });
  }

  // ---------------------------------------------------------------- 频度计算

  function range(min, max) {
    var out = [];
    for (var i = min; i <= max; i++) out.push(i);
    return out;
  }

  function countIn(numsList, n) {
    var c = 0;
    for (var i = 0; i < numsList.length; i++) if (numsList[i] === n) c++;
    return c;
  }

  /**
   * 出现次数 + 当前遗漏。
   * - count 在「统计窗口」内计算
   * - miss 在「全部历史」内计算，避免窗口外更长的遗漏被截断
   */
  function buildFreq(candidates, draws, windowSize, getter) {
    var win = draws.slice(0, windowSize);
    return candidates.map(function (n) {
      var count = 0;
      for (var i = 0; i < win.length; i++) {
        var v = getter(win[i]);
        if (Array.isArray(v)) count += countIn(v, n);
        else if (v === n) count += 1;
      }
      var miss = 0;
      for (var j = 0; j < draws.length; j++) {
        var v2 = getter(draws[j]);
        var hit = Array.isArray(v2) ? v2.indexOf(n) >= 0 : v2 === n;
        if (hit) break;
        miss++;
      }
      return { n: n, count: count, miss: miss };
    });
  }

  /**
   * 计算某玩法频度快照。
   * @param {string} game
   * @param {Array} draws 按期号倒序（第 0 条最新）
   * @param {number} windowSize
   */
  function computeFreq(game, draws, windowSize) {
    var spec = GAME_SPEC[game];
    if (!spec) return null;
    var list = (draws || []).filter(function (d) {
      return d.game === game;
    });
    if (windowSize === null || windowSize === undefined) windowSize = 30;
    var win = Math.min(windowSize, list.length);

    var candidates = range(spec.min, spec.max);
    var result = {
      window: win,
      expected: { red: null, blue: null },
      red: buildFreq(candidates, list, win, function (d) {
        return d.nums;
      }),
      blue: null,
      positions: null,
    };

    var span = spec.max - spec.min + 1;

    if (spec.blue) {
      result.expected.blue = win / (spec.blue.max - spec.blue.min + 1);
      result.blue = buildFreq(range(spec.blue.min, spec.blue.max), list, win, function (d) {
        return d.blue;
      });
    }

    if (spec.positions > 0) {
      // 3D：每位 0-9 独立统计，期望 win/10
      result.expected.red = (win * spec.positions) / span;
      result.positions = [];
      for (var p = 0; p < spec.positions; p++) {
        (function (pos) {
          result.positions.push(
            buildFreq(candidates, list, win, function (d) {
              return d.nums[pos];
            })
          );
        })(p);
      }
    } else {
      result.expected.red = (win * spec.pick) / span;
    }

    return result;
  }

  /** 偏离度：实际 / 期望，供前端着色。期望为 0 时返回 0 */
  function deviation(count, expected) {
    if (!expected || expected <= 0) return 0;
    return count / expected;
  }

  // ---------------------------------------------------------------- 派生指标

  function sumOf(nums) {
    var s = 0;
    for (var i = 0; i < nums.length; i++) s += nums[i];
    return s;
  }

  function spanOf(nums) {
    if (!nums.length) return 0;
    return Math.max.apply(null, nums) - Math.min.apply(null, nums);
  }

  function oddEven(nums) {
    var odd = 0;
    for (var i = 0; i < nums.length; i++) if (nums[i] % 2 === 1) odd++;
    return { odd: odd, even: nums.length - odd };
  }

  /** 3D 形态：豹子（三同）/ 组三（两同）/ 组六（全不同） */
  function d3Shape(nums) {
    if (nums.length !== 3) return '';
    if (nums[0] === nums[1] && nums[1] === nums[2]) return '豹子';
    if (nums[0] === nums[1] || nums[1] === nums[2] || nums[0] === nums[2]) return '组三';
    return '组六';
  }

  /** 3D 大小：5-9 为大，0-4 为小 */
  function bigSmall(nums) {
    var big = 0;
    for (var i = 0; i < nums.length; i++) if (nums[i] >= 5) big++;
    return { big: big, small: nums.length - big };
  }

  /**
   * 3D 复隔中：统计本期 3 个数字里
   *   复 —— 上一期开奖号码中出现过
   *   隔 —— 上上期出现过、但上一期没出现
   *   中 —— 前两期都没出现
   */
  function fgmCounts(nums, prevNums, prev2Nums) {
    var fu = 0;
    var ge = 0;
    var zhong = 0;
    for (var i = 0; i < nums.length; i++) {
      var d = nums[i];
      if (prevNums && prevNums.indexOf(d) >= 0) fu++;
      else if (prev2Nums && prev2Nums.indexOf(d) >= 0) ge++;
      else zhong++;
    }
    return { fu: fu, ge: ge, zhong: zhong };
  }

  /** 生成看板所需的完整快照 */
  function buildSnapshot(allDraws, windowSize, now) {
    now = now || new Date();
    if (windowSize === null || windowSize === undefined) windowSize = 30;
    var games = {};
    for (var k = 0; k < GAME_ORDER.length; k++) {
      var key = GAME_ORDER[k];
      var list = (allDraws || [])
        .filter(function (d) {
          return d.game === key;
        })
        .sort(function (a, b) {
          return a.code < b.code ? 1 : -1;
        });
      var spec = GAME_SPEC[key];
      var nd = nextDrawAt(key, now);
      games[key] = {
        key: key,
        label: spec.label,
        latest: list.length ? list[0] : null,
        recent: list.slice(0, spec.listLen),
        freq: list.length ? computeFreq(key, list, windowSize) : null,
        nextDrawAt: nd ? nd.toISOString() : null,
      };
    }
    return { generatedAt: now.toISOString(), window: windowSize, games: games };
  }

  /**
   * APK 里原生层只负责把官方接口的原始响应存下来（不解析），
   * 由这里统一归一化。这样原生侧不需要重复实现一套解析逻辑，
   * 数据口径始终只有 core.js 这一个真相来源。
   *
   * @param {Object} rawMap { ssq: "<json string>", "3d": "...", kl8: "..." }
   */
  function buildDrawsFromRaw(rawMap) {
    var out = [];
    if (!rawMap) return out;
    for (var game in rawMap) {
      if (!GAME_SPEC[game]) continue;
      var txt = rawMap[game];
      if (!txt) continue;
      var obj = null;
      try {
        obj = typeof txt === 'string' ? JSON.parse(txt) : txt;
      } catch (e) {
        continue;
      }
      var list = obj && obj.result;
      if (!Array.isArray(list)) continue;
      for (var i = 0; i < list.length; i++) {
        var n = normalizeNotice(game, list[i]);
        if (n) out.push(n);
      }
    }
    return out;
  }

  root.FC = {
    GAME_SPEC: GAME_SPEC,
    GAME_ORDER: GAME_ORDER,
    DRAW_SCHEDULE: DRAW_SCHEDULE,
    nextDrawAt: nextDrawAt,
    normalizeNotice: normalizeNotice,
    mergeDraws: mergeDraws,
    computeFreq: computeFreq,
    deviation: deviation,
    sumOf: sumOf,
    spanOf: spanOf,
    oddEven: oddEven,
    d3Shape: d3Shape,
    bigSmall: bigSmall,
    fgmCounts: fgmCounts,
    buildSnapshot: buildSnapshot,
    buildDrawsFromRaw: buildDrawsFromRaw,
  };
})(
  typeof globalThis !== 'undefined'
    ? globalThis
    : typeof window !== 'undefined'
      ? window
      : this
);
