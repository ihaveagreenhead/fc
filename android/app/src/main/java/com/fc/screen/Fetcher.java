package com.fc.screen;

import android.content.Context;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import java.util.TimeZone;

/**
 * 拉取中国福利彩票官网最近 100 期原始响应。
 *
 * 只用 HttpURLConnection 与 org.json —— 两者都在 Android 平台内，
 * 不引入 OkHttp / Gson 等第三方库，这样装完 SDK 后无需联网解析依赖即可编译。
 */
public final class Fetcher {

    private static final String API =
            "https://www.cwl.gov.cn/cwl_admin/front/cwlkj/search/kjxx/findDrawNotice";
    private static final String UA =
            "Mozilla/5.0 (Linux; Android 11) AppleWebKit/537.36 "
                    + "(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";
    private static final String[] GAMES = {"ssq", "3d", "kl8", "qlc"};
    private static final int ISSUE_COUNT = 100;
    private static final int[] RETRY_DELAYS = {5000, 15000};

    private Fetcher() {}

    /** 三个玩法全部成功才落盘；任一失败保留旧数据，避免半套数据覆盖掉可用的 */
    public static boolean refreshAll(Context ctx) {
        JSONObject raw = new JSONObject();
        for (String game : GAMES) {
            String body = fetchWithRetry(game);
            if (body == null) return false;
            try {
                raw.put(game, body);
            } catch (Exception e) {
                return false;
            }
        }
        try {
            JSONObject payload = new JSONObject();
            payload.put("source", "www.cwl.gov.cn");
            payload.put("fetchedAt", isoNow());
            payload.put("raw", raw);
            Store.write(ctx, payload.toString());
            return true;
        } catch (Exception e) {
            return false;
        }
    }

    private static String fetchWithRetry(String game) {
        for (int attempt = 0; attempt <= RETRY_DELAYS.length; attempt++) {
            try {
                String body = request(game);
                if (body != null && body.length() > 20) return body;
            } catch (Exception ignored) {
            }
            if (attempt < RETRY_DELAYS.length) {
                try {
                    Thread.sleep(RETRY_DELAYS[attempt]);
                } catch (InterruptedException e) {
                    Thread.currentThread().interrupt();
                    return null;
                }
            }
        }
        return null;
    }

    private static String request(String game) throws Exception {
        String url = API + "?name=" + game + "&issueCount=" + ISSUE_COUNT;
        HttpURLConnection conn = (HttpURLConnection) new URL(url).openConnection();
        try {
            conn.setRequestMethod("GET");
            conn.setConnectTimeout(15000);
            conn.setReadTimeout(20000);
            conn.setRequestProperty("User-Agent", UA);
            conn.setRequestProperty("Referer", "https://www.cwl.gov.cn/");
            conn.setRequestProperty("Accept", "application/json, text/javascript, */*; q=0.01");

            int code = conn.getResponseCode();
            if (code != 200) throw new Exception("HTTP " + code);

            InputStream in = conn.getInputStream();
            try {
                ByteArrayOutputStream bos = new ByteArrayOutputStream();
                byte[] buf = new byte[8192];
                int n;
                while ((n = in.read(buf)) > 0) bos.write(buf, 0, n);
                return new String(bos.toByteArray(), "UTF-8");
            } finally {
                in.close();
            }
        } finally {
            conn.disconnect();
        }
    }

    private static String isoNow() {
        SimpleDateFormat f = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ssXXX", Locale.US);
        f.setTimeZone(TimeZone.getTimeZone("Asia/Shanghai"));
        return f.format(new Date());
    }
}
