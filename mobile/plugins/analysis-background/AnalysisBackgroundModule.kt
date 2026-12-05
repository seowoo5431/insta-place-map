package __APP_PACKAGE__.analysisbackground

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.content.pm.PackageManager
import android.os.Build
import android.os.SystemClock
import com.facebook.react.bridge.*
import com.facebook.react.modules.core.DeviceEventManagerModule
import java.net.HttpURLConnection
import java.net.URI
import java.security.MessageDigest

private const val REVIEW_EXTRA = "pinmap.analysis.reviewId"
private const val REVIEW_EVENT = "pinmapAnalysisReview"

internal class AnalysisJob(
  val owner: String, val localId: String, var remoteId: String?, val baseUrl: String,
  @Volatile var token: String, val url: String?, val text: String?, val ownerGeneration: Long, val generation: Long,
  @Volatile var minAttempts: Int
) {
  val started = SystemClock.elapsedRealtime()
  var nextPoll = 0L
  var errors = 0
  @Volatile var canceled = false
  @Volatile var connection: HttpURLConnection? = null
  fun dispose() { canceled = true; token = ""; connection?.disconnect(); connection = null }
}

// One process and lock: JS and the worker claim through the same path.
internal object AnalysisState {
  val lock = Any()
  var owner: String? = null
  var visible: String? = null
  var foreground = false
  var servicePending = false
  var stopping = false
  val jobs = linkedMapOf<String, AnalysisJob>()
  var ownerGeneration = 0L
  private var nextGeneration = 0L
  val generations = mutableMapOf<String, Long>()
  fun advanceLocked(localId: String): Long {
    val generation = ++nextGeneration
    generations[localId] = generation
    return generation
  }
  const val TIMEOUT_MS = 600_000L
  const val ONGOING_ID = 725100
  const val ONGOING_CHANNEL = "analysis_background_progress"
  const val RESULT_CHANNEL = "place-analysis-results"
  fun clearLocked() {
    ownerGeneration++
    jobs.values.forEach { it.dispose() }
    jobs.clear()
    generations.clear()
  }
  fun currentLocked(job: AnalysisJob): Boolean =
    !job.canceled && job.owner == owner && job.ownerGeneration == ownerGeneration &&
      generations[job.localId] == job.generation && jobs[job.localId] === job
  fun stopOwner(context: Context, expected: String) = synchronized(lock) {
    if (owner == expected) {
      clearLocked(); owner = null; visible = null; foreground = false
      cancelResultNotifications(context)
    }
  }
  fun cancelResultNotifications(context: Context) {
    // Never cancel reminders or other modules' notifications.
    try {
      val manager = context.getSystemService(NotificationManager::class.java)
      manager.activeNotifications.forEach { notification ->
        if (notification.tag?.startsWith("analysis:") == true) manager.cancel(notification.tag, notification.id)
      }
    } catch (_: Exception) { /* Best effort if the OS notification service is unavailable. */ }
  }
  fun channels(context: Context) {
    if (Build.VERSION.SDK_INT >= 26) {
      val manager = context.getSystemService(NotificationManager::class.java)
      manager.createNotificationChannel(NotificationChannel(ONGOING_CHANNEL, "장소 찾기 진행", NotificationManager.IMPORTANCE_LOW).apply {
        description = "장소 찾기가 끝날 때까지만 실행돼요 (최대 10분)."
        setSound(null, null)
      })
      manager.createNotificationChannel(NotificationChannel(RESULT_CHANNEL, "장소 찾기 결과", NotificationManager.IMPORTANCE_DEFAULT))
    }
  }
  fun builder(context: Context, channel: String): Notification.Builder =
    if (Build.VERSION.SDK_INT >= 26) Notification.Builder(context, channel) else Notification.Builder(context)

  // Store only hashed owner+remote+attempt+status keys and timestamps. No payloads/credentials.
  fun deliver(context: Context, ownerKey: String, localId: String, remoteId: String,
              attempts: Int, status: String, title: String, body: String, silent: Boolean = false): Boolean = synchronized(lock) {
    if (ownerKey != owner || remoteId.isBlank() || attempts < 0) return@synchronized false
    if (status !in setOf("succeeded", "needs_caption", "failed", "canceled", "auto_saved")) return@synchronized false
    val raw = org.json.JSONArray(listOf(ownerKey, remoteId, attempts, status)).toString()
    val key = MessageDigest.getInstance("SHA-256").digest(raw.toByteArray(Charsets.UTF_8)).joinToString("") { "%02x".format(it) }
    val prefs = context.getSharedPreferences("analysis_result_claims", Context.MODE_PRIVATE)
    if (prefs.contains(key)) return@synchronized false
    val suppressed = silent || status == "canceled" || (foreground && visible == localId)
    val manager = context.getSystemService(NotificationManager::class.java)
    if (!suppressed && ((Build.VERSION.SDK_INT >= 33 && context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) || !manager.areNotificationsEnabled())) return@synchronized false
    val editor = prefs.edit()
    prefs.all.entries.sortedBy { (it.value as? Long) ?: 0L }.take((prefs.all.size - 255).coerceAtLeast(0)).forEach { editor.remove(it.key) }
    if (!editor.putLong(key, System.currentTimeMillis()).commit()) {
      try { prefs.edit().remove(key).commit() } catch (_: Exception) { }
      throw IllegalStateException("analysis_result_storage_failed")
    }
    try {
      if (!suppressed) {
        channels(context)
        val intent = context.packageManager.getLaunchIntentForPackage(context.packageName)
          ?: throw IllegalStateException("analysis_launcher_unavailable")
        intent.action = Intent.ACTION_VIEW
        intent.data = Uri.Builder().scheme("pinmap").authority("analysis").appendPath(remoteId).build()
        intent.putExtra(REVIEW_EXTRA, remoteId)
          .addCategory("pinmap.analysis.result." + remoteId)
          .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)
        val pending = PendingIntent.getActivity(context, 0, intent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        val notification = builder(context, RESULT_CHANNEL)
          .setSmallIcon(android.R.drawable.ic_dialog_map).setContentTitle(title.take(120)).setContentText(body.take(300))
          .setContentIntent(pending).setAutoCancel(true).setOnlyAlertOnce(true).build()
        manager.notify("analysis:" + key, 0, notification)
      }
      true
    } catch (_: Exception) {
      try { prefs.edit().remove(key).commit() } catch (_: Exception) { }
      throw IllegalStateException("analysis_result_schedule_failed")
    }
  }
}

class AnalysisBackgroundModule(private val context: ReactApplicationContext) : ReactContextBaseJavaModule(context), LifecycleEventListener {
  private val pendingReview = java.util.concurrent.atomic.AtomicReference<String?>(null)
  private var shareOrigin: Intent? = null
  private var shareOriginAt = 0L
  private val reviewListener = object : BaseActivityEventListener() {
    override fun onNewIntent(intent: Intent) {
      captureReview(intent)
      captureShareOrigin(intent)
    }
  }
  init {
    context.addLifecycleEventListener(this)
    context.addActivityEventListener(reviewListener)
  }
  override fun getName() = "AnalysisBackground"
  private fun captureShareOrigin(intent: Intent?) {
    shareOrigin = intent?.takeIf { it.action == Intent.ACTION_SEND && it.type?.startsWith("text/") == true }
    shareOriginAt = android.os.SystemClock.elapsedRealtime()
  }
  @ReactMethod fun returnAfterShare(text: String, promise: Promise) {
    UiThreadUtil.runOnUiThread {
      val activity = context.currentActivity
      val intent = shareOrigin
      if (activity == null || !activity.hasWindowFocus() || intent == null ||
        android.os.SystemClock.elapsedRealtime() - shareOriginAt > 12_000 ||
        intent.getCharSequenceExtra(Intent.EXTRA_TEXT)?.toString() != text) {
        promise.resolve(false)
      } else {
        // 해당 공유를 받았을 때만 이전 앱으로 돌아간다. 사용자 재진입은 그대로 둔다.
        shareOrigin = null
        promise.resolve(activity.moveTaskToBack(true))
      }
    }
  }
  private fun captureReview(intent: Intent?) {
    val id = intent?.getStringExtra(REVIEW_EXTRA) ?: return
    intent.removeExtra(REVIEW_EXTRA)
    pendingReview.set(id)
    if (context.hasActiveReactInstance()) {
      context.getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java).emit(REVIEW_EVENT, null)
    }
  }
  @ReactMethod fun takeReviewId(promise: Promise) {
    UiThreadUtil.runOnUiThread {
      captureReview(context.currentActivity?.intent)
      promise.resolve(pendingReview.getAndSet(null))
    }
  }
  @ReactMethod fun setContext(ownerKey: String?, visibleLocalId: String?, foreground: Boolean) {
    synchronized(AnalysisState.lock) {
      if (AnalysisState.owner != ownerKey) {
        AnalysisState.clearLocked()
        AnalysisState.cancelResultNotifications(context)
      }
      AnalysisState.owner = ownerKey?.takeIf { it.isNotBlank() }
      AnalysisState.visible = visibleLocalId
      AnalysisState.foreground = foreground && context.lifecycleState == com.facebook.react.common.LifecycleState.RESUMED
    }
  }
  @ReactMethod fun trackJob(input: ReadableMap, promise: Promise) {
    try {
      val owner = input.getString("ownerKey") ?: return promise.resolve(false)
      val local = input.getString("localId") ?: return promise.resolve(false)
      val base = input.getString("apiBaseUrl")?.trimEnd('/') ?: return promise.resolve(false)
      val token = input.getString("accessToken") ?: return promise.resolve(false)
      val minAttempts = if (input.hasKey("minAttempts") && !input.isNull("minAttempts")) input.getInt("minAttempts").coerceAtLeast(1) else 1
      val uri = URI(base)
      val localHost = uri.host in setOf("localhost", "127.0.0.1", "10.0.2.2")
      if ((uri.scheme != "https" && !(uri.scheme == "http" && localHost)) || uri.host.isNullOrBlank() || uri.userInfo != null || uri.query != null || uri.fragment != null || token.isBlank() || token.contains('\r') || token.contains('\n') || local.isBlank()) return promise.resolve(false)
      synchronized(AnalysisState.lock) {
        if (AnalysisState.stopping || owner != AnalysisState.owner || !AnalysisState.foreground || context.lifecycleState != com.facebook.react.common.LifecycleState.RESUMED || context.currentActivity == null) return promise.resolve(false)
        val old = AnalysisState.jobs[local]
        if (old != null) {
          if (old.baseUrl != base) return promise.resolve(false)
          old.token = token
          old.minAttempts = maxOf(old.minAttempts, minAttempts)
          input.optionalString("remoteId")?.let { old.remoteId = it }
          return promise.resolve(true)
        }
        if (AnalysisState.jobs.size >= 16) return promise.resolve(false)
        AnalysisState.jobs[local] = AnalysisJob(owner, local, input.optionalString("remoteId"), base, token, input.optionalString("url"), input.optionalString("text"), AnalysisState.ownerGeneration, AnalysisState.advanceLocked(local), minAttempts)
        if (AnalysisState.servicePending) return promise.resolve(true)
        try {
          // Intent contains no work data or secrets, only a private explicit service target.
          val intent = Intent(context, AnalysisBackgroundService::class.java)
          AnalysisState.servicePending = true
          if (Build.VERSION.SDK_INT >= 26) context.startForegroundService(intent) else context.startService(intent)
          promise.resolve(true)
        } catch (_: Exception) {
          AnalysisState.jobs.remove(local)?.dispose()
          AnalysisState.servicePending = false
          promise.resolve(false)
        }
      }
    } catch (_: Exception) { promise.resolve(false) }
  }
  @ReactMethod fun cancelJob(localId: String) {
    synchronized(AnalysisState.lock) {
      // Tombstone first: late starts/HTTP responses cannot revive the canceled generation.
      AnalysisState.advanceLocked(localId)
      AnalysisState.jobs.remove(localId)?.dispose()
      // 서비스가 포그라운드로 올라간 뒤 작업이 없으면 스스로 종료한다.
    }
  }
  @ReactMethod fun deliverResult(input: ReadableMap, promise: Promise) {
    try {
      promise.resolve(AnalysisState.deliver(context,
        input.getString("ownerKey") ?: "", input.getString("localId") ?: "",
        input.getString("remoteId") ?: "", input.getInt("attempts"), input.getString("status") ?: "",
        input.getString("title") ?: "장소 찾기 결과", input.getString("body") ?: "앱에서 결과를 확인해 주세요."))
    } catch (_: Exception) {
      // Never attach the original exception, URL, token or payload to the JS rejection.
      promise.reject("E_ANALYSIS_RESULT", "장소 찾기 결과 알림을 처리하지 못했습니다.")
    }
  }
  override fun onHostResume() {
    synchronized(AnalysisState.lock) { AnalysisState.foreground = true }
    captureReview(context.currentActivity?.intent)
    if (shareOriginAt == 0L) captureShareOrigin(context.currentActivity?.intent)
  }
  override fun onHostPause() { shareOrigin = null; synchronized(AnalysisState.lock) { AnalysisState.foreground = false } }
  override fun onHostDestroy() { shareOrigin = null; synchronized(AnalysisState.lock) { AnalysisState.foreground = false } }
  override fun invalidate() {
    context.removeActivityEventListener(reviewListener)
    context.removeLifecycleEventListener(this)
    super.invalidate()
  }
}

private fun ReadableMap.optionalString(key: String): String? =
  if (hasKey(key) && !isNull(key)) getString(key)?.takeIf { it.isNotBlank() } else null


