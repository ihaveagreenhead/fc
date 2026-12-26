# 福彩数据看板

门店内常驻的电子看板，展示双色球 / 福彩3D / 快乐8 / 七乐彩 的开奖结果与号码出现频度。

- 纯单机运行，不需要服务器
- 零依赖前端，无构建步骤
- 数据每日由应用启动时拉取一次
- 常用工具页：复式投注表、3D 和值跨度表、频度柱状图、开奖时间表
- Android TV 全屏版，见 [android/README.md](android/README.md)

## 快速预览

在浏览器里直接打开：

```
web/index.html
```

可直接指定玩法与统计窗口（调试用）：

```
web/index.html?game=3d&window=50
```

也可以启动本地预览服务：

```
npm run serve
# 打开 http://127.0.0.1:8001/web/index.html
```

遥控器 / 键盘：`←→` 切换玩法，`↑↓` 切换统计期数（10/30/50/100），`0` 显示环境信息。

## 数据

| 命令 | 作用 |
|---|---|
| `npm run fetch` | 从福彩官网拉取四玩法最近 100 期，合并进 `data/draws.json` |
| `npm run sample` | 生成合成数据（无网络时开发用，号码是随机的） |
| `npm run build:data` | 把 `data/draws.json` 转成 `web/data.js`，供页面读取 |
| `npm run stats` | 打印频度快照并做一致性断言 |

数据流：

```
福彩官网 API ──fetch.mjs──▶ data/draws.json ──build-data.mjs──▶ web/data.js ──▶ 页面渲染
```

`web/data.js` 是生成物，不要手改。改完数据后需重新执行 `npm run build:data`。

## 目录

```
shared/core.js        玩法规格、开奖时间表、响应归一化、频度计算（Node 与浏览器共用）
pipeline/fetch.mjs    官网拉取 + 幂等合并 + 原子写入
pipeline/sample.mjs   合成数据生成
pipeline/build-data.mjs   数据打包成页面可读的 data.js
pipeline/verify.mjs   自检
web/                  看板页面（原生 HTML/CSS/JS）
web/tools.js          常用工具（复式表、和值跨度、频度柱状图）
data/draws.json       本地数据
docs/solution.md      技术方案
android/              Android TV 全屏外壳与构建脚本
pipeline/server.mjs   本地预览服务
```

## Android 版

Android TV 端使用全屏 WebView 加载同一套 H5 资源，构建、安装与开机自启见
[android/README.md](android/README.md)。

## 设计约束

- 页面按 1920×1080 设计，再由 `transform: scale()` 适配实际屏幕，4K 面板按 2 倍放大
- 电视无滚动条，任何内容溢出即被裁切，改动布局后必须核算尺寸
- 号码卡固定显示期号与开奖日期，用于区分数据新旧
- 频度页脚常驻声明：历史统计不构成投注建议

## 许可

本项目采用 MIT License，详见 [LICENSE](LICENSE)。
