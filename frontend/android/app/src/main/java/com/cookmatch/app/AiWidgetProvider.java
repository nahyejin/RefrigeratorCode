package com.cookmatch.app;

import android.appwidget.AppWidgetManager;
import android.content.Context;
import android.os.Bundle;
import android.view.View;
import android.widget.RemoteViews;

/**
 * 홈 화면 위젯 4×1 — 「쿡 AI」(2026-12-30). 위 칸을 누르면 쿡 AI 가 열리고, 아래 셋은 그 말이 **입력칸에 채워진 채로** 열린다.
 * 곧바로 보내지 않는 이유: 한 번 물을 때마다 횟수가 줄어, 홈 화면에서 잘못 누른 것까지 세면 안 된다.
 * 어떤 말인지는 웹 `NativeShortcutBridge` 의 `CHAT_ASKS` 가 정한다(주소에는 이름표만 — 남이 만든 링크가 아무 말이나 채우지 못하게).
 */
public class AiWidgetProvider extends QuickWidgetProvider {

    /** 두 줄을 다 그리는 데 필요한 높이(dp): 여백 8 + 묻는 줄 42 + 사이 6 + 말 셋 34 + 여백 8 */
    private static final int TWO_ROWS_DP = 98;

    @Override
    protected int layoutId() {
        return R.layout.widget_ai;
    }

    @Override
    protected void bindButtons(Context context, RemoteViews views, int appWidgetId) {
        // 한 칸이 낮은 폰이면 묻는 줄만 남긴다(잘린 채로 두지 않게). 세로 화면의 높이 = MAX_HEIGHT.
        Bundle opts = AppWidgetManager.getInstance(context).getAppWidgetOptions(appWidgetId);
        int h = opts == null ? 0 : opts.getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT, 0);
        views.setViewVisibility(R.id.widget_ai_chips, h == 0 || h >= TWO_ROWS_DP ? View.VISIBLE : View.GONE);
        int base = 700000 + appWidgetId * 4;
        views.setOnClickPendingIntent(R.id.widget_ai_ask, openApp(context, base, CHAT_URI));
        views.setOnClickPendingIntent(R.id.widget_ai_chip_0, openApp(context, base + 1, CHAT_URI + "?ask=fridge"));
        views.setOnClickPendingIntent(R.id.widget_ai_chip_1, openApp(context, base + 2, CHAT_URI + "?ask=expiry"));
        views.setOnClickPendingIntent(R.id.widget_ai_chip_2, openApp(context, base + 3, CHAT_URI + "?ask=plan"));
    }
}
