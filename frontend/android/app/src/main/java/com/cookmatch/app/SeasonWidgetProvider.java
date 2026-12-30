package com.cookmatch.app;

import android.appwidget.AppWidgetManager;
import android.content.Context;
import android.content.SharedPreferences;
import android.view.View;
import android.widget.RemoteViews;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;

/**
 * 홈 화면 위젯 2×2 — 「제철 밥상」(2026-12-30). 제철이면서 예년 이맘때보다 싼 재료를 셋까지 보여 주고, 누르면 앱의 제철 밥상을 연다.
 *
 * 마이캘린더 위젯과 달리 **서버에서 직접 받는다** — 시세는 누구에게나 같은 공개 값이라 로그인이 필요 없다. 여섯 시간마다(시세는 하루
 * 한 번 바뀐다) 받고, 못 받으면 마지막으로 받은 값을 그대로 둔다. 값은 앱의 제철 밥상 화면과 같은 주소에서 온다.
 */
public class SeasonWidgetProvider extends QuickWidgetProvider {

    private static final String SEASON_URI = "com.cookmatch.app://season";
    private static final String API =
            "https://refrigeratorcode-production.up.railway.app/api/recipes/cheap?basis=normal&period_type=all&size=1";
    private static final String PREFS = "cookmatch_season_widget";
    private static final String KEY = "last";

    private static final int[] ROWS = { R.id.season_row_0, R.id.season_row_1, R.id.season_row_2 };
    private static final int[] NAMES = { R.id.season_name_0, R.id.season_name_1, R.id.season_name_2 };
    private static final int[] PCTS = { R.id.season_pct_0, R.id.season_pct_1, R.id.season_pct_2 };

    @Override
    protected int layoutId() {
        return R.layout.widget_season;
    }

    @Override
    protected boolean keepSquare() {
        return true;
    }

    /** 받아 둔 값으로 먼저 그리고, 뒤에서 새로 받아 다시 그린다. */
    @Override
    public void onUpdate(Context context, AppWidgetManager manager, int[] ids) {
        super.onUpdate(context, manager, ids);
        final PendingResult pending = goAsync();
        final Context app = context.getApplicationContext();
        new Thread(() -> {
            try {
                String body = fetch();
                new JSONObject(body).getJSONArray("falling"); // 모양이 맞을 때만 갈아 끼운다
                app.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString(KEY, body).apply();
                super.onUpdate(app, manager, ids);
            } catch (Exception ignored) {
                // 인터넷이 없거나 서버가 쉬면 지난 값을 그대로 둔다
            } finally {
                if (pending != null) pending.finish();
            }
        }).start();
    }

    private static String fetch() throws Exception {
        HttpURLConnection c = (HttpURLConnection) new URL(API).openConnection();
        c.setConnectTimeout(4000);
        c.setReadTimeout(4000);
        try {
            if (c.getResponseCode() != 200) throw new IllegalStateException("HTTP " + c.getResponseCode());
            InputStream in = c.getInputStream();
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buf = new byte[8192];
            for (int n; (n = in.read(buf)) > 0; ) out.write(buf, 0, n);
            return out.toString("UTF-8");
        } finally {
            c.disconnect();
        }
    }

    @Override
    protected void bindButtons(Context context, RemoteViews views, int appWidgetId) {
        views.setOnClickPendingIntent(R.id.widget_season_card, openApp(context, 800000 + appWidgetId, SEASON_URI));
        SharedPreferences prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        String raw = prefs.getString(KEY, null);
        int shown = 0;
        String asOf = "";
        if (raw != null) {
            try {
                JSONObject data = new JSONObject(raw);
                asOf = data.isNull("as_of") ? "" : data.optString("as_of", "");
                JSONArray list = data.getJSONArray("falling");
                for (int i = 0; i < list.length() && shown < ROWS.length; i++) {
                    JSONObject item = list.getJSONObject(i);
                    if (item.isNull("season") || item.optString("season").isEmpty()) continue; // 제철인 것만
                    views.setTextViewText(NAMES[shown], item.getString("name"));
                    views.setTextViewText(PCTS[shown], "▼" + item.getInt("pct") + "%");
                    shown++;
                }
            } catch (Exception ignored) {
                // 깨진 값이면 아래 안내로
            }
        }
        for (int i = 0; i < ROWS.length; i++) views.setViewVisibility(ROWS[i], i < shown ? View.VISIBLE : View.GONE);
        views.setViewVisibility(R.id.season_empty, shown == 0 ? View.VISIBLE : View.GONE);
        if (shown == 0) {
            views.setTextViewText(R.id.season_empty,
                    context.getString(raw == null ? R.string.widget_season_loading : R.string.widget_season_none));
        }
        // 「2026-12-29」 → 「예년 대비 · KAMIS 12.29」
        boolean dated = shown > 0 && asOf.length() == 10;
        views.setViewVisibility(R.id.season_source, dated ? View.VISIBLE : View.GONE);
        if (dated) {
            views.setTextViewText(R.id.season_source,
                    context.getString(R.string.widget_season_source, asOf.substring(5).replace('-', '.')));
        }
    }
}
