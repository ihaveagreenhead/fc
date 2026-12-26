package com.fc.screen;

import android.content.Context;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;

/**
 * 本地数据文件：只存官方接口的原始响应（不解析），解析由 H5 的 core.js 负责。
 * 写入用「临时文件 + rename」，避免断电留下半个 JSON 导致下次启动读不出数据。
 */
public final class Store {

    private static final String FILE = "draws_raw.json";

    private Store() {}

    public static File file(Context c) {
        return new File(c.getFilesDir(), FILE);
    }

    public static String read(Context c) {
        File f = file(c);
        if (!f.exists()) return null;
        try {
            return readAll(new FileInputStream(f));
        } catch (IOException e) {
            return null;
        }
    }

    public static void write(Context c, String text) throws IOException {
        File f = file(c);
        File tmp = new File(c.getFilesDir(), FILE + ".tmp");
        FileOutputStream out = new FileOutputStream(tmp);
        try {
            out.write(text.getBytes("UTF-8"));
            out.flush();
            out.getFD().sync();
        } finally {
            out.close();
        }
        if (!tmp.renameTo(f)) {
            f.delete();
            if (!tmp.renameTo(f)) throw new IOException("rename failed");
        }
    }

    /** 距离上次成功拉取的小时数；从未成功时返回一个很大的值 */
    public static long ageHours(Context c) {
        File f = file(c);
        if (!f.exists()) return Long.MAX_VALUE / 4;
        return (System.currentTimeMillis() - f.lastModified()) / 3_600_000L;
    }

    private static String readAll(InputStream in) throws IOException {
        try {
            ByteArrayOutputStream bos = new ByteArrayOutputStream();
            byte[] buf = new byte[8192];
            int n;
            while ((n = in.read(buf)) > 0) bos.write(buf, 0, n);
            return new String(bos.toByteArray(), "UTF-8");
        } finally {
            in.close();
        }
    }
}
