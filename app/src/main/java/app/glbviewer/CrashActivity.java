package app.glbviewer;

import android.app.Activity;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.Intent;
import android.graphics.Color;
import android.graphics.Typeface;
import android.os.Bundle;
import android.view.View;
import android.view.ViewGroup;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

/** 오류 내용과 복사 버튼. 여기서 또 꺼지지 않도록 기본 부품만 쓴다. */
public class CrashActivity extends Activity {
    private String text;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        // 이 화면에서 난 오류로 이 화면을 다시 띄우지 않는다.
        Thread.setDefaultUncaughtExceptionHandler(ViewerApp.systemHandler);
        CrashReport.clear(this);
        build();
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        CrashReport.clear(this);
        build();
    }

    private void build() {
        text = getIntent().getStringExtra(CrashReport.EXTRA_TEXT);
        if (text == null) text = "오류 내용이 비어 있어요.";
        int pad = Math.round(20 * getResources().getDisplayMetrics().density);

        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setPadding(pad, pad, pad, pad);
        box.setBackgroundColor(Color.rgb(0x1d, 0x20, 0x24));
        box.setFitsSystemWindows(true);

        TextView title = new TextView(this);
        title.setText("앱에 오류가 났어요");
        title.setTextSize(20);
        title.setTextColor(Color.WHITE);
        box.addView(title);

        TextView hint = new TextView(this);
        hint.setText("아래 내용을 복사해서 Claude에게 붙여 넣어 주세요.");
        hint.setTextColor(Color.LTGRAY);
        hint.setPadding(0, pad / 2, 0, pad / 2);
        box.addView(hint);

        TextView body = new TextView(this);
        body.setText(text);
        body.setTextSize(12);
        body.setTextColor(Color.LTGRAY);
        body.setTypeface(Typeface.MONOSPACE);
        body.setTextIsSelectable(true);
        ScrollView scroll = new ScrollView(this);
        scroll.addView(body);
        box.addView(scroll, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1));

        final Button copy = new Button(this);
        copy.setText("오류 내용 복사");
        copy.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                ClipboardManager board = (ClipboardManager) getSystemService(Context.CLIPBOARD_SERVICE);
                board.setPrimaryClip(ClipData.newPlainText("GLB 뷰어 오류", text));
                copy.setText("복사했어요");
            }
        });
        box.addView(copy);

        Button again = new Button(this);
        again.setText("앱 다시 열기");
        again.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                startActivity(new Intent(CrashActivity.this, MainActivity.class)
                        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TASK));
                finish();
            }
        });
        box.addView(again);
        setContentView(box);
    }
}
