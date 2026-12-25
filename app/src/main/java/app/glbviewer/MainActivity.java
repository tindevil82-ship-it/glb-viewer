package app.glbviewer;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.database.Cursor;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.OpenableColumns;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowInsets;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.ValueCallback;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;

import org.json.JSONObject;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.HashMap;
import java.util.Map;

/** 파일 고르기와 "연결 프로그램"을 맡고, 고른 파일을 앱 안의 3D 화면(assets/app)으로 넘긴다. */
public class MainActivity extends Activity {
    // 이 주소는 인터넷으로 나가지 않고 아래 intercept()가 앱 안에서 답한다.
    static final String HOST = "appassets.androidplatform.net";
    static final String HOME = "https://" + HOST + "/app/index.html";
    private static final int PICK = 1;
    private static final String STATE_URI = "uri";

    private FrameLayout frame;
    private WebView web;
    private boolean ready;
    private int serial;
    private Uri current;
    private boolean pending;
    private String pendingError;
    private int[] insets = {0, 0, 0, 0};

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        try {
            String last = CrashReport.takeLast(this);
            if (last != null) {
                CrashReport.show(this, last);
                finish();
                return;
            }
            start(state);
        } catch (Throwable t) {
            CrashReport.show(this, CrashReport.describe(this, "앱을 켜는 중", t));
            finish();
        }
    }

    private void start(Bundle state) {
        drawBehindSystemBars();
        frame = new FrameLayout(this);
        frame.setBackgroundColor(Color.rgb(0x1d, 0x20, 0x24));
        frame.setOnApplyWindowInsetsListener(new View.OnApplyWindowInsetsListener() {
            @Override
            public WindowInsets onApplyWindowInsets(View v, WindowInsets in) {
                readInsets(in);
                return in;
            }
        });
        setContentView(frame);
        createWebView();

        String saved = state == null ? null : state.getString(STATE_URI);
        if (saved != null) {
            open(Uri.parse(saved));
        } else if (state == null) {
            handle(getIntent());
        }
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handle(intent);
    }

    @Override
    protected void onSaveInstanceState(Bundle out) {
        super.onSaveInstanceState(out);
        if (current != null) out.putString(STATE_URI, current.toString());
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (web != null) web.onResume();
    }

    @Override
    protected void onPause() {
        if (web != null) web.onPause();
        super.onPause();
    }

    @Override
    protected void onDestroy() {
        destroyWebView();
        super.onDestroy();
    }

    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        if (web == null || !ready) {
            super.onBackPressed();
            return;
        }
        web.evaluateJavascript("App.back()", new ValueCallback<String>() {
            @Override
            public void onReceiveValue(String result) {
                if (!"true".equals(result)) finish();
            }
        });
    }

    // ---- 파일 열기 ----

    private void handle(Intent intent) {
        if (intent == null) return;
        Uri uri = null;
        if (Intent.ACTION_VIEW.equals(intent.getAction())) {
            uri = intent.getData();
        } else if (Intent.ACTION_SEND.equals(intent.getAction())) {
            Object extra = intent.getExtras() == null ? null : intent.getExtras().get(Intent.EXTRA_STREAM);
            if (extra instanceof Uri) uri = (Uri) extra;
        }
        if (uri != null) open(uri);
    }

    void pickFile() {
        // GLB 형식을 모르는 휴대폰이 많아서 모든 파일을 보여 준다.
        Intent pick = new Intent(Intent.ACTION_OPEN_DOCUMENT)
                .addCategory(Intent.CATEGORY_OPENABLE)
                .setType("*/*");
        try {
            startActivityForResult(pick, PICK);
        } catch (ActivityNotFoundException e) {
            showError("이 휴대폰에서 파일 고르기 화면을 찾지 못했어요.");
        }
    }

    @Override
    protected void onActivityResult(int request, int result, Intent data) {
        super.onActivityResult(request, result, data);
        if (request == PICK && result == RESULT_OK && data != null && data.getData() != null) {
            open(data.getData());
        }
    }

    private void open(Uri uri) {
        // 다른 앱이 이 앱의 내부 파일을 가리키는 주소를 넘겨도 열지 않도록 content 만 받는다.
        if (!"content".equals(uri.getScheme())) {
            showError("이 앱에서는 파일을 바로 받을 수 없어요. 파일 열기로 골라 주세요.");
            return;
        }
        current = uri;
        serial++;
        pending = true;
        deliver();
    }

    private void showError(String text) {
        pendingError = text;
        deliver();
    }

    /** 3D 화면이 준비된 뒤에만 파일이나 안내를 넘긴다. */
    private void deliver() {
        if (!ready || web == null) return;
        if (pendingError != null) {
            run("App.error(" + JSONObject.quote(pendingError) + ")");
            pendingError = null;
        }
        if (pending && current != null) {
            pending = false;
            String name = null;
            long size = 0;
            try (Cursor c = getContentResolver().query(current,
                    new String[]{OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE}, null, null, null)) {
                if (c != null && c.moveToFirst()) {
                    if (!c.isNull(0)) name = c.getString(0);
                    if (c.getColumnCount() > 1 && !c.isNull(1)) size = c.getLong(1);
                }
            } catch (RuntimeException e) {
                // 이름을 못 알아내도 파일은 열어 본다.
            }
            if (name == null) name = current.getLastPathSegment();
            if (name == null) name = "model.glb";
            run("App.open(" + JSONObject.quote("/model/" + serial) + "," + JSONObject.quote(name) + "," + size + ")");
        }
    }

    private void run(String js) {
        web.evaluateJavascript(js, null);
    }

    // ---- 3D 화면 ----

    @SuppressWarnings("SetJavaScriptEnabled")
    private void createWebView() {
        ready = false;
        web = new WebView(this);
        web.setBackgroundColor(Color.rgb(0x1d, 0x20, 0x24));
        web.setOverScrollMode(View.OVER_SCROLL_NEVER);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setBlockNetworkLoads(true);
        s.setSupportZoom(false);
        web.addJavascriptInterface(new Bridge(), "Native");
        web.setWebViewClient(new Client());
        frame.addView(web, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        web.loadUrl(HOME);
    }

    private void destroyWebView() {
        ready = false;
        if (web == null) return;
        frame.removeView(web);
        web.destroy();
        web = null;
    }

    private final class Bridge {
        @JavascriptInterface
        public void pickFile() {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    MainActivity.this.pickFile();
                }
            });
        }

        @JavascriptInterface
        public void ready() {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    if (web == null) return;
                    ready = true;
                    sendInsets();
                    deliver();
                }
            });
        }

        /** 3D 화면 쪽 코드가 시작하지 못했을 때 오류 내용을 받는다. */
        @JavascriptInterface
        public void report(final String text) {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    MainActivity.this.report(text);
                }
            });
        }
    }

    private void report(String text) {
        CrashReport.show(this, CrashReport.describe(this, "3D 화면을 켜는 중", null) + "\n" + text);
    }

    private final class Client extends WebViewClient {
        @Override
        public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
            if (request.isForMainFrame()) report(error.getErrorCode() + " " + error.getDescription() + "\n" + request.getUrl());
        }

        @Override
        public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
            return intercept(request.getUrl());
        }

        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            return true; // 앱 화면 밖으로 나가지 않는다.
        }

        @Override
        public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
            // 모델이 메모리보다 크면 3D 화면만 꺼진다. 앱은 살려 두고 새 화면을 띄운다.
            if (view != web) return true;
            destroyWebView();
            current = null;
            pending = false;
            pendingError = "3D 화면이 꺼졌어요. 모델이 이 휴대폰 메모리보다 큰 것 같아요.";
            createWebView();
            return true;
        }
    }

    WebResourceResponse intercept(Uri url) {
        // blob: 과 data: 는 화면 안에서만 쓰는 주소라 그대로 둔다.
        if (!"https".equals(url.getScheme())) return null;
        String path = url.getPath();
        if (!HOST.equals(url.getHost()) || path == null) return missing();
        try {
            if (path.startsWith("/model/")) {
                Uri uri = current;
                if (uri == null || !path.equals("/model/" + serial)) return missing();
                InputStream in = getContentResolver().openInputStream(uri);
                return in == null ? missing() : found("application/octet-stream", in);
            }
            if (path.startsWith("/app/") && !path.contains("..")) {
                return found(mime(path), getAssets().open(path.substring(1)));
            }
        } catch (IOException | RuntimeException e) {
            // 파일이 지워졌거나 읽을 권한이 끝난 경우.
        }
        return missing();
    }

    private static String mime(String path) {
        if (path.endsWith(".html")) return "text/html";
        if (path.endsWith(".js")) return "text/javascript";
        if (path.endsWith(".css")) return "text/css";
        if (path.endsWith(".wasm")) return "application/wasm";
        return "application/octet-stream";
    }

    private static WebResourceResponse found(String mime, InputStream in) {
        Map<String, String> headers = new HashMap<>();
        headers.put("Cache-Control", "no-store");
        return new WebResourceResponse(mime, mime.startsWith("text/") ? "utf-8" : null, 200, "OK", headers, in);
    }

    private static WebResourceResponse missing() {
        return new WebResourceResponse("text/plain", "utf-8", 404, "Not Found",
                new HashMap<>(), new ByteArrayInputStream(new byte[0]));
    }

    // ---- 상태 표시줄·카메라 구멍 피하기 ----

    @SuppressWarnings("deprecation")
    private void drawBehindSystemBars() {
        if (Build.VERSION.SDK_INT >= 28) {
            WindowManager.LayoutParams p = getWindow().getAttributes();
            p.layoutInDisplayCutoutMode = Build.VERSION.SDK_INT >= 30
                    ? WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS
                    : WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
            getWindow().setAttributes(p);
        }
        if (Build.VERSION.SDK_INT >= 30) {
            getWindow().setDecorFitsSystemWindows(false);
        } else {
            getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                    | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION);
        }
    }

    @SuppressWarnings("deprecation")
    private void readInsets(WindowInsets in) {
        if (Build.VERSION.SDK_INT >= 30) {
            android.graphics.Insets i = in.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout());
            insets = new int[]{i.top, i.right, i.bottom, i.left};
        } else {
            insets = new int[]{in.getSystemWindowInsetTop(), in.getSystemWindowInsetRight(),
                    in.getSystemWindowInsetBottom(), in.getSystemWindowInsetLeft()};
        }
        sendInsets();
    }

    private void sendInsets() {
        if (!ready || web == null) return;
        float d = getResources().getDisplayMetrics().density;
        run("App.insets(" + insets[0] / d + "," + insets[1] / d + "," + insets[2] / d + "," + insets[3] / d + ")");
    }
}
