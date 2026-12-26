/**
 * 常用工具里的固定表格。
 * 固定表格依赖 core.js 中的玩法规格 / 开奖时间；频度表使用传入的开奖数据。
 */
(function (root) {
  'use strict';

  function comb(n, k) {
    if (k < 0 || k > n) return 0;
    k = Math.min(k, n - k);
    var r = 1;
    for (var i = 1; i <= k; i++) r = (r * (n - k + i)) / i;
    return Math.round(r);
  }

  function fmt(n) {
    return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  }

  function cellOf(count) {
    return count ? fmt(count * 2) : '/';
  }

  /* 双色球复式：红球 6-20 个 × 蓝球 1-16 个，金额（元） */
  function buildSsq() {
    var h = [];
    h.push('<table class="tool-table t-ssq"><thead>');
    h.push(
      '<tr><th class="rowhead" rowspan="2">红球／蓝球</th>' +
        '<th colspan="16">蓝球个数</th></tr><tr>'
    );
    for (var b = 1; b <= 16; b++) h.push('<th>' + b + '</th>');
    h.push('</tr></thead><tbody>');
    for (var r = 6; r <= 20; r++) {
      h.push('<tr><th class="rowhead">' + r + '</th>');
      for (var b2 = 1; b2 <= 16; b2++) {
        h.push('<td>' + fmt(comb(r, 6) * b2 * 2) + '</td>');
      }
      h.push('</tr>');
    }
    h.push('</tbody></table>');
    return h.join('');
  }

  /* 3D 复式：单选全复式 / 单选单复式 / 单选双复式 / 组选3复式 / 组选6复式 */
  function buildD3Fushi() {
    var h = [];
    h.push(
      '<table class="tool-table t-3d"><thead><tr>' +
        '<th class="rowhead">投注方式／选号个数</th>'
    );
    for (var n = 2; n <= 10; n++) h.push('<th>' + n + '</th>');
    h.push('</tr></thead><tbody>');

    var rows = [
      [
        '单选全复式',
        function (n) {
          return n >= 2 ? n * n * n : 0;
        },
      ],
      [
        '单选单复式',
        function (n) {
          return n >= 3 ? n * (n - 1) * (n - 2) : 0;
        },
      ],
      [
        '单选双复式',
        function (n) {
          return n >= 2 ? n * (n - 1) * 3 : 0;
        },
      ],
      [
        '组选3复式',
        function (n) {
          return n >= 2 ? n * (n - 1) : 0;
        },
      ],
      [
        '组选6复式',
        function (n) {
          return n >= 4 ? comb(n, 3) : 0;
        },
      ],
    ];

    for (var i = 0; i < rows.length; i++) {
      h.push('<tr><th class="rowhead">' + rows[i][0] + '</th>');
      for (var n2 = 2; n2 <= 10; n2++) {
        h.push('<td>' + cellOf(rows[i][1](n2)) + '</td>');
      }
      h.push('</tr>');
    }
    h.push('</tbody></table>');
    return h.join('');
  }

  /* 3D 和值跨度：行=跨度（0-9），列=和值（0-27），每格列出对应组选号码（0 跨为单选号码） */
  function d3NumberHtml(num) {
    var a = num.charAt(0);
    var b = num.charAt(1);
    var c = num.charAt(2);
    if (a === b && b === c) return '<span class="num-bao">' + num + '</span>';
    if (a === b || b === c || a === c) return '<span class="num-pair">' + num + '</span>';
    return num;
  }

  function buildD3SumSpan() {
    var matrix = [];
    var k;
    var s;
    for (k = 0; k <= 9; k++) {
      matrix[k] = [];
      for (s = 0; s <= 27; s++) matrix[k][s] = null;
    }

    // 只取升序组合，得到组选号码（如 067 代表 067/076/607/670/706/760）
    for (var a = 0; a <= 9; a++) {
      for (var b = a; b <= 9; b++) {
        for (var c = b; c <= 9; c++) {
          s = a + b + c;
          k = c - a;
          if (!matrix[k][s]) matrix[k][s] = [];
          matrix[k][s].push(String(a) + String(b) + String(c));
        }
      }
    }

    // 注数按表格里列出的号码个数统计（0 跨号码为单选，其余为组选号码，每个号码 1 注）
    var rowTotals = [];
    var colTotals = [];
    var grand = 0;
    for (k = 0; k <= 9; k++) {
      rowTotals[k] = 0;
      for (s = 0; s <= 27; s++) {
        var arr = matrix[k][s];
        rowTotals[k] += arr ? arr.length : 0;
      }
    }
    for (s = 0; s <= 27; s++) {
      colTotals[s] = 0;
      for (k = 0; k <= 9; k++) {
        var arr2 = matrix[k][s];
        colTotals[s] += arr2 ? arr2.length : 0;
      }
      grand += colTotals[s];
    }

    var h = [];
    h.push('<div class="sumspan-box">');
    h.push('<div class="sumspan-title">福彩3D和值与跨度对照表</div>');
    h.push('<div class="sumspan-frame">');
    h.push('<table class="tool-table t-sumspan"><thead><tr>');
    h.push('<th class="rowhead">跨度／和值</th>');
    h.push('<th class="rowhead">注数</th>');
    for (s = 0; s <= 27; s++) {
      h.push('<th class="' + (s % 2 === 0 ? 'hdr-even' : 'hdr-odd') + '">' + s + '</th>');
    }
    h.push('</tr></thead><tbody>');

    for (k = 0; k <= 9; k++) {
      h.push(
        '<tr><th class="rowhead ' +
          (k % 2 === 0 ? 'hdr-even' : 'hdr-odd') +
          '">' +
          k +
          '</th>'
      );
      h.push('<td class="total">' + rowTotals[k] + '</td>');
      for (s = 0; s <= 27; s++) {
        var cell = matrix[k][s];
        if (!cell) h.push('<td class="zero"></td>');
        else {
          var pieces = [];
          for (var n = 0; n < cell.length; n++) pieces.push(d3NumberHtml(cell[n]));
          h.push('<td class="nums">' + pieces.join('<br>') + '</td>');
        }
      }
      h.push('</tr>');
    }

    h.push('<tr><th class="rowhead total">合计</th>');
    h.push('<td class="total">' + grand + '</td>');
    for (s = 0; s <= 27; s++) h.push('<td class="total">' + colTotals[s] + '</td>');
    h.push('</tr>');

    h.push('</tbody></table>');
    h.push('</div>');
    h.push('</div>');
    return h.join('');
  }

  /* 快乐8 复式：选一至选十，选号个数 2-16，金额（元） */
  function buildKl8() {
    var h = [];
    h.push(
      '<table class="tool-table t-kl8"><thead><tr>' +
        '<th class="rowhead">玩法／选号个数</th>'
    );
    for (var m = 2; m <= 16; m++) h.push('<th>' + m + '</th>');
    h.push('</tr></thead><tbody>');

    for (var n = 1; n <= 10; n++) {
      h.push('<tr><th class="rowhead">选' + n + '</th>');
      for (var m2 = 2; m2 <= 16; m2++) {
        h.push('<td>' + (m2 > n ? fmt(comb(m2, n) * 2) : '/') + '</td>');
      }
      h.push('</tr>');
    }
    h.push('</tbody></table>');
    return h.join('');
  }

  /* 七乐彩复式：选号个数 8-16，注数和金额 */
  function buildQlc() {
    var h = [];
    h.push(
      '<table class="tool-table t-qlc"><thead><tr>' +
        '<th class="rowhead">选号个数</th>'
    );
    for (var m = 8; m <= 16; m++) h.push('<th>' + m + '</th>');
    h.push('</tr></thead><tbody>');

    h.push('<tr><th class="rowhead">注数</th>');
    for (var m2 = 8; m2 <= 16; m2++) h.push('<td>' + fmt(comb(m2, 7)) + '</td>');
    h.push('</tr>');

    h.push('<tr><th class="rowhead">金额（元）</th>');
    for (var m3 = 8; m3 <= 16; m3++) h.push('<td>' + fmt(comb(m3, 7) * 2) + '</td>');
    h.push('</tr>');

    h.push('</tbody></table>');
    return h.join('');
  }

  /* 开奖时间：直接取 core.js 中的时间表，避免两处不一致 */
  function buildSchedule() {
    var FC = root.FC;
    var order =
      FC && FC.GAME_ORDER ? FC.GAME_ORDER : ['ssq', '3d', 'kl8', 'qlc'];
    var dayNames = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
    var h = [
      '<table class="tool-table t-time"><thead><tr>' +
        '<th>玩法</th><th>开奖日</th><th>开奖时间</th></tr></thead><tbody>',
    ];
    for (var i = 0; i < order.length; i++) {
      var key = order[i];
      var label =
        FC && FC.GAME_SPEC && FC.GAME_SPEC[key] ? FC.GAME_SPEC[key].label : key;
      var sch = FC && FC.DRAW_SCHEDULE ? FC.DRAW_SCHEDULE[key] : null;
      var days = sch ? sch.days : [];
      var dayText =
        days.length === 7
          ? '每日'
          : days
              .map(function (d) {
                return dayNames[d];
              })
              .join('、');
      h.push(
        '<tr><td>' +
          label +
          '</td><td>' +
          dayText +
          '</td><td>' +
          (sch ? sch.time : '') +
          '</td></tr>'
      );
    }
    h.push('</tbody></table>');
    return h.join('');
  }

  function pad2(n) {
    return n < 10 ? '0' + n : String(n);
  }

  function recentDraws(draws, game, limit) {
    var list = (draws || []).filter(function (d) {
      return d && d.game === game;
    });
    list.sort(function (a, b) {
      return a.code < b.code ? 1 : a.code > b.code ? -1 : 0;
    });
    return list.slice(0, limit || 100);
  }

  function buildFreqBars(numbers, counts, max, padded) {
    var h = [];
    h.push('<div class="freq-area"><div class="freq-bars">');
    for (var i = 0; i < numbers.length; i++) {
      var n = numbers[i];
      var v = counts[n];
      var pct = max > 0 ? (v / max) * 90 : 0;
      h.push(
        '<div class="freq-col">' +
          '<div class="freq-count">' +
          v +
          '</div>' +
          '<div class="freq-bar" style="height:' +
          pct.toFixed(1) +
          '%"></div>' +
          '</div>'
      );
    }
    h.push('</div></div><div class="freq-axis">');
    for (var j = 0; j < numbers.length; j++) {
      h.push('<span>' + (padded ? pad2(numbers[j]) : String(numbers[j])) + '</span>');
    }
    h.push('</div>');
    return h.join('');
  }

  function buildFreqChart(kind, counts, size, max, total) {
    var isRed = kind === 'red';
    var h = [];
    h.push('<div class="freq-chart ' + (isRed ? 'freq-red' : 'freq-blue') + '">');
    h.push(
      '<div class="freq-head"><span class="freq-name">' +
        (isRed ? '红球' : '蓝球') +
        '（共 ' +
        total +
        ' 次）</span></div>'
    );
    h.push('<div class="freq-area"><div class="freq-bars">');
    for (var i = 1; i <= size; i++) {
      var v = counts[i];
      var pct = max > 0 ? (v / max) * 90 : 0;
      h.push(
        '<div class="freq-col">' +
          '<div class="freq-count">' +
          v +
          '</div>' +
          '<div class="freq-bar" style="height:' +
          pct.toFixed(1) +
          '%"></div>' +
          '</div>'
      );
    }
    h.push('</div></div><div class="freq-axis">');
    for (var j = 1; j <= size; j++) h.push('<span>' + pad2(j) + '</span>');
    h.push('</div></div>');
    return h.join('');
  }

  /* 双色球红/蓝球频度：统计最近 100 期 */
  function buildSsqFreq(draws) {
    var list = (draws || []).filter(function (d) {
      return d && d.game === 'ssq';
    });
    list.sort(function (a, b) {
      return a.code < b.code ? 1 : a.code > b.code ? -1 : 0;
    });
    var win = Math.min(100, list.length);
    if (!win) return '<div class="empty">暂无开奖数据</div>';
    list = list.slice(0, win);

    var red = [];
    var blue = [];
    var i;
    for (i = 1; i <= 33; i++) red[i] = 0;
    for (i = 1; i <= 16; i++) blue[i] = 0;
    var totalRed = 0;
    var totalBlue = 0;

    for (i = 0; i < list.length; i++) {
      var d = list[i];
      var nums = d.nums || [];
      for (var j = 0; j < nums.length; j++) {
        var r = nums[j];
        if (red[r] !== undefined) {
          red[r]++;
          totalRed++;
        }
      }
      if (blue[d.blue] !== undefined) {
        blue[d.blue]++;
        totalBlue++;
      }
    }

    var newest = list[0].code;
    var oldest = list[list.length - 1].code;
    var maxRed = 0;
    var maxBlue = 0;
    for (i = 1; i <= 33; i++) if (red[i] > maxRed) maxRed = red[i];
    for (i = 1; i <= 16; i++) if (blue[i] > maxBlue) maxBlue = blue[i];

    var h = [];
    h.push('<div class="ssq-freq-box">');
    h.push(
      '<div class="ssq-freq-meta">统计范围：最近 ' +
        win +
        ' 期（' +
        oldest +
        ' — ' +
        newest +
        '）</div>'
    );
    h.push('<div class="freq-chart-row">');
    h.push(buildFreqChart('red', red, 33, maxRed, totalRed));
    h.push(buildFreqChart('blue', blue, 16, maxBlue, totalBlue));
    h.push('</div>');
    h.push('</div>');
    return h.join('');
  }

  /* 福彩3D 数字 0-9 频度：分百位、十位、个位统计最近 100 期 */
  function buildD3Freq(draws) {
    var list = recentDraws(draws, '3d', 100);
    if (!list.length) return '<div class="empty">暂无开奖数据</div>';
    var counts = [[], [], []];
    var i;
    var p;
    for (p = 0; p < 3; p++) {
      for (i = 0; i <= 9; i++) counts[p][i] = 0;
    }
    var total = 0;
    for (i = 0; i < list.length; i++) {
      var nums = list[i].nums || [];
      for (p = 0; p < 3; p++) {
        var n = nums[p];
        if (n !== undefined && counts[p][n] !== undefined) {
          counts[p][n]++;
          total++;
        }
      }
    }
    var max = 0;
    for (p = 0; p < 3; p++) {
      for (i = 0; i <= 9; i++) if (counts[p][i] > max) max = counts[p][i];
    }
    var numbers = [];
    for (i = 0; i <= 9; i++) numbers.push(i);
    var posNames = ['百位', '十位', '个位'];
    var newest = list[0].code;
    var oldest = list[list.length - 1].code;
    var h = [];
    h.push('<div class="ssq-freq-box">');
    h.push(
      '<div class="ssq-freq-meta">统计范围：最近 ' +
        list.length +
        ' 期（' +
        oldest +
        ' — ' +
        newest +
        '） · 共 ' +
        total +
        ' 次</div>'
    );
    h.push('<div class="freq-chart-row freq-3d-row">');
    for (p = 0; p < 3; p++) {
      var posTotal = 0;
      for (i = 0; i <= 9; i++) posTotal += counts[p][i];
      h.push('<div class="freq-chart freq-3d">');
      h.push(
        '<div class="freq-head"><span class="freq-name">' +
          posNames[p] +
          '（共 ' +
          posTotal +
          ' 次）</span></div>'
      );
      h.push(buildFreqBars(numbers, counts[p], max, false));
      h.push('</div>');
    }
    h.push('</div></div>');
    return h.join('');
  }

  /* 快乐8 八区号码频度：统计最近 100 期 */
  function buildKl8Freq(draws) {
    var list = recentDraws(draws, 'kl8', 100);
    if (!list.length) return '<div class="empty">暂无开奖数据</div>';
    var counts = [];
    var i;
    for (i = 1; i <= 80; i++) counts[i] = 0;
    var total = 0;
    for (i = 0; i < list.length; i++) {
      var nums = list[i].nums || [];
      for (var j = 0; j < nums.length; j++) {
        var n = nums[j];
        if (counts[n] !== undefined) {
          counts[n]++;
          total++;
        }
      }
    }
    var max = 0;
    for (i = 1; i <= 80; i++) if (counts[i] > max) max = counts[i];
    var zoneNames = ['一区', '二区', '三区', '四区', '五区', '六区', '七区', '八区'];
    var zoneClasses = [
      'zone-a',
      'zone-a',
      'zone-b',
      'zone-b',
      'zone-c',
      'zone-c',
      'zone-d',
      'zone-d',
    ];
    var newest = list[0].code;
    var oldest = list[list.length - 1].code;
    var h = [];
    h.push('<div class="ssq-freq-box">');
    h.push(
      '<div class="ssq-freq-meta">统计范围：最近 ' +
        list.length +
        ' 期（' +
        oldest +
        ' — ' +
        newest +
        '） · 共 ' +
        total +
        ' 次</div>'
    );
    h.push('<div class="freq-zone-grid">');
    for (var z = 1; z <= 8; z++) {
      var start = (z - 1) * 10 + 1;
      var end = z * 10;
      var zoneNumbers = [];
      var zoneTotal = 0;
      for (var k = start; k <= end; k++) {
        zoneNumbers.push(k);
        zoneTotal += counts[k];
      }
      h.push('<div class="freq-chart freq-zone ' + zoneClasses[z - 1] + '">');
      h.push(
        '<div class="freq-head"><span class="freq-name">' +
          zoneNames[z - 1] +
          ' ' +
          pad2(start) +
          '-' +
          pad2(end) +
          '（' +
          zoneTotal +
          ' 次）</span></div>'
      );
      h.push(buildFreqBars(zoneNumbers, counts, max, true));
      h.push('</div>');
    }
    h.push('</div></div>');
    return h.join('');
  }

  root.FC_TOOLS = [
    {
      key: 'ssq_fushi',
      name: '双色球复式',
      title: '双色球复式投注金额表',
      sub: '单位：元　单张彩票投注金额上限 20,000 元，超出需拆票',
      note: '行 = 红球个数（6-20），列 = 蓝球个数（1-16）。红球 7-20 个或蓝球 2-16 个即为复式。',
      html: buildSsq(),
    },
    {
      key: 'ssq_freq',
      name: '双色球频度',
      title: '双色球红球 / 蓝球频度柱状图',
      sub: '统计最近 100 期',
      note: '柱高和柱顶数字表示该号码在统计范围内出现的次数；红球每期 6 个、蓝球每期 1 个。',
      build: function (draws) {
        return buildSsqFreq(draws);
      },
    },
    {
      key: 'd3_fushi',
      name: '3D复式',
      title: '福彩3D 复式投注金额表',
      sub: '单位：元　“选号个数”指所选的不同号码个数',
      note: '单选全复式：所选号码可重复排列；单选单复式：三位不重号；单选双复式：恰有两位相同；组选3复式 / 组选6复式为组选投注。',
      html: buildD3Fushi(),
    },
    {
      key: 'd3_sumspan',
      name: '3D和值跨度',
      title: '',
      sub: '',
      note: '行 = 跨度（0-9），列 = 和值（0-27）；蓝 = 豹子，红 = 组选3，黑 = 组选6，灰格 = 无号码。0 跨为单选号码；注数按列出号码统计，每注 2 元。',
      html: buildD3SumSpan(),
    },
    {
      key: 'd3_freq',
      name: '3D频度',
      title: '福彩3D 百 / 十 / 个位数字频度柱状图',
      sub: '统计最近 100 期',
      note: '按百位、十位、个位分别统计 0-9 每个数字出现的次数；每期 3 个数字，共 300 次。',
      build: function (draws) {
        return buildD3Freq(draws);
      },
    },
    {
      key: 'kl8_fushi',
      name: '快乐8复式',
      title: '快乐8 复式投注金额表',
      sub: '单位：元　选号个数 2-16',
      note: '金额 = 组合数 × 2 元；单张彩票投注注数不得超过 10,000 注，超出需拆票。',
      html: buildKl8(),
    },
    {
      key: 'kl8_freq',
      name: '快乐8频度',
      title: '快乐8 八区号码频度柱状图',
      sub: '统计最近 100 期',
      note: '按 01-10、11-20 … 71-80 分八个区域；柱高和柱顶数字为该号码在统计范围内出现的次数。',
      build: function (draws) {
        return buildKl8Freq(draws);
      },
    },
    {
      key: 'qlc_fushi',
      name: '七乐彩复式',
      title: '七乐彩 复式投注金额表',
      sub: '单位：元　选号个数 8-16',
      note: '从 30 个号码中选择 8-16 个号码，每 7 个号码的组合为一注，每注 2 元。',
      html: buildQlc(),
    },
    {
      key: 'schedule',
      name: '开奖时间',
      title: '福彩各玩法开奖时间表',
      sub: '常规开奖安排',
      note: '开奖后官方数据通常在开奖时间之后发布；节假日或临时调整以福彩官方公告为准。',
      html: buildSchedule(),
    },
  ];
})(typeof window !== 'undefined' ? window : this);
