package app.kurogane.player

import android.annotation.SuppressLint
import android.app.Activity
import android.app.Dialog
import android.app.DownloadManager
import android.content.Context
import android.graphics.Color
import android.net.Uri
import android.os.Environment
import android.view.Gravity
import android.view.ViewGroup
import android.webkit.CookieManager
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.LinearLayout
import android.widget.TextView
import org.json.JSONObject
import java.io.File
import java.util.concurrent.ConcurrentHashMap

/**
 * Downloads an episode from Anime3rb's own download link. The site puts a
 * browser check in front of it, so the link opens in a browser over the app,
 * where the person passes the check. The file the browser is then given goes
 * to Android's download manager, which carries on with the app in the
 * background. src-tauri/src/episodes.rs plays the files from the same folder.
 */
class EpisodeDownloads(private val activity: Activity) {
  private class Job {
    @Volatile var downloadId: Long? = null
    @Volatile var error: String? = null
    @Volatile var cancelled = false
    @Volatile var dialog: Dialog? = null
  }

  private val jobs = ConcurrentHashMap<String, Job>()
  private val manager
    get() = activity.getSystemService(Context.DOWNLOAD_SERVICE) as DownloadManager

  init {
    // The download manager outlives the app. A download cut off when the app
    // closed is on no list any more, but would keep using data and space.
    try {
      val unfinished = DownloadManager.Query().setFilterByStatus(
        DownloadManager.STATUS_PENDING or DownloadManager.STATUS_RUNNING or DownloadManager.STATUS_PAUSED
      )
      manager.query(unfinished)?.use { row ->
        while (row.moveToNext()) manager.remove(row.getLong(row.getColumnIndexOrThrow(DownloadManager.COLUMN_ID)))
      }
    } catch (_: Exception) {
      // Downloads may be turned off on this device.
    }
  }

  /** Pages inside embedded players can see the bridge too, so only the site's own links are taken. */
  fun start(link: String, id: String, title: String): Boolean {
    val uri = Uri.parse(link)
    val ownLink = uri.scheme == "https" &&
      (uri.host == "anime3rb.com" || uri.host == "www.anime3rb.com") &&
      uri.userInfo == null && uri.port == -1 &&
      uri.path.orEmpty().startsWith("/download/")
    if (!ownLink || !FILE_ID.matches(id)) return false
    val job = Job()
    jobs[id] = job
    activity.runOnUiThread {
      try {
        openBrowser(link, id, title.take(120), job)
      } catch (error: Exception) {
        job.error = "The download window could not open."
        job.dialog?.dismiss()
      }
    }
    return true
  }

  @SuppressLint("SetJavaScriptEnabled")
  private fun openBrowser(link: String, id: String, title: String, job: Job) {
    if (job.cancelled) return
    val dialog = Dialog(activity, android.R.style.Theme_Black_NoTitleBar)
    val web = WebView(activity)
    web.settings.javaScriptEnabled = true
    web.settings.domStorageEnabled = true
    web.webViewClient = object : WebViewClient() {
      // Only web pages: no intent://, market:// or file:// links.
      override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest) =
        request.url.scheme != "https"
    }
    web.setDownloadListener { url, userAgent, _, _, _ ->
      if (job.downloadId == null && !job.cancelled && Uri.parse(url).scheme == "https") {
        try {
          job.downloadId = enqueue(url, userAgent, id, title)
        } catch (error: Exception) {
          job.error = "This device can't keep the download."
        }
        dialog.dismiss()
      }
    }

    val bar = LinearLayout(activity).apply {
      gravity = Gravity.CENTER_VERTICAL
      setPadding(32, 16, 16, 16)
      addView(
        TextView(activity).apply {
          text = title
          setTextColor(Color.WHITE)
          maxLines = 1
        },
        LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
      )
      addView(Button(activity).apply {
        text = "Cancel"
        setOnClickListener { dialog.dismiss() }
      })
    }
    dialog.setContentView(LinearLayout(activity).apply {
      orientation = LinearLayout.VERTICAL
      fitsSystemWindows = true
      setBackgroundColor(Color.rgb(15, 15, 15))
      addView(bar)
      addView(web, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f))
    })
    dialog.setOnDismissListener {
      if (job.downloadId == null && job.error == null) job.error = "The download window was closed."
      job.dialog = null
      web.stopLoading()
      (web.parent as? ViewGroup)?.removeView(web)
      web.destroy()
    }
    job.dialog = dialog
    dialog.show()
    web.loadUrl(link)
  }

  private fun enqueue(url: String, userAgent: String, id: String, title: String): Long {
    val name = "episodes/$id.mp4"
    val folder = activity.getExternalFilesDir(Environment.DIRECTORY_MOVIES)
      ?: throw IllegalStateException("No storage")
    File(folder, name).delete()
    val request = DownloadManager.Request(Uri.parse(url))
      .setTitle(title)
      .setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE)
      .setDestinationInExternalFilesDir(activity, Environment.DIRECTORY_MOVIES, name)
      .addRequestHeader("User-Agent", userAgent)
      .addRequestHeader("Referer", "https://anime3rb.com/")
    CookieManager.getInstance().getCookie(url)?.let { request.addRequestHeader("Cookie", it) }
    return manager.enqueue(request)
  }

  /** `{"state": "checking" | "downloading" | "done" | "failed", "received", "total", "error"}` */
  fun status(id: String): String {
    val answer = JSONObject()
    val job = jobs[id] ?: return answer.put("state", "failed").put("error", "The download was interrupted.").toString()
    job.error?.let { return answer.put("state", "failed").put("error", it).toString() }
    val downloadId = job.downloadId ?: return answer.put("state", "checking").toString()

    manager.query(DownloadManager.Query().setFilterById(downloadId))?.use { row ->
      if (row.moveToFirst()) {
        fun number(column: String) = row.getLong(row.getColumnIndexOrThrow(column))
        answer.put("received", number(DownloadManager.COLUMN_BYTES_DOWNLOADED_SO_FAR))
        answer.put("total", number(DownloadManager.COLUMN_TOTAL_SIZE_BYTES))
        when (number(DownloadManager.COLUMN_STATUS).toInt()) {
          DownloadManager.STATUS_SUCCESSFUL -> answer.put("state", "done")
          DownloadManager.STATUS_FAILED -> answer.put("state", "failed")
            .put("error", failure(number(DownloadManager.COLUMN_REASON).toInt()))
          else -> answer.put("state", "downloading")
        }
        return answer.toString()
      }
    }
    return answer.put("state", "failed").put("error", "The download was cancelled.").toString()
  }

  private fun failure(reason: Int) = when (reason) {
    DownloadManager.ERROR_INSUFFICIENT_SPACE -> "There isn't enough space on this device."
    DownloadManager.ERROR_DEVICE_NOT_FOUND, DownloadManager.ERROR_FILE_ERROR -> "This device can't keep the download."
    in 400..599 -> "Anime3rb refused the download (HTTP $reason)."
    else -> "The download stopped before the end."
  }

  fun cancel(id: String) {
    val job = jobs.remove(id) ?: return
    job.cancelled = true
    job.downloadId?.let { manager.remove(it) }
    activity.runOnUiThread { job.dialog?.dismiss() }
  }

  companion object {
    private val FILE_ID = Regex("[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}")
  }
}
