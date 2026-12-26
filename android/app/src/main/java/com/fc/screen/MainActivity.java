package com.fc.screen;

import android.app.Activity;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.graphics.Color;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.KeyEvent;
import android.view.View;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import java.util.Calendar;

/**
 * 全屏常驻看板外壳。
 *
 * 职责刻意保持很薄：只做「显示 H5、拉数据、保活」三件事，
 * 所有数据解析与渲染都在 H5 里，避免原生与前端各写一套逻辑。
 */
public class MainActivity extends Activity {

    private static final long STALE_HOURS = 6; // 超过这个时长补拉一次
    private static final long HEARTBEAT_MS = 60_000L;
    private static final int RELOAD_HOUR = 4; // 每天凌晨软重启，防 WebView 内存泄漏

    private WebView web;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private volatile boolean fetching = false;
    private int reloadedDay = -1;
    private int retryCount = 0;

    private BroadcastReceiver screenOn;

    private final Runnable heartbeat = new Runnable() {
        @Override
        public void run() {
            Calendar now = Calendar.getInstance();
            int day = now.get(Calendar.DAY_OF_YEAR);

            if (now.get(Calendar.HOUR_OF_DAY) == RELOAD_HOUR && reloadedDay != day) {
                reloadedDay = day;
                if (web != null) web.reload();
            }

            // 盒子通常长期不关机，onResume 很少触发，靠这条兜底
            if (!fetching && Store.ageHours(MainActivity.this) > STALE_HOURS) {
                requestRefresh(true);
            }

            handler.postDelayed(this, HEARTBEAT_MS);
        }
    };

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);

        web = new WebView(this);
        web.setBackgroundColor(Color.BLACK);

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(true);
        s.setAllowContentAccess(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setTextZoom(100);

        web.setVerticalScrollBarEnabled(false);
        web.setHorizontalScrollBarEnabled(false);
        web.setWebViewClient(
                new WebViewClient() {
                    @Override
                    public void onPageFinished(WebView view, String url) {
                        notifyPage();
                    }
                });
        web.addJavascriptInterface(new Bridge(), "AndroidBridge");

        setContentView(web);
        hideSystemUi();
        web.loadUrl("file:///android_asset/www/index.html");

        // 开机 / 冷启动后强制拉取一次，不能等到数据超过 6 小时
        requestRefresh(true);
        handler.postDelayed(heartbeat, HEARTBEAT_MS);
    }

    @Override
    protected void onResume() {
        super.onResume();
        hideSystemUi();
        // 从待机/后台返回前台时也强制拉取一次
        requestRefresh(true);

        screenOn =
                new BroadcastReceiver() {
                    @Override
                    public void onReceive(Context context, Intent intent) {
                        // 电视重新亮屏时强制拉取
                        requestRefresh(true);
                    }
                };
        IntentFilter f = new IntentFilter(Intent.ACTION_SCREEN_ON);
        registerReceiver(screenOn, f);
    }

    @Override
    protected void onPause() {
        super.onPause();
        if (screenOn != null) {
            try {
                unregisterReceiver(screenOn);
            } catch (Exception ignored) {
            }
            screenOn = null;
        }
    }

    @Override
    protected void onDestroy() {
        handler.removeCallbacksAndMessages(null);
        if (web != null) {
            web.destroy();
            web = null;
        }
        super.onDestroy();
    }

    /** 看板是唯一界面，屏蔽返回键避免误退出 */
    @Override
    public boolean onKeyDown(int keyCode, KeyEvent event) {
        if (keyCode == KeyEvent.KEYCODE_BACK) {
            // 返回键交给页面：面板内回首页，首页不动，避免误退出看板
            if (event.getRepeatCount() == 0 && web != null) {
                web.evaluateJavascript("window.onNativeBack && window.onNativeBack();", null);
            }
            return true;
        }
        return super.onKeyDown(keyCode, event);
    }

    @Override
    public boolean onKeyUp(int keyCode, KeyEvent event) {
        if (keyCode == KeyEvent.KEYCODE_BACK) return true;
        return super.onKeyUp(keyCode, event);
    }

    private void hideSystemUi() {
        View decor = getWindow().getDecorView();
        decor.setSystemUiVisibility(
                View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                        | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
                        | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                        | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                        | View.SYSTEM_UI_FLAG_FULLSCREEN
                        | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY);
    }

    private void notifyPage() {
        if (web == null) return;
        web.evaluateJavascript("window.onNativeData && window.onNativeData();", null);
    }

    /**
     * @param force true 忽略新鲜度直接拉取；false 仅在数据过期时拉
     */
    private void requestRefresh(final boolean force) {
        if (fetching) return;
        if (!force && Store.ageHours(this) <= STALE_HOURS) return;

        fetching = true;
        new Thread(
                        new Runnable() {
                            @Override
                            public void run() {
                                final boolean ok = Fetcher.refreshAll(MainActivity.this);
                                fetching = false;
                                if (ok) {
                                    retryCount = 0;
                                    runOnUiThread(
                                            new Runnable() {
                                                @Override
                                                public void run() {
                                                    notifyPage();
                                                }
                                            });
                                } else {
                                    scheduleRetry();
                                }
                            }
                        })
                .start();
    }

    private void scheduleRetry() {
        int[] delays = {5_000, 15_000, 45_000};
        if (retryCount >= delays.length) {
            // 三次重试都失败：通知页面恢复「刷新」按钮，避免一直停在「刷新中…」
            runOnUiThread(
                    new Runnable() {
                        @Override
                        public void run() {
                            if (web != null) {
                                web.evaluateJavascript(
                                        "window.onRefreshFailed && window.onRefreshFailed();",
                                        null);
                            }
                        }
                    });
            return;
        }
        long delay = delays[retryCount];
        retryCount++;
        handler.postDelayed(
                new Runnable() {
                    @Override
                    public void run() {
                        requestRefresh(true);
                    }
                },
                delay);
    }

    /** H5 通过这个接口取数据 / 触发刷新 */
    private class Bridge {
        @JavascriptInterface
        public String getData() {
            String s = Store.read(MainActivity.this);
            return s == null ? "" : s;
        }

        @JavascriptInterface
        public void refresh() {
            requestRefresh(true);
        }

        @JavascriptInterface
        public String env() {
            return "Android "
                    + android.os.Build.VERSION.RELEASE
                    + " (SDK "
                    + android.os.Build.VERSION.SDK_INT
                    + ")";
        }
    }
}
