package __APP_PACKAGE__.analysisbackground

import android.app.Service
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.SystemClock
import org.json.JSONObject
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

class AnalysisBackgroundService : Service() {
  private val executor = Executors.newSingleThreadScheduledExecutor()
  private val handler = Handler(Looper.getMainLooper())
  private val timeout = Runnable { finishAll() }
  @Volatile private var closing = false

  override fun onCreate() {
    super.onCreate()
    try {
      AnalysisState.channels(this)
      val notification = AnalysisState.builder(this, AnalysisState.ONGOING_CHANNEL)
        .setSmallIcon(android.R.drawable.ic_dialog_map).setContentTitle("장소를 찾고 있어요")
        .setContentText("분석이 끝나면 결과를 알려드려요.")
        .setOngoing(true).setOnlyAlertOnce(true).setCategory(android.app.Notification.CATEGORY_PROGRESS).build()
      if (Build.VERSION.SDK_INT >= 29) startForeground(AnalysisState.ONGOING_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC)
      else startForeground(AnalysisState.ONGOING_ID, notification)
      handler.postDelayed(timeout, AnalysisState.TIMEOUT_MS)
      executor.scheduleWithFixedDelay({ tick() }, 0, 1, TimeUnit.SECONDS)
    } catch (_: Exception) { finishAll() }
  }
  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    synchronized(AnalysisState.lock) {
      // Intents never enqueue jobs. A canceled start arriving late remains a no-op.
      val invalid = AnalysisState.jobs.values.filter { !AnalysisState.currentLocked(it) }
      invalid.forEach { AnalysisState.jobs.remove(it.localId)?.dispose() }
      if (AnalysisState.jobs.isEmpty()) {
        closing = true
        AnalysisState.stopping = true
        stopForeground(STOP_FOREGROUND_REMOVE)
        stopSelf(startId)
      }
    }
    return START_NOT_STICKY
  }
  override fun onBind(intent: Intent?): IBinder? = null
  // Android 15 dataSync OS budget may expire earlier than our own bound.
  override fun onTimeout(startId: Int, fgsType: Int) { finishAll() }
  // No onTaskRemoved cancellation: removing Recents is not signout or force-stop.
  override fun onDestroy() {
    closing = true
    handler.removeCallbacks(timeout)
    executor.shutdownNow()
    synchronized(AnalysisState.lock) { AnalysisState.clearLocked(); AnalysisState.servicePending = false; AnalysisState.stopping = false }
    stopForeground(STOP_FOREGROUND_REMOVE)
    super.onDestroy()
  }
  private fun finishAll() {
    closing = true
    synchronized(AnalysisState.lock) { AnalysisState.stopping = true; AnalysisState.clearLocked() }
    stopForeground(STOP_FOREGROUND_REMOVE)
    stopSelf()
  }
  private fun active(job: AnalysisJob): Boolean = synchronized(AnalysisState.lock) {
    !closing && AnalysisState.currentLocked(job)
  }
  private fun remove(job: AnalysisJob) = synchronized(AnalysisState.lock) {
    if (AnalysisState.jobs[job.localId] === job) AnalysisState.jobs.remove(job.localId)?.dispose()
  }
  private fun tick() {
    try {
      val jobs = synchronized(AnalysisState.lock) { AnalysisState.jobs.values.toList() }
      for (job in jobs) {
        if (!active(job)) continue
        val now = SystemClock.elapsedRealtime()
        if (now - job.started >= AnalysisState.TIMEOUT_MS) { remove(job); continue }
        if (now < job.nextPoll) continue
        try {
          poll(job)
          job.errors = 0
          job.nextPoll = SystemClock.elapsedRealtime() + 3_000
        } catch (error: HttpFailure) {
          if (error.code == 401 || error.code == 403) { AnalysisState.stopOwner(this, job.owner); break }
          if (error.code in 400..499 && error.code != 408 && error.code != 429) remove(job) else retry(job)
        } catch (_: Exception) { retry(job) }
      }
      synchronized(AnalysisState.lock) {
        if (AnalysisState.jobs.isEmpty()) { closing = true; AnalysisState.stopping = true; stopForeground(STOP_FOREGROUND_REMOVE); stopSelf() }
      }
    } catch (_: Exception) { finishAll() }
  }
  private fun retry(job: AnalysisJob) {
    job.errors++
    if (job.errors >= 8) remove(job)
    else job.nextPoll = SystemClock.elapsedRealtime() + minOf(30_000L, 2_000L * (1L shl job.errors))
  }
  private fun poll(job: AnalysisJob) {
    var remote = synchronized(AnalysisState.lock) { job.remoteId }
    var result: JSONObject? = null
    if (remote == null) {
      // Lookup happens before EVERY fallback POST, including ambiguous request failures.
      val items = request(job, "", null).getJSONArray("items")
      for (i in 0 until items.length()) {
        val item = items.getJSONObject(i)
        if (item.optString("idempotency_key") == job.localId) { result = item; remote = item.getString("id"); break }
      }
      if (remote == null) {
        if (SystemClock.elapsedRealtime() - job.started < 3_000 || !active(job)) return
        val payload = JSONObject().put("idempotency_key", job.localId)
          .put("url", job.url ?: JSONObject.NULL).put("text", job.text ?: JSONObject.NULL)
        result = request(job, "", payload).getJSONObject("job")
        remote = result.getString("id")
      }
      synchronized(AnalysisState.lock) { if (active(job)) job.remoteId = remote }
    }
    val id = remote ?: return
    if (result == null) result = request(job, "/" + android.net.Uri.encode(id), null).getJSONObject("job")
    if (!active(job)) return
    val server = result.getString("status")
    if (server !in setOf("succeeded", "failed", "canceled")) return
    val extracted = result.optJSONObject("result")
    val saved = !result.isNull("saved_place_id") && result.optString("saved_place_id").isNotBlank()
    val auto = extracted?.optString("auto_save").orEmpty()
    val status = when {
      saved && auto.isNotBlank() -> "auto_saved"
      server == "succeeded" && extracted?.optBoolean("seek_text") == true -> "needs_caption"
      else -> server
    }
    val attempts = result.optInt("attempts", 0)
    // 2026-12-30 서우 님 지시("확인해주세요 안나오게해"): 확인 필요(succeeded, 저장 안 됨) 결과는
    // 알림을 띄우지 않는다. 분석 결과는 결과함(인박스)에 그대로 남는다.
    val quiet = status == "succeeded"
    val title = when (status) {
      "needs_caption", "failed" -> "장소를 저장하지 못했어요"
      "auto_saved" -> if (auto == "existing") "이미 담은 장소예요" else "장소를 담았어요"
      else -> ""
    }
    val body = when (status) {
      "needs_caption" -> reviewMessage(extracted)
      "failed" -> "링크를 분석하는 중 문제가 생겼어요. 다시 시도하거나 가게를 검색해 주세요."
      "auto_saved" -> extracted?.optJSONObject("saved")?.optString("name") ?: "내 지도에서 확인해 보세요."
      else -> ""
    }
    synchronized(AnalysisState.lock) {
      if (!active(job)) return
      // JS owns retry submission. Wait for its new attempt rather than consuming the old result.
      if (!saved && server != "canceled" && attempts < job.minAttempts) return
      AnalysisState.deliver(this, job.owner, job.localId, id, attempts, status, title, body,
        (saved && status != "auto_saved") || server == "canceled" || quiet)
      remove(job)
    }
  }
  private fun reviewMessage(result: JSONObject?): String {
    val signals = result?.optJSONObject("signals")
    val source = signals?.optString("fetched_source").orEmpty()
    return when {
      signals?.optString("location_review_reason") == "address_conflict" -> "게시물 주소와 지도 주소가 달라요. 실제 주소를 확인해 주세요."
      signals?.optString("location_review_reason") == "map_conflict" -> "공유 링크와 지도 검색이 서로 다른 장소를 가리켜요."
      signals?.optString("location_review_reason") == "multiple_matches" -> "지도에서 이름이 비슷한 가게를 여러 곳 찾았어요. 동네나 주소로 검색해 주세요."
      signals?.optBoolean("multiple_addresses") == true || (result?.optJSONArray("candidates")?.length() ?: 0) > 0 -> "게시물에서 장소 후보가 여러 곳 발견됐어요. 원하는 곳의 주소를 확인해 주세요."
      source.endsWith("_blocked") || source.endsWith("_partial") ||
        (signals?.optBoolean("has_url") == true && signals.optInt("text_length") == 0) -> "게시물 설명을 충분히 읽지 못했어요. 설명을 추가하거나 가게를 검색해 주세요."
      result?.optJSONObject("draft")?.optString("coord_accuracy") == "approx" -> "동네까지만 찾았어요. 검색에서 가게의 정확한 주소를 골라 주세요."
      else -> "정확한 가게 위치를 찾지 못했어요. 가게명이나 주소로 검색해 주세요."
    }
  }
  private fun request(job: AnalysisJob, suffix: String, body: JSONObject?): JSONObject {
    if (!active(job)) throw IOException("Canceled")
    val connection = URL(job.baseUrl + "/api/place-analysis-jobs" + suffix).openConnection() as HttpURLConnection
    synchronized(AnalysisState.lock) {
      if (!active(job)) { connection.disconnect(); throw IOException("Canceled") }
      job.connection = connection
      connection.connectTimeout = 8_000
      connection.readTimeout = 8_000
      connection.instanceFollowRedirects = false
      connection.useCaches = false
      connection.setRequestProperty("Authorization", "Bearer " + job.token)
      connection.setRequestProperty("Accept", "application/json")
    }
    try {
      if (body != null) {
        connection.requestMethod = "POST"
        connection.doOutput = true
        connection.setRequestProperty("Content-Type", "application/json; charset=utf-8")
        connection.outputStream.use { it.write(body.toString().toByteArray(Charsets.UTF_8)) }
      }
      val code = connection.responseCode
      if (!active(job)) throw IOException("Canceled")
      if (code !in 200..299) throw HttpFailure(code)
      // Bound memory and elapsed time even for trickling/malformed responses.
      val deadline = minOf(job.started + AnalysisState.TIMEOUT_MS, SystemClock.elapsedRealtime() + 20_000)
      val out = java.io.ByteArrayOutputStream()
      connection.inputStream.use { stream ->
        val buffer = ByteArray(8192)
        while (true) {
          if (!active(job) || SystemClock.elapsedRealtime() >= deadline) throw IOException("Timeout")
          val count = stream.read(buffer)
          if (count < 0) break
          if (out.size() + count > 2_000_000) throw IOException("Response too large")
          out.write(buffer, 0, count)
        }
      }
      if (!active(job)) throw IOException("Canceled")
      return JSONObject(out.toString("UTF-8"))
    } finally { connection.disconnect(); if (job.connection === connection) job.connection = null }
  }
  private class HttpFailure(val code: Int) : IOException()
}

