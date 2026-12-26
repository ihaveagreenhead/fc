# 电视端 APK

Android 全屏看板外壳。**不使用 Gradle**：工程零第三方依赖，直接用 SDK build-tools
里的 `aapt2 + javac + d8 + apksigner` 手工编译，几秒出包。

## 工具链位置

| 组件 | 路径 | 来源 |
|---|---|---|
| Android SDK | `E:\Android\Sdk` | 腾讯镜像手动下载解压 |
| Android 平台 | `E:\Android\Sdk\platforms\android-34\android.jar` | platform-34-ext7_r03.zip |
| 构建工具 | `E:\Android\Sdk\build-tools\36.0.0\` | build-tools_r36_windows.zip |
| JDK | `C:\Program Files\Android\Android Studio\jbr` | Android Studio 自带（JDK 25） |

> build-tools 用 36 而不是 34：腾讯镜像上没有 r34 的 Windows 包。
> 手工编包对 build-tools 版本没有要求，36 完全向下兼容。
>
> 以上为开发机默认路径，可通过 `build-manual.ps1` 的 `-Sdk`、`-Jbr`、`-Python` 参数覆盖。

## 出包

```powershell
# 1. 同步 H5（改过 web/ 就必须重跑）
npm run sync:assets

# 2. 编译
powershell -NoProfile -ExecutionPolicy Bypass -File E:\fc\android\build-manual.ps1
```

产物：`E:\fc\android\app-debug.apk`（约 97 KB）

脚本会在构建目录中生成临时 `debug.keystore` 并签名，可直接装机验证，不需要正式证书。
注意：每次构建都会生成新的签名；如果要覆盖安装到同一台电视，签名不一致时需先卸载旧版。

## 安装到电视

**USB**：拷 `app-debug.apk` 到 U 盘 → 电视文件管理器 → 允许安装未知来源应用。

**ADB**（同一局域网）：

```
adb connect 192.168.x.x:5555
adb install -r app-debug.apk
```

雷鸟/鹏6 需先在「关于本机」连点版本号开启开发者模式，再打开「网络调试」。

> 部分 TCL / 雷鸟国行电视的固件会拦截 `adb install`，返回
> `INSTALL_FAILED_VERIFICATION_FAILURE`。这种情况可改用 U 盘安装，或通过电视自带的
> 「多屏互动」推送 APK；这不是 APK 本身的问题。

## 开机自启

APK 注册了 `BOOT_COMPLETED` 广播，但 Android 10+ 限制后台启动 Activity，电视 ROM
可能拦截。若开机没自动进入看板：

1. 电视设置里授予本应用「自启动 / 后台弹出界面」权限
2. 设为默认桌面（最可靠）：

   ```
   adb shell cmd package set-home-activity com.fc.screen/.MainActivity
   ```

## 架构

```
原生层（Java，4 个文件，约 400 行）        H5 层
──────────────────────────────────       ─────────────────────
HttpURLConnection 拉官网原始响应    →     shared/core.js 归一化
文件存储 draws_raw.json                  web/app.js 渲染三张走势表
WebView 全屏加载 assets/www
开机自启 / 保活 / 每日 04:00 软重启
```

**原生层不做任何数据解析**，只把官网裸响应当字符串存盘，由 `FC.buildDrawsFromRaw()`
统一解析。数据口径只有 `shared/core.js` 一个真相来源。

## 手工编包踩过的坑（改脚本时注意）

1. **`aapt2 link` 要求 manifest 有 `package` 属性**，而 AGP 8 用 `namespace`。
   脚本在构建期把 `package="com.fc.screen"` 注入一份临时 manifest，两边的写法都不破坏。
2. **aapt2 在 Windows 上写出的 asset 条目名带反斜杠**（`assets/www\app.js`）。
   Android AssetManager 按 `/` 字面查找，反斜杠条目取不到，装上去就是白屏。
   脚本在打包阶段重建 zip，把路径统一成正斜杠。
3. **targetSdk 30+ 要求 `resources.arsc` 不压缩**，否则安装被拒。
   重建 zip 时对该条目单独使用 `NoCompression`。
4. **`classes.dex` 必须真的进包**。缺了它 APK 照样能安装、能验签，但一启动就崩。
   脚本末尾有硬校验，缺 dex 或路径未归一都直接抛错。

## 已知风险

| 风险 | 说明 |
|---|---|
| 开机自启被拦截 | 见上节，用默认桌面兜底 |
| 电视自动待机 | 需在电视设置里关闭「无操作自动关机」 |
| 老系统 TLS | minSdk 21，鹏6 为 Android 11 左右，无此问题 |
| 系统 OTA 重置权限 | 升级后自启设置可能丢失，需重新配置 |
