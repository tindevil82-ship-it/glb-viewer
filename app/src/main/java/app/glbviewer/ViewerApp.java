package app.glbviewer;

import android.app.Application;
import android.content.Context;
import android.os.Process;

/** 앱이 갑자기 꺼지면 오류 내용을 저장하고 {@link CrashActivity} 로 보여 준다. */
public class ViewerApp extends Application {
    static Thread.UncaughtExceptionHandler systemHandler;

    @Override
    protected void attachBaseContext(Context base) {
        super.attachBaseContext(base);
        systemHandler = Thread.getDefaultUncaughtExceptionHandler();
        Thread.setDefaultUncaughtExceptionHandler(new Thread.UncaughtExceptionHandler() {
            @Override
            public void uncaughtException(Thread thread, Throwable error) {
                try {
                    String text = CrashReport.describe(ViewerApp.this, "앱을 쓰는 중", error);
                    CrashReport.save(ViewerApp.this, text);
                    CrashReport.show(ViewerApp.this, text);
                } catch (Throwable ignored) {
                    // 보고에 실패해도 앱은 끝나야 한다.
                }
                Process.killProcess(Process.myPid());
                System.exit(10);
            }
        });
    }
}
