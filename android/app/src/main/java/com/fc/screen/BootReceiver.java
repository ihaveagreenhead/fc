package com.fc.screen;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/**
 * 开机自启。
 *
 * 注意：Android 10 起系统限制「后台启动 Activity」，部分电视 ROM 会拦截这里，
 * 表现为开机后仍停在桌面。此时有两种兜底：
 *   1) 在电视系统设置里给本应用授予「自启动 / 后台弹出界面」权限；
 *   2) 通过 ADB 把本应用设为默认桌面：
 *      adb shell cmd package set-home-activity com.fc.screen/.MainActivity
 */
public class BootReceiver extends BroadcastReceiver {

    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent == null) return;
        if (!Intent.ACTION_BOOT_COMPLETED.equals(intent.getAction())) return;

        try {
            Intent i = new Intent(context, MainActivity.class);
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            context.startActivity(i);
        } catch (Exception ignored) {
            // 被系统拦截时静默失败，交给上面两种兜底方式
        }
    }
}
