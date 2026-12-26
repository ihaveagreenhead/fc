/**
 * 看板渲染层：零依赖原生实现，三个玩法统一为「上期开奖条 + 走势表」。
 *
 * 数据从 window.__DATA__ 读取（由 pipeline/build-data.mjs 生成），
 * 将来在 APK 里改由 JSBridge 注入，渲染逻辑不变。
 *
 * 表格全部用 Canvas 手绘：坐标由常量算定，不依赖 DOM 测量，
 * 也不需要为上千个格子创建 DOM 节点。
 */

(function () {
  'use strict';

  var FC = window.FC;
  if (!FC) {
    document.body.textContent = 'shared/core.js 未加载';
    return;
  }

  var FONT = '"PingFang SC","Microsoft YaHei",sans-serif';

  var POS_COLORS = ['#1971c2', '#2f9e44', '#e8590c']; // 百 / 十 / 个

  var state = {
    game: 'ssq',
    draws: [],
    snapshot: null,
    lastSyncAt: null,
    source: '',
    mode: 'home', // home | panel
    panel: 'composite', // composite | ssq | 3d | kl8
    menuSel: 0,
    tabFocus: -1, // 综合面板标签栏遥控焦点：0=首页，1..3=玩法
    refreshFocus: false, // 综合面板刷新按钮遥控焦点
    tool: 0, // 常用工具当前表格
  };

  var debugOn = false;
  var refreshing = false;

  // ---------------------------------------------------------------- 工具

  function $(id) {
    return document.getElementById(id);
  }

  function el(tag, cls, text) {
    var d = document.createElement(tag);
    if (cls) d.className = cls;
    if (text !== undefined && text !== null) d.textContent = String(text);
    return d;
  }

  function pad2(n) {
    n = Number(n);
    return n < 10 ? '0' + n : String(n);
  }

  function fmtClock(d) {
    return pad2(d.getHours()) + ':' + pad2(d.getMinutes()) + ':' + pad2(d.getSeconds());
  }

  function fmtStamp(iso) {
    if (!iso) return '无记录';
    var d = new Date(iso);
    if (isNaN(d.getTime())) return '无记录';
    return (
      pad2(d.getMonth() + 1) +
      '-' +
      pad2(d.getDate()) +
      ' ' +
      pad2(d.getHours()) +
      ':' +
      pad2(d.getMinutes())
    );
  }

  function fmtMoney(v) {
    if (v === null || v === undefined || isNaN(v)) return '—';
    if (v >= 1e8) return (v / 1e8).toFixed(2) + ' 亿';
    if (v >= 1e4) return (v / 1e4).toFixed(1) + ' 万';
    return Math.round(v) + ' 元';
  }

  function disc(ctx, x, y, r, fill) {
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fillStyle = fill;
    ctx.fill();
  }

  /**
   * 取某玩法最近 N 期，返回正序：最旧的一期在第一行，最新的一期在最后一行。
   * 先按倒序取最新 N 期，再翻转 —— 直接正序取会拿到最旧的 N 期。
   */
  function latestRows(game, limit) {
    return state.draws
      .filter(function (d) {
        return d.game === game;
      })
      .sort(function (a, b) {
        return a.code < b.code ? 1 : -1;
      })
      .slice(0, limit)
      .reverse();
  }

  function hm(ctx, x, y, text) {
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, x, y);
  }

  // ---------------------------------------------------------------- 布局常量

  // 双色球：期数 88 + 33 红 + 16 蓝，列宽 35 → 1803
  var SSQ = { PERIOD_W: 88, COL_W: 35, RED_N: 33, BLUE_N: 16, HEAD_H: 34, ROW_H: 22, ROWS: 30 };
  SSQ.W = SSQ.PERIOD_W + (SSQ.RED_N + SSQ.BLUE_N) * SSQ.COL_W;
  SSQ.H = SSQ.HEAD_H + SSQ.ROWS * SSQ.ROW_H;
  SSQ.SEP_X = SSQ.PERIOD_W + SSQ.RED_N * SSQ.COL_W;

  // 快乐8：80 个号码分 8 个区（每区 10 个），每区浅色底 + 红色分区线
  var KL8 = {
    PERIOD_W: 80,
    COL_W: 21.5,
    N: 80,
    ZONES: 8,
    PER_ZONE: 10,
    ZONE_GAP: 0,
    HEAD_H: 30,
    ROW_H: 22,
    ROWS: 30,
  };
  KL8.W = KL8.PERIOD_W + KL8.N * KL8.COL_W + (KL8.ZONES - 1) * KL8.ZONE_GAP;
  KL8.H = KL8.HEAD_H + KL8.ROWS * KL8.ROW_H;

  function kl8ZoneStart(z) {
    return KL8.PERIOD_W + z * (KL8.PER_ZONE * KL8.COL_W + KL8.ZONE_GAP);
  }
  function kl8X(n) {
    var idx = n - 1;
    var z = Math.floor(idx / KL8.PER_ZONE);
    return kl8ZoneStart(z) + (idx % KL8.PER_ZONE) * KL8.COL_W + KL8.COL_W / 2;
  }

  // 3D 完整走势图（对齐参考图）：
  // 期号 | 开奖号 | 0-9组选分布 | 百位 | 十位 | 个位 | 012路 | 复隔中 | 跨度
  //      | 和值 | 和值余数 | 和值走势图 | 和值尾数分布 | 和尾余数 | 奇偶比 | 大小比
  var D3 = {
    PERIOD_W: 50,
    CODE_W: 64,
    CELL_W: 17,
    DIGIT_W: 18,
    SUM_W: 34,
    TREND_W: 14.5,
    TAIL_W: 17,
    ODD_W: 40,
    BIG_W: 40,
    HEAD_H: 56,
    ROW_H: 31,
    ROWS: 30,
    F_HEAD: 12,
    F_SUB: 9,
    F_PERIOD: 13,
    F_CODE: 21,
    F_CELL: 11,
    F_TREND: 10.5,
    F_SMALL: 11,
    Y1: 17,
    Y2: 38,
  };

  // 七乐彩：期数 + 1-30，小号区 / 中号区 / 大号区 各 10 列
  var QLC = {
    PERIOD_W: 80,
    COL_W: 57.4,
    N: 30,
    ZONES: 3,
    PER_ZONE: 10,
    HEAD_H: 54,
    ROW_H: 21,
    ROWS: 30,
    F_HEAD: 13,
    F_SUB: 10,
    F_PERIOD: 14,
    F_NUM: 15,
    Y1: 15,
    Y2: 36,
  };

  // 两套几何：compact 用于综合面板，full 用于单玩法全屏面板。
  // 字号、圆点半径、行高、表头高都在这里切换，绘图表只读这些字段。
  var GEO = {
    compact: {
      ssq: { PERIOD_W: 88, COL_W: 35, HEAD_H: 34, ROW_H: 22, R: 10, F_HEAD: 14, F_PERIOD: 15, F_NUM: 14 },
      kl8: { PERIOD_W: 80, COL_W: 21.5, ZONE_GAP: 0, HEAD_H: 30, ROW_H: 22, R: 9, F_HEAD: 12, F_PERIOD: 14, F_NUM: 12 },
      d3: {
        PERIOD_W: 48, CODE_W: 60, CELL_W: 16.5, DIGIT_W: 16, SUM_W: 32,
        TREND_W: 13.5, TAIL_W: 16.5, ODD_W: 36, BIG_W: 36,
        HEAD_H: 54, ROW_H: 21,
        F_HEAD: 10, F_SUB: 8, F_PERIOD: 11, F_CODE: 18, F_CELL: 10, F_TREND: 9.5, F_SMALL: 10,
        Y1: 15, Y2: 35,
      },
      qlc: {
        PERIOD_W: 80, COL_W: 57.4, HEAD_H: 54, ROW_H: 21,
        F_HEAD: 13, F_SUB: 10, F_PERIOD: 14, F_NUM: 15,
        Y1: 15, Y2: 36,
      },
    },
    full: {
      ssq: { PERIOD_W: 100, COL_W: 36, HEAD_H: 56, ROW_H: 32, R: 14, F_HEAD: 18, F_PERIOD: 19, F_NUM: 19 },
      kl8: {
        PERIOD_W: 104, COL_W: 22, ZONE_GAP: 0, HEAD_H: 48, ROW_H: 32, R: 10.5,
        F_HEAD: 13, F_PERIOD: 16, F_NUM: 13,
      },
      d3: {
        PERIOD_W: 50, CODE_W: 64, CELL_W: 17, DIGIT_W: 18, SUM_W: 34,
        TREND_W: 14.5, TAIL_W: 17, ODD_W: 40, BIG_W: 40,
        HEAD_H: 56, ROW_H: 31,
        F_HEAD: 12, F_SUB: 9, F_PERIOD: 13, F_CODE: 21, F_CELL: 11, F_TREND: 10.5, F_SMALL: 11,
        Y1: 17, Y2: 38,
      },
      qlc: {
        PERIOD_W: 96, COL_W: 59, HEAD_H: 56, ROW_H: 32,
        F_HEAD: 18, F_SUB: 12, F_PERIOD: 18, F_NUM: 20,
        Y1: 18, Y2: 41,
      },
    },
  };

  function recalcGeometry() {
    SSQ.W = SSQ.PERIOD_W + (SSQ.RED_N + SSQ.BLUE_N) * SSQ.COL_W;
    SSQ.H = SSQ.HEAD_H + SSQ.ROWS * SSQ.ROW_H;
    SSQ.SEP_X = SSQ.PERIOD_W + SSQ.RED_N * SSQ.COL_W;

    KL8.W = KL8.PERIOD_W + KL8.N * KL8.COL_W + (KL8.ZONES - 1) * KL8.ZONE_GAP;
    KL8.H = KL8.HEAD_H + KL8.ROWS * KL8.ROW_H;

    var x = D3.PERIOD_W + D3.CODE_W;
    D3.X_CODE = D3.PERIOD_W;
    D3.X_DIST = x; x += 10 * D3.CELL_W;
    D3.X_POS0 = x; x += 10 * D3.CELL_W;
    D3.X_POS1 = x; x += 10 * D3.CELL_W;
    D3.X_POS2 = x; x += 10 * D3.CELL_W;
    D3.X_LU = x; x += 3 * D3.DIGIT_W;
    D3.X_FGM = x; x += 3 * D3.DIGIT_W;
    D3.X_SPAN = x; x += 10 * D3.CELL_W;
    D3.X_SUM = x; x += D3.SUM_W;
    D3.X_SUMR = x; x += 3 * D3.CELL_W;
    D3.X_TREND = x; x += 28 * D3.TREND_W;
    D3.X_TAIL = x; x += 10 * D3.TAIL_W;
    D3.X_TAILR = x; x += 3 * D3.CELL_W;
    D3.X_ODD = x; x += D3.ODD_W;
    D3.X_BIG = x; x += D3.BIG_W;
    D3.W = x;
    D3.H = D3.HEAD_H + D3.ROWS * D3.ROW_H;

    QLC.W = QLC.PERIOD_W + QLC.N * QLC.COL_W;
    QLC.H = QLC.HEAD_H + QLC.ROWS * QLC.ROW_H;
  }

  function copyInto(target, src) {
    for (var k in src) {
      if (Object.prototype.hasOwnProperty.call(src, k)) target[k] = src[k];
    }
  }

  /** 切换表格几何：compact = 综合面板，full = 单玩法全屏 */
  function applyGeometry(mode) {
    var g = GEO[mode] || GEO.compact;
    copyInto(SSQ, g.ssq);
    copyInto(KL8, g.kl8);
    copyInto(D3, g.d3);
    copyInto(QLC, g.qlc);
    recalcGeometry();
  }

  recalcGeometry();

  // ---------------------------------------------------------------- 组件

  function statBlock(label, value, sub, gold, big) {
    var box = el('div', 'stat');
    box.appendChild(el('span', 'stat-label', label));
    var v = el('span', 'stat-value' + (gold ? ' gold' : '') + (big ? ' big' : ''));
    v.appendChild(el('span', null, value));
    if (sub) v.appendChild(el('em', null, sub));
    box.appendChild(v);
    return box;
  }

  function stripHead(g, line2) {
    var wrap = el('div', 'ls-left');
    var line1 = el('div', 'ls-line1');
    line1.appendChild(el('span', 'ls-game', g.label));
    line1.appendChild(el('span', 'ls-code', '第 ' + g.latest.code + ' 期'));
    line1.appendChild(
      el('span', 'ls-date', g.latest.date + (g.latest.week ? ' 星期' + g.latest.week : ''))
    );
    wrap.appendChild(line1);
    if (line2) wrap.appendChild(el('div', 'ls-line2', line2));
    return wrap;
  }

  function gradeOf(grades, type) {
    for (var i = 0; i < (grades || []).length; i++) {
      if (grades[i].type === type) return grades[i];
    }
    return null;
  }

  // ---------------------------------------------------------------- 双色球

  function drawSsqTable(canvas, rows) {
    var dpr = window.devicePixelRatio || 1;
    var W = SSQ.W;
    var H = SSQ.H;

    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    canvas.style.width = W + 'px';
    canvas.style.height = H + 'px';

    var ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);

    var i;
    var j;
    var start = Math.max(0, rows.length - SSQ.ROWS);
    var shown = rows.slice(start);

    ctx.fillStyle = '#e0eaf4';
    ctx.fillRect(0, 0, W, SSQ.HEAD_H);

    // 红球区域（含表头）底色 rgb(253,240,232)
    ctx.fillStyle = '#fdf0e8';
    ctx.fillRect(SSQ.PERIOD_W, 0, SSQ.SEP_X - SSQ.PERIOD_W, H);

    // 最新一期整行淡底
    if (shown.length) {
      ctx.fillStyle = 'rgba(0,0,0,0.05)';
      ctx.fillRect(0, SSQ.HEAD_H + (shown.length - 1) * SSQ.ROW_H, W, SSQ.ROW_H);
    }

    // 网格：每个号码一个小格子
    ctx.lineWidth = 1;
    ctx.strokeStyle = 'rgba(0,0,0,0.10)';
    for (i = 0; i <= SSQ.RED_N + SSQ.BLUE_N; i++) {
      var vx = SSQ.PERIOD_W + i * SSQ.COL_W + 0.5;
      ctx.beginPath();
      ctx.moveTo(vx, 0);
      ctx.lineTo(vx, H);
      ctx.stroke();
    }
    for (i = 1; i <= SSQ.ROWS; i++) {
      var ry = SSQ.HEAD_H + i * SSQ.ROW_H + 0.5;
      ctx.beginPath();
      ctx.moveTo(0, ry);
      ctx.lineTo(W, ry);
      ctx.stroke();
    }
    ctx.strokeStyle = 'rgba(0,0,0,0.16)';
    ctx.beginPath();
    ctx.moveTo(0, SSQ.HEAD_H - 0.5);
    ctx.lineTo(W, SSQ.HEAD_H - 0.5);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(SSQ.PERIOD_W + 0.5, 0);
    ctx.lineTo(SSQ.PERIOD_W + 0.5, H);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(0,0,0,0.25)';
    ctx.beginPath();
    ctx.moveTo(SSQ.SEP_X + 0.5, 0);
    ctx.lineTo(SSQ.SEP_X + 0.5, H);
    ctx.stroke();

    // 表头
    ctx.textBaseline = 'middle';
    ctx.font = SSQ.F_HEAD + 'px ' + FONT;
    var hy = SSQ.HEAD_H / 2;
    ctx.fillStyle = '#4a5568';
    hm(ctx, SSQ.PERIOD_W / 2, hy, '期数');
    for (i = 0; i < SSQ.RED_N; i++) {
      ctx.fillStyle = '#b03a30';
      hm(ctx, SSQ.PERIOD_W + i * SSQ.COL_W + SSQ.COL_W / 2, hy, String(i + 1));
    }
    for (i = 0; i < SSQ.BLUE_N; i++) {
      ctx.fillStyle = '#1f5fa8';
      hm(ctx, SSQ.PERIOD_W + (SSQ.RED_N + i) * SSQ.COL_W + SSQ.COL_W / 2, hy, String(i + 1));
    }

    // 红球：左上—右下、右上—左下、左—右 三格同时有号时，三格数字标红
    var sets = [];
    var mark = [];
    var si;
    var sk;
    for (si = 0; si < rows.length; si++) {
      var set = {};
      for (sk = 0; sk < rows[si].nums.length; sk++) set[rows[si].nums[sk]] = true;
      sets.push(set);
      mark.push({});
    }
    function has(r, c) {
      return r >= 0 && r < rows.length && c >= 1 && c <= SSQ.RED_N && sets[r][c] === true;
    }
    for (si = 0; si < rows.length; si++) {
      var arr = rows[si].nums;
      for (sk = 0; sk < arr.length; sk++) {
        var c = arr[sk];
        // 同一红球连续 3 期及以上出现 → 整段标红（含前两期）
        var runLen = 1;
        var q = si - 1;
        while (q >= 0 && rows[q].nums.indexOf(c) >= 0) {
          runLen++;
          q--;
        }
        q = si + 1;
        while (q < rows.length && rows[q].nums.indexOf(c) >= 0) {
          runLen++;
          q++;
        }
        if (runLen >= 3) mark[si][c] = true;

        if (has(si, c - 1) && has(si, c + 1)) {
          mark[si][c] = true;
          mark[si][c - 1] = true;
          mark[si][c + 1] = true;
        }
        if (has(si - 1, c - 1) && has(si + 1, c + 1)) {
          mark[si][c] = true;
          mark[si - 1][c - 1] = true;
          mark[si + 1][c + 1] = true;
        }
        if (has(si - 1, c + 1) && has(si + 1, c - 1)) {
          mark[si][c] = true;
          mark[si - 1][c + 1] = true;
          mark[si + 1][c - 1] = true;
        }
      }
    }

    // 蓝球折线
    var pts = [];
    for (j = 0; j < shown.length; j++) {
      if (shown[j].blue === null || shown[j].blue === undefined) continue;
      pts.push({
        x: SSQ.SEP_X + (shown[j].blue - 1) * SSQ.COL_W + SSQ.COL_W / 2,
        y: SSQ.HEAD_H + j * SSQ.ROW_H + SSQ.ROW_H / 2,
      });
    }
    if (pts.length > 1) {
      ctx.strokeStyle = 'rgba(25,113,194,0.9)';
      ctx.lineWidth = 2;
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(pts[0].x, pts[0].y);
      for (i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
      ctx.stroke();
    }

    // 数据行
    for (j = 0; j < shown.length; j++) {
      var d = shown[j];
      var cy = SSQ.HEAD_H + j * SSQ.ROW_H + SSQ.ROW_H / 2;
      var gi = start + j;

      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = SSQ.F_PERIOD + 'px ' + FONT;
      ctx.fillStyle = j === shown.length - 1 ? '#111827' : '#4a5568';
      ctx.fillText(String(d.code).slice(-3), SSQ.PERIOD_W / 2, cy);

      ctx.textAlign = 'center';
      ctx.font = 'bold ' + SSQ.F_NUM + 'px ' + FONT;
      for (var n = 0; n < d.nums.length; n++) {
        var v = d.nums[n];
        var x = SSQ.PERIOD_W + (v - 1) * SSQ.COL_W + SSQ.COL_W / 2;
        ctx.fillStyle = mark[gi] && mark[gi][v] ? '#d32f2f' : '#111827';
        ctx.fillText(pad2(v), x, cy + 0.5);
      }
      if (d.blue !== null && d.blue !== undefined) {
        var bx = SSQ.SEP_X + (d.blue - 1) * SSQ.COL_W + SSQ.COL_W / 2;
        ctx.fillStyle = '#1f5fa8';
        ctx.fillText(pad2(d.blue), bx, cy + 0.5);
      }
    }
  }

  function buildSsqLatestStrip(g) {
    var card = el('div', 'card latest-strip');
    var oe = FC.oddEven(g.latest.nums);
    card.appendChild(
      stripHead(
        g,
        '和值 ' +
          FC.sumOf(g.latest.nums) +
          ' · 跨度 ' +
          FC.spanOf(g.latest.nums) +
          ' · 奇偶 ' +
          oe.odd +
          ':' +
          oe.even
      )
    );

    var balls = el('div', 'ls-balls');
    for (var i = 0; i < g.latest.nums.length; i++) {
      balls.appendChild(el('div', 'ball-sm red', pad2(g.latest.nums[i])));
    }
    balls.appendChild(el('span', 'plus', '+'));
    balls.appendChild(el('div', 'ball-sm blue', pad2(g.latest.blue)));
    card.appendChild(balls);

    var stats = el('div', 'ls-stats');
    var names = ['一等奖', '二等奖', '三等奖'];
    for (var t = 0; t < names.length; t++) {
      var gd = gradeOf(g.latest.grades, t + 1);
      stats.appendChild(
        statBlock(
          names[t],
          gd && gd.num !== null ? gd.num + ' 注' : '— 注',
          gd && gd.money !== null ? fmtMoney(gd.money) : '',
          false,
          false
        )
      );
    }
    stats.appendChild(statBlock('奖池滚存', fmtMoney(g.latest.pool), '', true, true));
    card.appendChild(stats);
    return card;
  }

  // ---------------------------------------------------------------- 快乐8

  function drawKl8Table(canvas, rows) {
    var dpr = window.devicePixelRatio || 1;
    var W = KL8.W;
    var H = KL8.H;

    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    canvas.style.width = W + 'px';
    canvas.style.height = H + 'px';

    var ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);

    var i;
    var z;
    var start = Math.max(0, rows.length - KL8.ROWS);
    var shown = rows.slice(start);

    ctx.fillStyle = '#e0eaf4';
    ctx.fillRect(0, 0, W, KL8.HEAD_H);

    // 八个分区，每区浅色底各不相同
    // 1/2、3/4、5/6、7/8 两两同色
    var zoneBg = ['#f7f2e2', '#f7f2e2', '#e8f1fb', '#e8f1fb', '#edf7e6', '#edf7e6', '#fdf0e8', '#fdf0e8'];
    for (z = 0; z < KL8.ZONES; z++) {
      ctx.fillStyle = zoneBg[z % zoneBg.length];
      ctx.fillRect(kl8ZoneStart(z), KL8.HEAD_H, KL8.PER_ZONE * KL8.COL_W, H - KL8.HEAD_H);
    }

    // ---------- 横连 / 斜连：三格同时有号码时，三格底色标黄
    var allRows = rows;
    var sets = [];
    var mark = [];
    var si;
    var sk;
    for (si = 0; si < allRows.length; si++) {
      var set = {};
      for (sk = 0; sk < allRows[si].nums.length; sk++) set[allRows[si].nums[sk]] = true;
      sets.push(set);
      mark.push({});
    }
    function has(r, c) {
      return r >= 0 && r < allRows.length && c >= 1 && c <= KL8.N && sets[r][c] === true;
    }
    for (si = 0; si < allRows.length; si++) {
      var arr = allRows[si].nums;
      for (sk = 0; sk < arr.length; sk++) {
        var c = arr[sk];
        // 左 — 中 — 右
        if (has(si, c - 1) && has(si, c + 1)) {
          mark[si][c] = true;
          mark[si][c - 1] = true;
          mark[si][c + 1] = true;
        }
        // 左上 — 中 — 右下
        if (has(si - 1, c - 1) && has(si + 1, c + 1)) {
          mark[si][c] = true;
          mark[si - 1][c - 1] = true;
          mark[si + 1][c + 1] = true;
        }
        // 右上 — 中 — 左下
        if (has(si - 1, c + 1) && has(si + 1, c - 1)) {
          mark[si][c] = true;
          mark[si - 1][c + 1] = true;
          mark[si + 1][c - 1] = true;
        }
      }
    }

    // 最新一期整行淡底（先画，避免盖住黄色高亮）
    if (shown.length) {
      ctx.fillStyle = 'rgba(0,0,0,0.05)';
      ctx.fillRect(0, KL8.HEAD_H + (shown.length - 1) * KL8.ROW_H, W, KL8.ROW_H);
    }

    // 黄色高亮格子（255,211,120）
    ctx.fillStyle = '#ffd378';
    for (i = 0; i < shown.length; i++) {
      var gi = start + i;
      var mk = mark[gi];
      for (var key in mk) {
        if (!mk[key]) continue;
        var col = Number(key);
        var x0 = KL8.PERIOD_W + (col - 1) * KL8.COL_W;
        ctx.fillRect(x0 + 0.5, KL8.HEAD_H + i * KL8.ROW_H + 0.5, KL8.COL_W - 1, KL8.ROW_H - 1);
      }
    }

    // 网格线：每个数字一个小格子
    ctx.lineWidth = 1;
    ctx.strokeStyle = 'rgba(0,0,0,0.10)';
    for (i = 0; i <= KL8.N; i++) {
      var vx = KL8.PERIOD_W + i * KL8.COL_W + 0.5;
      ctx.beginPath();
      ctx.moveTo(vx, 0);
      ctx.lineTo(vx, H);
      ctx.stroke();
    }
    for (i = 1; i <= KL8.ROWS; i++) {
      var ry = KL8.HEAD_H + i * KL8.ROW_H + 0.5;
      ctx.beginPath();
      ctx.moveTo(0, ry);
      ctx.lineTo(W, ry);
      ctx.stroke();
    }
    ctx.strokeStyle = 'rgba(0,0,0,0.16)';
    ctx.beginPath();
    ctx.moveTo(0, KL8.HEAD_H - 0.5);
    ctx.lineTo(W, KL8.HEAD_H - 0.5);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(KL8.PERIOD_W + 0.5, 0);
    ctx.lineTo(KL8.PERIOD_W + 0.5, H);
    ctx.stroke();

    // 分区线（红色）
    ctx.strokeStyle = 'rgba(190,40,40,0.45)';
    ctx.lineWidth = 1.5;
    for (z = 1; z < KL8.ZONES; z++) {
      var bx = kl8ZoneStart(z) + 0.5;
      ctx.beginPath();
      ctx.moveTo(bx, 0);
      ctx.lineTo(bx, H);
      ctx.stroke();
    }
    ctx.lineWidth = 1;

    // 表头数字
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = KL8.F_HEAD + 'px ' + FONT;
    var hy = KL8.HEAD_H / 2;
    ctx.fillStyle = '#4a5568';
    ctx.fillText('期数', KL8.PERIOD_W / 2, hy);
    for (i = 1; i <= KL8.N; i++) {
      ctx.fillStyle = '#4a5568';
      ctx.fillText(String(i), kl8X(i), hy);
    }

    // 数据行
    for (var row = 0; row < shown.length; row++) {
      var d = shown[row];
      var cy = KL8.HEAD_H + row * KL8.ROW_H + KL8.ROW_H / 2;
      var gi2 = start + row;

      // 期数
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      ctx.font = KL8.F_PERIOD + 'px ' + FONT;
      ctx.fillStyle = row === shown.length - 1 ? '#111827' : '#4a5568';
      ctx.fillText(String(d.code).slice(-3), KL8.PERIOD_W - 12, cy);

      // 号码：处于「连续 3 期及以上」区间内 → 整段标红（含前两期）
      ctx.textAlign = 'center';
      ctx.font = 'bold ' + KL8.F_NUM + 'px ' + FONT;
      for (var k = 0; k < d.nums.length; k++) {
        var v = d.nums[k];
        var runLen = 1;
        var q2 = gi2 - 1;
        while (q2 >= 0 && rows[q2].nums.indexOf(v) >= 0) {
          runLen++;
          q2--;
        }
        q2 = gi2 + 1;
        while (q2 < rows.length && rows[q2].nums.indexOf(v) >= 0) {
          runLen++;
          q2++;
        }
        ctx.fillStyle = runLen >= 3 ? '#d32f2f' : '#111827';
        ctx.fillText(pad2(v), kl8X(v), cy + 0.5);
      }

      // 当期某个分区没有号码 → 红色横杠划掉该区
      for (z = 0; z < KL8.ZONES; z++) {
        var lo = z * KL8.PER_ZONE + 1;
        var hi = lo + KL8.PER_ZONE - 1;
        var hit = false;
        for (var q = 0; q < d.nums.length; q++) {
          if (d.nums[q] >= lo && d.nums[q] <= hi) {
            hit = true;
            break;
          }
        }
        if (!hit) {
          ctx.fillStyle = 'rgba(210,40,40,0.85)';
          ctx.fillRect(kl8ZoneStart(z) + 2, cy - 1, KL8.PER_ZONE * KL8.COL_W - 4, 2);
        }
      }
    }
  }

  function buildKl8LatestStrip(g) {
    var card = el('div', 'card latest-strip');
    card.appendChild(
      stripHead(g, '和值 ' + FC.sumOf(g.latest.nums) + ' · 共 20 个号码')
    );

    var chips = el('div', 'kl8-chips');
    for (var i = 0; i < g.latest.nums.length; i++) {
      chips.appendChild(el('span', 'kl8-chip', pad2(g.latest.nums[i])));
    }
    card.appendChild(chips);

    var stats = el('div', 'ls-stats');
    stats.appendChild(statBlock('奖池滚存', fmtMoney(g.latest.pool), '', true, true));
    stats.appendChild(statBlock('本期销量', fmtMoney(g.latest.sales), '', false, false));
    card.appendChild(stats);
    return card;
  }

  // ---------------------------------------------------------------- 福彩3D

  function drawD3Table(canvas, rows) {
    var dpr = window.devicePixelRatio || 1;
    var W = D3.W;
    var H = D3.H;

    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    canvas.style.width = W + 'px';
    canvas.style.height = H + 'px';

    var ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);

    var G = D3;
    // rows 末尾 2 期是给「复隔中」做对比用的上下文，只显示最后 ROWS 期
    var start = Math.max(0, rows.length - G.ROWS);
    var shown = rows.slice(start);
    var i;
    var j;
    var p;

    ctx.fillStyle = '#e0eaf4';
    ctx.fillRect(0, 0, W, G.HEAD_H);

    // 指定列底色：期号 / 开奖号 / 和值走势图 / 和尾余数 = 白底；
    // 其余六列只用四种浅色循环（浅橙 / 浅黄 / 浅绿 / 浅紫）
    var colBg = [
      [0, G.PERIOD_W, '#ffffff'],
      [G.X_CODE, G.CODE_W, '#ffffff'],
      [G.X_DIST, 10 * G.CELL_W, '#ffe2cc'],
      [G.X_POS1, 10 * G.CELL_W, '#fff3b0'],
      [G.X_POS2, 10 * G.CELL_W, '#d6f5d6'],
      [G.X_FGM, 3 * G.DIGIT_W, '#eadcf8'],
      [G.X_SUMR, 3 * G.CELL_W, '#ffe2cc'],
      [G.X_TREND, 28 * G.TREND_W, '#ffffff'],
      [G.X_TAILR, 3 * G.CELL_W, '#ffffff'],
      [G.X_ODD, G.ODD_W, '#fff3b0'],
    ];
    for (i = 0; i < colBg.length; i++) {
      ctx.fillStyle = colBg[i][2];
      ctx.fillRect(colBg[i][0], 0, colBg[i][1], H);
    }

    var groups = [
      { x: G.X_DIST, w: 10 * G.CELL_W, title: '0-9组选分布', sub: 10, step: G.CELL_W },
      { x: G.X_POS0, w: 10 * G.CELL_W, title: '百位', sub: 10, step: G.CELL_W },
      { x: G.X_POS1, w: 10 * G.CELL_W, title: '十位', sub: 10, step: G.CELL_W },
      { x: G.X_POS2, w: 10 * G.CELL_W, title: '个位', sub: 10, step: G.CELL_W },
      { x: G.X_LU, w: 3 * G.DIGIT_W, title: '012路', sub: 3, step: G.DIGIT_W },
      { x: G.X_FGM, w: 3 * G.DIGIT_W, title: '复隔中', sub: 3, step: G.DIGIT_W, subLabels: ['复', '隔', '中'] },
      { x: G.X_SPAN, w: 10 * G.CELL_W, title: '跨度', sub: 10, step: G.CELL_W },
      { x: G.X_SUMR, w: 3 * G.CELL_W, title: '和值余数', sub: 3, step: G.CELL_W },
      { x: G.X_TREND, w: 28 * G.TREND_W, title: '和值走势图', sub: 28, step: G.TREND_W },
      { x: G.X_TAIL, w: 10 * G.TAIL_W, title: '和值尾数分布', sub: 10, step: G.TAIL_W },
      { x: G.X_TAILR, w: 3 * G.CELL_W, title: '和尾余数', sub: 3, step: G.CELL_W },
    ];

    ctx.textBaseline = 'middle';
    ctx.textAlign = 'center';
    ctx.font = G.F_HEAD + 'px ' + FONT;
    ctx.fillStyle = '#334155';

    // 单列表头
    hm(ctx, G.PERIOD_W / 2, G.HEAD_H / 2, '期号');
    hm(ctx, G.X_CODE + G.CODE_W / 2, G.HEAD_H / 2, '开奖号');
    hm(ctx, G.X_SUM + G.SUM_W / 2, G.HEAD_H / 2, '和值');
    hm(ctx, G.X_ODD + G.ODD_W / 2, G.HEAD_H / 2, '奇偶比');
    hm(ctx, G.X_BIG + G.BIG_W / 2, G.HEAD_H / 2, '大小比');

    // 分组表头：组名 + 子列标签
    for (i = 0; i < groups.length; i++) {
      var gp = groups[i];
      ctx.font = G.F_HEAD + 'px ' + FONT;
      ctx.fillStyle = '#334155';
      hm(ctx, gp.x + gp.w / 2, G.Y1, gp.title);

      ctx.font = G.F_SUB + 'px ' + FONT;
      ctx.fillStyle = '#5b6b7f';
      for (j = 0; j < gp.sub; j++) {
        hm(ctx, gp.x + (j + 0.5) * gp.step, G.Y2, gp.subLabels ? gp.subLabels[j] : String(j));
      }
    }

    // 网格：横线
    ctx.lineWidth = 1;
    ctx.strokeStyle = 'rgba(0,0,0,0.08)';
    for (i = 0; i <= G.ROWS; i++) {
      var ry = G.HEAD_H + i * G.ROW_H + 0.5;
      ctx.beginPath();
      ctx.moveTo(0, ry);
      ctx.lineTo(W, ry);
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.moveTo(0, G.HEAD_H - 0.5);
    ctx.lineTo(W, G.HEAD_H - 0.5);
    ctx.stroke();

    // 组内竖线
    ctx.strokeStyle = 'rgba(0,0,0,0.06)';
    for (i = 0; i < groups.length; i++) {
      var gg = groups[i];
      for (j = 1; j < gg.sub; j++) {
        var gx = gg.x + j * gg.step + 0.5;
        ctx.beginPath();
        ctx.moveTo(gx, 0);
        ctx.lineTo(gx, H);
        ctx.stroke();
      }
    }

    // 分组边界线
    ctx.strokeStyle = 'rgba(190,40,40,0.32)';
    for (i = 0; i < groups.length; i++) {
      var bx = groups[i].x + 0.5;
      ctx.beginPath();
      ctx.moveTo(bx, 0);
      ctx.lineTo(bx, H);
      ctx.stroke();
    }

    // 单列边界线
    ctx.strokeStyle = 'rgba(0,0,0,0.12)';
    var seps = [G.PERIOD_W, G.X_CODE + G.CODE_W, G.X_SUM, G.X_SUM + G.SUM_W, G.X_ODD, G.X_ODD + G.ODD_W];
    for (i = 0; i < seps.length; i++) {
      ctx.beginPath();
      ctx.moveTo(seps[i] + 0.5, 0);
      ctx.lineTo(seps[i] + 0.5, H);
      ctx.stroke();
    }

    if (shown.length) {
      ctx.fillStyle = 'rgba(0,0,0,0.05)';
      ctx.fillRect(0, G.HEAD_H + (shown.length - 1) * G.ROW_H, W, G.ROW_H);
    }

    // 折线先画，数字后画
    function polyline(points) {
      if (points.length < 2) return;
      ctx.strokeStyle = '#c0392b';
      ctx.lineWidth = 1.5;
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(points[0][0], points[0][1]);
      for (var k = 1; k < points.length; k++) ctx.lineTo(points[k][0], points[k][1]);
      ctx.stroke();
    }

    var pts0 = [];
    var pts1 = [];
    var pts2 = [];
    var ptsSpan = [];
    var ptsTrend = [];
    var ptsTail = [];

    for (j = 0; j < shown.length; j++) {
      var d = shown[j];
      var cy = G.HEAD_H + j * G.ROW_H + G.ROW_H / 2;
      var n = d.nums;

      pts0.push([G.X_POS0 + (n[0] + 0.5) * G.CELL_W, cy]);
      pts1.push([G.X_POS1 + (n[1] + 0.5) * G.CELL_W, cy]);
      pts2.push([G.X_POS2 + (n[2] + 0.5) * G.CELL_W, cy]);

      var sp = FC.spanOf(n);
      ptsSpan.push([G.X_SPAN + (sp + 0.5) * G.CELL_W, cy]);

      var sum = FC.sumOf(n);
      ptsTrend.push([G.X_TREND + (sum + 0.5) * G.TREND_W, cy]);
      ptsTail.push([G.X_TAIL + (sum % 10 + 0.5) * G.TAIL_W, cy]);
    }

    polyline(pts0);
    polyline(pts1);
    polyline(pts2);
    polyline(ptsSpan);
    polyline(ptsTrend);
    polyline(ptsTail);

    // 数据行
    for (j = 0; j < shown.length; j++) {
      var d2 = shown[j];
      var cy2 = G.HEAD_H + j * G.ROW_H + G.ROW_H / 2;
      var nums = d2.nums;
      var gi = start + j;
      var prev = rows[gi - 1];
      var prev2 = rows[gi - 2];

      // 期号
      ctx.textAlign = 'right';
      ctx.font = G.F_PERIOD + 'px ' + FONT;
      ctx.fillStyle = j === shown.length - 1 ? '#111827' : '#4a5568';
      ctx.fillText(String(d2.code).slice(-3), G.PERIOD_W - 6, cy2);

      // 开奖号：组三红、豹子黄、组六黑
      ctx.textAlign = 'center';
      ctx.font = 'bold ' + G.F_CODE + 'px ' + FONT;
      var shape = FC.d3Shape(nums);
      ctx.fillStyle = shape === '豹子' ? '#b8860b' : shape === '组三' ? '#d32f2f' : '#111827';
      ctx.fillText(nums.join(''), G.X_CODE + G.CODE_W / 2, cy2);

      // 0-9 组选分布：重号只写一次，加粗并标黄底（对照参考图）
      var rep = {};
      for (p = 0; p < 3; p++) rep[nums[p]] = (rep[nums[p]] || 0) + 1;
      for (var key in rep) {
        var cnt = rep[key];
        var dx = G.X_DIST + (Number(key) + 0.5) * G.CELL_W;
        if (cnt >= 2) {
          var hw = G.CELL_W - 4;
          var hh = G.ROW_H - 6;
          ctx.fillStyle = '#ffd43b';
          ctx.fillRect(dx - hw / 2, cy2 - hh / 2, hw, hh);
          ctx.font = 'bold ' + G.F_CELL + 'px ' + FONT;
          ctx.fillStyle = '#d32f2f';
          hm(ctx, dx, cy2, String(key));
        } else {
          ctx.font = G.F_CELL + 'px ' + FONT;
          ctx.fillStyle = '#111827';
          hm(ctx, dx, cy2, String(key));
        }
      }

      // 百 / 十 / 个
      ctx.font = 'bold ' + G.F_CELL + 'px ' + FONT;
      ctx.fillStyle = '#111827';
      hm(ctx, G.X_POS0 + (nums[0] + 0.5) * G.CELL_W, cy2, String(nums[0]));
      hm(ctx, G.X_POS1 + (nums[1] + 0.5) * G.CELL_W, cy2, String(nums[1]));
      hm(ctx, G.X_POS2 + (nums[2] + 0.5) * G.CELL_W, cy2, String(nums[2]));

      // 012路（百十个各位 % 3）
      ctx.font = G.F_SMALL + 'px ' + FONT;
      ctx.fillStyle = '#4a5568';
      for (p = 0; p < 3; p++) hm(ctx, G.X_LU + (p + 0.5) * G.DIGIT_W, cy2, String(nums[p] % 3));

      // 复隔中（三个计数）
      var fgm = FC.fgmCounts(nums, prev && prev.nums, prev2 && prev2.nums);
      hm(ctx, G.X_FGM + 0.5 * G.DIGIT_W, cy2, String(fgm.fu));
      hm(ctx, G.X_FGM + 1.5 * G.DIGIT_W, cy2, String(fgm.ge));
      hm(ctx, G.X_FGM + 2.5 * G.DIGIT_W, cy2, String(fgm.zhong));

      // 跨度
      var span = FC.spanOf(nums);
      ctx.font = 'bold ' + G.F_CELL + 'px ' + FONT;
      ctx.fillStyle = '#111827';
      hm(ctx, G.X_SPAN + (span + 0.5) * G.CELL_W, cy2, String(span));

      // 和值
      var sum2 = FC.sumOf(nums);
      ctx.font = 'bold ' + G.F_CELL + 'px ' + FONT;
      hm(ctx, G.X_SUM + G.SUM_W / 2, cy2, String(sum2));

      // 和值余数
      ctx.font = G.F_SMALL + 'px ' + FONT;
      ctx.fillStyle = '#4a5568';
      hm(ctx, G.X_SUMR + ((sum2 % 3) + 0.5) * G.CELL_W, cy2, String(sum2 % 3));

      // 和值走势
      ctx.font = G.F_TREND + 'px ' + FONT;
      ctx.fillStyle = '#111827';
      hm(ctx, G.X_TREND + (sum2 + 0.5) * G.TREND_W, cy2, String(sum2));

      // 和值尾数分布
      var tail = sum2 % 10;
      ctx.font = G.F_CELL + 'px ' + FONT;
      hm(ctx, G.X_TAIL + (tail + 0.5) * G.TAIL_W, cy2, String(tail));

      // 和尾余数
      ctx.font = G.F_SMALL + 'px ' + FONT;
      ctx.fillStyle = '#4a5568';
      hm(ctx, G.X_TAILR + ((tail % 3) + 0.5) * G.CELL_W, cy2, String(tail % 3));

      // 奇偶比 / 大小比
      var oe = FC.oddEven(nums);
      var bs = FC.bigSmall(nums);
      ctx.font = G.F_SMALL + 'px ' + FONT;
      ctx.fillStyle = '#334155';
      hm(ctx, G.X_ODD + G.ODD_W / 2, cy2, oe.odd + ':' + oe.even);
      hm(ctx, G.X_BIG + G.BIG_W / 2, cy2, bs.big + ':' + bs.small);
    }
  }

  function buildD3LatestStrip(g) {
    var card = el('div', 'card latest-strip');
    card.appendChild(
      stripHead(
        g,
        '和值 ' +
          FC.sumOf(g.latest.nums) +
          ' · 跨度 ' +
          FC.spanOf(g.latest.nums) +
          ' · 形态 ' +
          FC.d3Shape(g.latest.nums)
      )
    );

    var balls = el('div', 'ls-balls');
    for (var i = 0; i < g.latest.nums.length; i++) {
      balls.appendChild(el('div', 'ball-sm gold', String(g.latest.nums[i])));
    }
    card.appendChild(balls);

    var stats = el('div', 'ls-stats');
    stats.appendChild(statBlock('本期销量', fmtMoney(g.latest.sales), '', true, true));
    card.appendChild(stats);
    return card;
  }

  // ---------------------------------------------------------------- 七乐彩

  function drawQlcTable(canvas, rows) {
    var dpr = window.devicePixelRatio || 1;
    var W = QLC.W;
    var H = QLC.H;

    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    canvas.style.width = W + 'px';
    canvas.style.height = H + 'px';

    var ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);

    var i;
    var j;
    var z;
    var start = Math.max(0, rows.length - QLC.ROWS);
    var shown = rows.slice(start);

    // 期号列白底
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, QLC.PERIOD_W, H);

    // 小号区 / 中号区 / 大号区 三种浅色底（含表头）
    var zoneBg = ['#f0f9f5', '#fdf2fb', '#fbf3ed'];
    for (z = 0; z < QLC.ZONES; z++) {
      ctx.fillStyle = zoneBg[z % zoneBg.length];
      ctx.fillRect(
        QLC.PERIOD_W + z * QLC.PER_ZONE * QLC.COL_W,
        0,
        QLC.PER_ZONE * QLC.COL_W,
        H
      );
    }

    // 最新一期整行淡底
    if (shown.length) {
      ctx.fillStyle = 'rgba(0,0,0,0.05)';
      ctx.fillRect(0, QLC.HEAD_H + (shown.length - 1) * QLC.ROW_H, W, QLC.ROW_H);
    }

    // 网格线
    ctx.lineWidth = 1;
    ctx.strokeStyle = 'rgba(0,0,0,0.10)';
    for (i = 0; i <= QLC.N; i++) {
      var vx = QLC.PERIOD_W + i * QLC.COL_W + 0.5;
      ctx.beginPath();
      ctx.moveTo(vx, 0);
      ctx.lineTo(vx, H);
      ctx.stroke();
    }
    for (i = 1; i <= QLC.ROWS; i++) {
      var ry = QLC.HEAD_H + i * QLC.ROW_H + 0.5;
      ctx.beginPath();
      ctx.moveTo(0, ry);
      ctx.lineTo(W, ry);
      ctx.stroke();
    }

    // 表头下边线
    ctx.strokeStyle = 'rgba(0,0,0,0.16)';
    ctx.beginPath();
    ctx.moveTo(0, QLC.HEAD_H - 0.5);
    ctx.lineTo(W, QLC.HEAD_H - 0.5);
    ctx.stroke();

    // 分区红色竖线（期号 | 小号区 | 中号区 | 大号区）
    ctx.strokeStyle = 'rgba(190,40,40,0.65)';
    ctx.lineWidth = 1.5;
    for (z = 0; z < QLC.ZONES; z++) {
      var sx = QLC.PERIOD_W + z * QLC.PER_ZONE * QLC.COL_W + 0.5;
      ctx.beginPath();
      ctx.moveTo(sx, 0);
      ctx.lineTo(sx, H);
      ctx.stroke();
    }
    ctx.strokeRect(0.5, 0.5, W - 1, H - 1);
    ctx.lineWidth = 1;

    // 表头
    ctx.textBaseline = 'middle';
    ctx.font = QLC.F_HEAD + 'px ' + FONT;
    ctx.fillStyle = '#4a5568';
    hm(ctx, QLC.PERIOD_W / 2, QLC.HEAD_H / 2, '期数');

    var zoneNames = ['小号区', '中号区', '大号区'];
    ctx.fillStyle = '#1f2937';
    for (z = 0; z < QLC.ZONES; z++) {
      hm(
        ctx,
        QLC.PERIOD_W + (z * QLC.PER_ZONE + QLC.PER_ZONE / 2) * QLC.COL_W,
        QLC.Y1,
        zoneNames[z]
      );
    }

    // 组标题和号码行之间的细线
    ctx.strokeStyle = 'rgba(0,0,0,0.10)';
    var gy = (QLC.Y1 + QLC.Y2) / 2 + 2;
    ctx.beginPath();
    ctx.moveTo(QLC.PERIOD_W, gy + 0.5);
    ctx.lineTo(W, gy + 0.5);
    ctx.stroke();

    // 子列标签 1-30
    ctx.font = QLC.F_SUB + 'px ' + FONT;
    ctx.fillStyle = '#111827';
    for (i = 0; i < QLC.N; i++) {
      hm(ctx, QLC.PERIOD_W + (i + 0.5) * QLC.COL_W, QLC.Y2, String(i + 1));
    }

    // 数据行
    for (j = 0; j < shown.length; j++) {
      var d = shown[j];
      var cy = QLC.HEAD_H + j * QLC.ROW_H + QLC.ROW_H / 2;

      // 期号：末位为 0 的期号标红（对齐参考图）
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = QLC.F_PERIOD + 'px ' + FONT;
      var pcode = String(d.code).slice(-3);
      ctx.fillStyle = pcode.slice(-1) === '0' ? '#d32f2f' : '#111827';
      ctx.fillText(pcode, QLC.PERIOD_W / 2, cy);

      // 7 个基本号：黑色
      ctx.font = 'bold ' + QLC.F_NUM + 'px ' + FONT;
      for (var n = 0; n < d.nums.length; n++) {
        var v = d.nums[n];
        ctx.fillStyle = '#111827';
        ctx.fillText(pad2(v), QLC.PERIOD_W + (v - 0.5) * QLC.COL_W, cy + 0.5);
      }

      // 特别号：红色，直接标在同一个 1-30 网格内
      if (d.blue !== null && d.blue !== undefined) {
        ctx.fillStyle = '#d32f2f';
        ctx.fillText(pad2(d.blue), QLC.PERIOD_W + (d.blue - 0.5) * QLC.COL_W, cy + 0.5);
      }
    }
  }

  function buildQlcLatestStrip(g) {
    var card = el('div', 'card latest-strip');
    var oe = FC.oddEven(g.latest.nums);
    card.appendChild(
      stripHead(
        g,
        '和值 ' +
          FC.sumOf(g.latest.nums) +
          ' · 跨度 ' +
          FC.spanOf(g.latest.nums) +
          ' · 奇偶 ' +
          oe.odd +
          ':' +
          oe.even
      )
    );

    var balls = el('div', 'ls-balls');
    for (var i = 0; i < g.latest.nums.length; i++) {
      balls.appendChild(el('div', 'ball-sm red', pad2(g.latest.nums[i])));
    }
    balls.appendChild(el('span', 'plus qlc-special', '特别号'));
    balls.appendChild(el('div', 'ball-sm blue', pad2(g.latest.blue)));
    card.appendChild(balls);

    var stats = el('div', 'ls-stats');
    var names = ['一等奖', '二等奖', '三等奖'];
    for (var t = 0; t < names.length; t++) {
      var gd = gradeOf(g.latest.grades, t + 1);
      stats.appendChild(
        statBlock(
          names[t],
          gd && gd.num !== null ? gd.num + ' 注' : '— 注',
          gd && gd.money !== null ? fmtMoney(gd.money) : '',
          false,
          false
        )
      );
    }
    stats.appendChild(statBlock('奖池滚存', fmtMoney(g.latest.pool), '', true, true));
    card.appendChild(stats);
    return card;
  }

  // ---------------------------------------------------------------- 页面渲染

  function tableCard(drawFn, rows) {
    var card = el('div', 'card matrix-table');
    var c = el('canvas', 'tbl-canvas');
    card.appendChild(c);
    drawFn(c, rows);
    return card;
  }

  var MENU = [
    { key: 'composite', title: '综合面板', desc: '四种玩法 · 上期开奖 + 走势表' },
    { key: 'ssq', title: '双色球', desc: '红球 33 · 蓝球 16' },
    { key: '3d', title: '福彩3D', desc: '百位 / 十位 / 个位' },
    { key: 'kl8', title: '快乐8', desc: '80 个号码 · 八分区' },
    { key: 'qlc', title: '七乐彩', desc: '1-30 · 小/中/大号区' },
    { key: 'tools', title: '常用工具', desc: '复式投注表 · 和值表' },
  ];

  function applyViewClass() {
    var stage = $('stage');
    if (state.mode === 'home') stage.className = 'mode-home';
    else if (state.panel === 'composite') stage.className = '';
    else stage.className = 'mode-single';
  }

  function applyRefreshFocus() {
    var b = $('refreshBtn');
    if (!b) return;
    b.className = 'refresh-btn' + (state.refreshFocus ? ' focus' : '');
  }

  function render() {
    applyViewClass();
    applyRefreshFocus();
    if (state.mode === 'home') {
      renderMenu();
    } else if (state.panel === 'composite') {
      renderComposite();
    } else if (state.panel === 'tools') {
      renderTools();
    } else {
      renderSingle(state.panel);
    }
  }

  function renderMenu() {
    applyGeometry('compact');
    var board = $('board');
    board.innerHTML = '';
    board.className = 'home-board';

    var wrap = el('div', 'home-wrap');
    var title = el('div', 'home-title');
    var homeLogo = el('img', 'home-logo');
    homeLogo.src = 'orange.png';
    homeLogo.alt = '';
    title.appendChild(homeLogo);
    title.appendChild(el('span', null, '小橙子福利彩票店'));
    title.appendChild(el('span', 'home-sub', '数据看板'));
    wrap.appendChild(title);
    wrap.appendChild(el('div', 'home-hint', '遥控器方向键移动 · 确定键进入'));

    var grid = el('div', 'home-grid');
    for (var i = 0; i < MENU.length; i++) {
      (function (idx) {
        var t = el('button', 'home-tile' + (idx === state.menuSel ? ' sel' : ''));
        t.appendChild(el('span', 'tile-title', MENU[idx].title));
        t.appendChild(el('span', 'tile-desc', MENU[idx].desc));
        t.addEventListener('click', function () {
          enterPanel(MENU[idx].key);
        });
        grid.appendChild(t);
      })(i);
    }
    wrap.appendChild(grid);
    board.appendChild(wrap);
  }

  /** 常用工具：固定表格 */
  function renderTools() {
    var tools = window.FC_TOOLS || [];
    var board = $('board');
    board.innerHTML = '';
    board.className = 'tools-board';
    if (!tools.length) {
      board.appendChild(el('div', 'empty', '暂无固定表格'));
      return;
    }
    if (state.tool < 0 || state.tool >= tools.length) state.tool = 0;

    var wrap = el('div', 'tools-wrap');

    var head = el('div', 'tools-head');
    head.appendChild(el('span', 'tools-title', '常用工具'));
    var tabs = el('div', 'tools-tabs');
    for (var i = 0; i < tools.length; i++) {
      (function (idx) {
        var b = el(
          'button',
          'tab tool-tab' + (idx === state.tool ? ' on' : ''),
          tools[idx].name
        );
        b.addEventListener('click', function () {
          setTool(idx);
        });
        tabs.appendChild(b);
      })(i);
    }
    head.appendChild(tabs);
    wrap.appendChild(head);

    var t = tools[state.tool];
    var card = el('div', 'tool-card');
    if (t.title) card.appendChild(el('div', t.titleClass || 'tool-title', t.title));
    if (t.sub) card.appendChild(el('div', 'tool-sub', t.sub));
    var tableWrap = el('div', 'tool-table-wrap');
    var tableHtml = t.html || '';
    if (typeof t.build === 'function') {
      try {
        tableHtml = t.build(state.draws) || '';
      } catch (e) {
        tableHtml = '';
      }
    }
    tableWrap.innerHTML = tableHtml;
    card.appendChild(tableWrap);
    if (t.note) card.appendChild(el('div', 'tool-note', t.note));
    wrap.appendChild(card);

    wrap.appendChild(el('div', 'tools-hint', '遥控器 ←→ 切换表格 · 返回键回首页'));
    board.appendChild(wrap);
  }

  function setTool(i) {
    state.tool = i;
    renderTools();
  }

  function stepTool(dir) {
    var tools = window.FC_TOOLS || [];
    if (!tools.length) return;
    state.tool = (state.tool + dir + tools.length) % tools.length;
    renderTools();
  }

  function renderComposite() {
    applyGeometry('compact');
    var board = $('board');
    board.innerHTML = '';
    board.className = 'table-mode';

    $('gameIdx').textContent =
      FC.GAME_ORDER.indexOf(state.game) + 1 + ' / ' + FC.GAME_ORDER.length;

    if (!state.snapshot) {
      board.appendChild(el('div', 'empty', '暂无数据'));
      return;
    }

    var g = state.snapshot.games[state.game];
    if (!g || !g.latest) {
      board.appendChild(el('div', 'empty', '暂无该玩法数据'));
      return;
    }

    if (state.game === 'ssq') {
      board.appendChild(buildSsqLatestStrip(g));
    // 多取 2 期作为「横连 / 斜连」的上下文
    board.appendChild(tableCard(drawSsqTable, latestRows('ssq', SSQ.ROWS + 2)));
    } else if (state.game === '3d') {
      board.appendChild(buildD3LatestStrip(g));
      // 多取 2 期作为「复隔中」的对比上下文
      board.appendChild(tableCard(drawD3Table, latestRows('3d', D3.ROWS + 2)));
    } else if (state.game === 'kl8') {
      board.appendChild(buildKl8LatestStrip(g));
      // 多取 2 期用于「连续三期同号」判定
      board.appendChild(tableCard(drawKl8Table, latestRows('kl8', KL8.ROWS + 2)));
    } else {
      board.appendChild(buildQlcLatestStrip(g));
      board.appendChild(tableCard(drawQlcTable, latestRows('qlc', QLC.ROWS + 2)));
    }
  }

  /** 单玩法面板：只有表格，铺满屏幕，无表头/标签/页脚 */
  function renderSingle(game) {
    applyGeometry('full');
    var board = $('board');
    board.innerHTML = '';
    board.className = 'single-board';

    if (!state.snapshot) {
      board.appendChild(el('div', 'empty', '暂无数据'));
      return;
    }
    if (!state.snapshot.games[game] || !state.snapshot.games[game].latest) {
      board.appendChild(el('div', 'empty', '暂无该玩法数据'));
      return;
    }

    var drawFn =
      game === 'ssq'
        ? drawSsqTable
        : game === '3d'
          ? drawD3Table
          : game === 'kl8'
            ? drawKl8Table
            : drawQlcTable;
    var limit = 32;
    board.appendChild(tableCard(drawFn, latestRows(game, limit)));
  }

  function renderTabs() {
    var tabs = $('tabs');
    tabs.innerHTML = '';

    var home = el('button', 'tab home-tab' + (state.tabFocus === 0 ? ' focus' : ''), '首页');
    home.addEventListener('click', function () {
      goHome();
    });
    tabs.appendChild(home);

    for (var i = 0; i < FC.GAME_ORDER.length; i++) {
      (function (key, idx) {
        var cls = 'tab' + (key === state.game ? ' on' : '') + (state.tabFocus === idx + 1 ? ' focus' : '');
        var b = el('button', cls, FC.GAME_SPEC[key].label);
        b.addEventListener('click', function () {
          setGame(key);
        });
        tabs.appendChild(b);
      })(FC.GAME_ORDER[i], i);
    }
  }

  function renderSyncBadge() {
    var badge = $('syncState');
    if (!state.lastSyncAt) {
      badge.textContent = '无数据';
      badge.className = 'badge warn';
      return;
    }
    var hours = (Date.now() - new Date(state.lastSyncAt).getTime()) / 3600000;
    badge.textContent = '更新 ' + fmtStamp(state.lastSyncAt);
    badge.className = 'badge' + (hours > 36 ? ' warn' : '');
  }

  // ---------------------------------------------------------------- 交互

  function setGame(key) {
    state.game = key;
    state.refreshFocus = false;
    applyRefreshFocus();
    renderTabs();
    render();
    tick();
  }

  function stepGame(dir) {
    var i = FC.GAME_ORDER.indexOf(state.game);
    i = (i + dir + FC.GAME_ORDER.length) % FC.GAME_ORDER.length;
    setGame(FC.GAME_ORDER[i]);
  }

  /** 综合面板左右键：把「首页」也纳入循环（首页 → 双色球 → 3D → 快乐8） */
  function stepComposite(dir) {
    var order = ['home'].concat(FC.GAME_ORDER);
    var i = order.indexOf(state.game);
    if (i < 0) i = 1;
    var next = (i + dir + order.length) % order.length;
    if (order[next] === 'home') goHome();
    else setGame(order[next]);
  }

  // ---------------------------------------------------------------- 视图切换

  function setHash(h) {
    if (location.hash === h) return;
    try {
      if (window.history && window.history.pushState) window.history.pushState(null, '', h);
      else location.hash = h;
    } catch (e) {
      location.hash = h;
    }
  }

  function enterPanel(key) {
    state.mode = 'panel';
    state.panel = key;
    state.tabFocus = -1;
    state.refreshFocus = false;
    applyRefreshFocus();
    if (key === 'ssq' || key === '3d' || key === 'kl8' || key === 'qlc') state.game = key;
    setHash('#panel=' + key);
    renderTabs();
    render();
    tick();
  }

  function goHome() {
    state.mode = 'home';
    state.tabFocus = -1;
    state.refreshFocus = false;
    applyRefreshFocus();
    setHash('#home');
    render();
  }

  function routeFromHash() {
    var m = /^#panel=(ssq|3d|kl8|qlc|composite|tools)$/.exec(location.hash || '');
    if (m) {
      state.mode = 'panel';
      state.panel = m[1];
      state.tabFocus = -1;
      state.refreshFocus = false;
      if (m[1] !== 'composite' && FC.GAME_ORDER.indexOf(m[1]) >= 0) state.game = m[1];
    } else {
      state.mode = 'home';
    }
    renderTabs();
    render();
    tick();
  }

  function moveMenu(dir) {
    var i = state.menuSel;
    // 首页 6 个入口按 3 × 2 排布
    if (dir === 'left') {
      if (i % 3 !== 0) i--;
    } else if (dir === 'right') {
      if (i % 3 !== 2 && i + 1 < MENU.length) i++;
    } else if (dir === 'up') {
      if (i >= 3) i -= 3;
    } else if (dir === 'down') {
      if (i < 3) {
        var t = i + 3;
        if (t >= MENU.length) t = MENU.length - 1;
        i = t;
      }
    }
    if (i === state.menuSel) return;
    state.menuSel = i;
    renderMenu();
  }

  function bindKeys() {
    document.addEventListener('keydown', function (e) {
      var k = e.key;

      // 首页：方向键在四宫格间移动，确定键进入
      if (state.mode === 'home') {
        if (k === 'ArrowLeft') {
          moveMenu('left');
          e.preventDefault();
        } else if (k === 'ArrowRight') {
          moveMenu('right');
          e.preventDefault();
        } else if (k === 'ArrowUp') {
          moveMenu('up');
          e.preventDefault();
        } else if (k === 'ArrowDown') {
          moveMenu('down');
          e.preventDefault();
        } else if (k === 'Enter') {
          enterPanel(MENU[state.menuSel].key);
          e.preventDefault();
        } else if (
          k === '1' || k === '2' || k === '3' || k === '4' || k === '5' || k === '6'
        ) {
          enterPanel(MENU[Number(k) - 1].key);
          e.preventDefault();
        } else if (k === 'r' || k === 'R') {
          refreshNow();
        }
        return;
      }

      // 面板内：Esc / 返回键回首页
      if (k === 'Escape' || k === 'Backspace') {
        goHome();
        e.preventDefault();
        return;
      }

      // 综合面板内：左右键切玩法；按上键聚焦标签栏后可左右选、确定进入
      if (state.panel === 'composite') {
        // 刷新按钮焦点：确定刷新，下/左/右回到标签栏
        if (state.refreshFocus) {
          if (k === 'Enter') {
            refreshNow();
            e.preventDefault();
            return;
          }
          if (k === 'ArrowDown' || k === 'ArrowLeft' || k === 'ArrowRight') {
            state.refreshFocus = false;
            state.tabFocus = FC.GAME_ORDER.indexOf(state.game) + 1;
            applyRefreshFocus();
            renderTabs();
            e.preventDefault();
            return;
          }
          if (k === 'ArrowUp') {
            e.preventDefault();
            return;
          }
        }
        if (k === 'ArrowUp') {
          if (state.tabFocus < 0) {
            state.tabFocus = FC.GAME_ORDER.indexOf(state.game) + 1;
            renderTabs();
          } else {
            state.tabFocus = -1;
            state.refreshFocus = true;
            applyRefreshFocus();
            renderTabs();
          }
          e.preventDefault();
          return;
        }
        if (state.tabFocus >= 0) {
          if (k === 'ArrowLeft') {
            state.tabFocus = (state.tabFocus + FC.GAME_ORDER.length) % (FC.GAME_ORDER.length + 1);
            renderTabs();
            e.preventDefault();
            return;
          }
          if (k === 'ArrowRight') {
            state.tabFocus = (state.tabFocus + 1) % (FC.GAME_ORDER.length + 1);
            renderTabs();
            e.preventDefault();
            return;
          }
          if (k === 'ArrowDown') {
            state.tabFocus = -1;
            renderTabs();
            e.preventDefault();
            return;
          }
          if (k === 'Enter') {
            var tf = state.tabFocus;
            state.tabFocus = -1;
            if (tf === 0) goHome();
            else setGame(FC.GAME_ORDER[tf - 1]);
            e.preventDefault();
            return;
          }
        }
        if (k === 'ArrowRight') {
          stepComposite(1);
          e.preventDefault();
          return;
        }
        if (k === 'ArrowLeft') {
          stepComposite(-1);
          e.preventDefault();
          return;
        }
      }

      if (state.panel === 'tools') {
        if (k === 'ArrowLeft') {
          stepTool(-1);
          e.preventDefault();
          return;
        }
        if (k === 'ArrowRight') {
          stepTool(1);
          e.preventDefault();
          return;
        }
        if (k === 'ArrowUp' || k === 'ArrowDown') {
          e.preventDefault();
          return;
        }
      }

      if (k === 'r' || k === 'R') refreshNow();
      else if (k === '0') toggleDebug();
    });
  }

  // ---------------------------------------------------------------- 刷新

  function setRefreshLabel(text, disabled) {
    var b = $('refreshBtn');
    if (!b) return;
    b.textContent = text;
    b.disabled = !!disabled;
  }

  function failRefresh() {
    refreshing = false;
    setRefreshLabel('刷新失败');
    setTimeout(function () {
      setRefreshLabel('刷新', false);
    }, 2500);
  }

  function refreshNow() {
    if (refreshing) return;
    refreshing = true;
    setRefreshLabel('刷新中…', true);

    // APK 路径：交给原生层拉取，完成后原生回调 window.onNativeData
    if (window.AndroidBridge && typeof window.AndroidBridge.refresh === 'function') {
      try {
        window.AndroidBridge.refresh();
      } catch (e) {
        failRefresh();
        return;
      }
      // 兜底：原生侧 3 次重试都失败或界面被挂起时，别让按钮永久卡在「刷新中」
      setTimeout(function () {
        if (!refreshing) return;
        refreshing = false;
        setRefreshLabel('刷新超时');
        setTimeout(function () {
          setRefreshLabel('刷新', false);
        }, 2500);
      }, 45000);
      return;
    }

    // 浏览器路径：页面直接请求官网会被 CORS 拦，交给本地服务代拉
    if (typeof fetch === 'function') {
      fetch('/api/refresh', { method: 'POST' })
        .then(function (r) {
          return r.json();
        })
        .then(function (j) {
          if (!j || !j.ok) throw new Error((j && j.error) || 'refresh failed');
          location.reload();
        })
        .catch(function () {
          failRefresh();
        });
      return;
    }

    failRefresh();
  }

  // ---------------------------------------------------------------- 时钟

  function tick() {
    var now = new Date();
    $('clock').textContent = fmtClock(now);

    var nd = FC.nextDrawAt(state.game, now);
    var label = $('countdown');
    if (nd) {
      var s = Math.max(0, Math.floor((nd.getTime() - now.getTime()) / 1000));
      label.textContent =
        '距下期开奖 ' +
        pad2(Math.floor(s / 3600)) +
        ':' +
        pad2(Math.floor((s % 3600) / 60)) +
        ':' +
        pad2(s % 60);
    } else {
      label.textContent = '';
    }
  }

  // ---------------------------------------------------------------- 自适应

  function fitStage() {
    var s = Math.min(window.innerWidth / 1920, window.innerHeight / 1080);
    $('stage').style.transform = 'scale(' + s + ')';
  }

  // ---------------------------------------------------------------- 调试

  function toggleDebug() {
    debugOn = !debugOn;
    var box = $('debug');
    if (!debugOn) {
      box.className = 'debug hidden';
      return;
    }
    box.className = 'debug';
    box.textContent =
      'UserAgent:\n' +
      navigator.userAgent +
      '\n\nAndroid: ' +
      (navigator.userAgent.indexOf('Android') >= 0 ? 'yes' : 'no') +
      '\n屏幕: ' +
      window.screen.width +
      ' × ' +
      window.screen.height +
      '\n窗口: ' +
      window.innerWidth +
      ' × ' +
      window.innerHeight +
      '\nDPR: ' +
      window.devicePixelRatio +
      '\n数据源: ' +
      (state.source || 'unknown') +
      '\n数据时间: ' +
      fmtStamp(state.lastSyncAt) +
      '\n记录数: ' +
      state.draws.length +
      '\n\n按 0 关闭';
  }

  // ---------------------------------------------------------------- 启动

  function loadData() {
    // 1) APK：原生层把官方接口的原始响应当字符串交过来，归一化仍由 core.js 负责
    if (window.AndroidBridge && typeof window.AndroidBridge.getData === 'function') {
      try {
        var raw = window.AndroidBridge.getData();
        if (raw && raw.length > 10) {
          var p = JSON.parse(raw);
          var draws = [];
          if (p && Array.isArray(p.draws)) {
            draws = p.draws;
          } else if (p && p.raw) {
            draws = FC.buildDrawsFromRaw(p.raw);
          }
          if (draws.length) {
            state.draws = draws;
            state.lastSyncAt = p.fetchedAt || p.generatedAt || null;
            state.source = p.source || 'AndroidBridge';
            return true;
          }
        }
      } catch (e) {
        /* 原生数据不可用时退回内置快照 */
      }
    }

    // 2) 开发期 / 首次安装：内置的 data.js 快照
    var payload = window.__DATA__ || null;
    if (!payload || !Array.isArray(payload.draws)) return false;
    state.draws = payload.draws;
    state.lastSyncAt = payload.generatedAt || null;
    state.source = payload.source || '';
    return true;
  }

  /** 原生层拉取完成后的回调入口 */
  window.onNativeData = function () {
    if (!loadData()) return;
    refreshing = false;
    setRefreshLabel('刷新', false);
    state.snapshot = FC.buildSnapshot(state.draws, 30);
    render();
    renderSyncBadge();
  };

  /** 原生层三次重试全部失败后的回调 */
  window.onRefreshFailed = function () {
    failRefresh();
  };

  /** 遥控器返回键：面板内回首页；首页不处理 */
  window.onNativeBack = function () {
    if (state.mode === 'panel') goHome();
  };

  function init() {
    if (!loadData()) {
      $('board').appendChild(el('div', 'empty', '未找到数据文件，请先运行：npm run build:data'));
      return;
    }

    // 调试用：index.html?game=3d
    try {
      var q = new URLSearchParams(window.location.search);
      var qg = q.get('game');
      if (qg && FC.GAME_ORDER.indexOf(qg) >= 0) state.game = qg;
      var qt = q.get('tool');
      if (qt && window.FC_TOOLS) {
        for (var ti = 0; ti < window.FC_TOOLS.length; ti++) {
          if (window.FC_TOOLS[ti].key === qt) state.tool = ti;
        }
        if (/^\d+$/.test(qt)) {
          var tn = Number(qt);
          if (tn >= 0 && tn < window.FC_TOOLS.length) state.tool = tn;
        }
      }
    } catch (e) {
      /* 老内核不支持 URLSearchParams 时忽略 */
    }

    state.snapshot = FC.buildSnapshot(state.draws, 30);
    // 初始界面：无 hash 时进首页；#panel=xxx 直接进对应面板（刷新/后退时保持）
    routeFromHash();
    renderSyncBadge();
    tick();
    bindKeys();
    var btn = $('refreshBtn');
    if (btn) btn.addEventListener('click', refreshNow);
    var back = $('backBtn');
    if (back) back.addEventListener('click', goHome);
    if (window.addEventListener) {
      window.addEventListener('popstate', routeFromHash);
      window.addEventListener('hashchange', routeFromHash);
    }
    fitStage();
    window.addEventListener('resize', fitStage);
    setInterval(tick, 1000);
    setInterval(renderSyncBadge, 60000);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
