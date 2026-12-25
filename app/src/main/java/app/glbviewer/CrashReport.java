package app.glbviewer;

import android.app.ActivityManager;
import android.app.ApplicationExitInfo;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.os.Build;
import android.util.Log;
import android.webkit.WebView;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.util.List;

/** 오류 내용을 글로 만들고, 저장하고, 보여 준다. 어디로도 보내지 않는다. */
final class CrashReport {
    static final String EXTRA_TEXT = "text";
    private static final String FILE = "crash.txt";
    private static final int MAX = 12000;

    private CrashReport() {
    }

    static String describe(Context context, String when, Throwable error) {
        StringBuilder s = new StringBuilder();
        s.append("GLB 뷰어 ").append(version(context)).append(", ").append(when).append('\n');
        s.append(Build.MANUFACTURER).append(' ').append(Build.MODEL)
                .append(", Android ").append(Build.VERSION.RELEASE)
                .append(" (API ").append(Build.VERSION.SDK_INT).append(")\n");
        s.append("WebView ").append(webView()).append('\n');
        if (error != null) s.append('\n').append(Log.getStackTraceString(error));
        return s.length() > MAX ? s.substring(0, MAX) : s.toString();
    }

    private static String version(Context context) {
        try {
            return context.getPackageManager().getPackageInfo(context.getPackageName(), 0).versionName;
        } catch (Exception e) {
            return "?";
        }
    }

    private static String webView() {
        try {
            PackageInfo p = WebView.getCurrentWebViewPackage();
            return p == null ? "없음" : p.packageName + " " + p.versionName;
        } catch (Throwable e) {
            return "?";
        }
    }

    static void show(Context context, String text) {
        context.startActivity(new Intent(context, CrashActivity.class)
                .putExtra(EXTRA_TEXT, text)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TASK));
    }

    static void save(Context context, String text) {
        try (FileOutputStream out = new FileOutputStream(new File(context.getFilesDir(), FILE))) {
            out.write(text.getBytes("UTF-8"));
        } catch (IOException e) {
            // 저장이 안 되면 화면으로만 보여 준다.
        }
    }

    static void clear(Context context) {
        new File(context.getFilesDir(), FILE).delete();
    }

    /** 지난번에 보여 주지 못한 오류가 있으면 한 번만 돌려준다. */
    static String takeLast(Context context) {
        File file = new File(context.getFilesDir(), FILE);
        if (file.exists()) {
            ByteArrayOutputStream all = new ByteArrayOutputStream();
            try (FileInputStream in = new FileInputStream(file)) {
                byte[] part = new byte[4096];
                int n;
                while ((n = in.read(part)) > 0) all.write(part, 0, n);
                return all.toString("UTF-8");
            } catch (IOException e) {
                return null;
            } finally {
                file.delete();
            }
        }
        return Build.VERSION.SDK_INT >= 30 ? lastNativeCrash(context) : null;
    }

    /** 그래픽 드라이버처럼 자바 밖에서 꺼진 경우는 시스템 기록에만 남는다. */
    private static String lastNativeCrash(Context context) {
        try {
            ActivityManager am = (ActivityManager) context.getSystemService(Context.ACTIVITY_SERVICE);
            List<ApplicationExitInfo> list = am.getHistoricalProcessExitReasons(null, 0, 1);
            if (list == null || list.isEmpty()) return null;
            ApplicationExitInfo last = list.get(0);
            if (last.getReason() != ApplicationExitInfo.REASON_CRASH_NATIVE) return null;
            SharedPreferences prefs = context.getSharedPreferences("crash", Context.MODE_PRIVATE);
            if (prefs.getLong("seen", 0) >= last.getTimestamp()) return null;
            prefs.edit().putLong("seen", last.getTimestamp()).commit();
            return describe(context, "지난번 실행 중 (네이티브 오류)", null) + "\n" + last;
        } catch (RuntimeException e) {
            return null;
        }
    }
}
