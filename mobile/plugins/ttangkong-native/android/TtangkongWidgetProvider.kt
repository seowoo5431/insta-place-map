// TtangkongWidgetProvider.kt
// 땅콩 Android 홈 화면 위젯(#52) — TestFlight 와 무관하게, Android 빌드에 붙일 때 쓰는 원본.
//
// 지금 앱은 Android 에서 위젯을 조용히 건너뛴다(위젯 데이터를 쓰는 네이티브 모듈이 iOS 전용).
// 이 파일은 "담기" 바로가기만으로도 쓸 수 있는 최소 위젯이고, 데이터를 보여 주려면
// modules/ttangkong-widget 에 Android 모듈(SharedPreferences 쓰기)을 추가하면 된다.
//
// 붙이는 순서는 plugins/ttangkong-native/README.md 의 Android 절을 따른다.
package com.seowoo.pinmap.widget

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.widget.RemoteViews

class TtangkongWidgetProvider : AppWidgetProvider() {
  override fun onUpdate(context: Context, manager: AppWidgetManager, appWidgetIds: IntArray) {
    for (id in appWidgetIds) {
      val views = RemoteViews(context.packageName, R.layout.ttangkong_widget)
      // 담기: 앱의 퀵캡처 딥링크(pinmap://add)로 바로 연다.
      val intent = Intent(Intent.ACTION_VIEW, Uri.parse("pinmap://add")).apply {
        setPackage(context.packageName)
        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)
      }
      val pending = PendingIntent.getActivity(
        context,
        id,
        intent,
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
      )
      views.setOnClickPendingIntent(R.id.ttangkong_widget_add, pending)
      manager.updateAppWidget(id, views)
    }
  }
}
