package app.kurogane.player

import android.annotation.SuppressLint
import android.app.Dialog
import android.content.ActivityNotFoundException
import android.content.Intent
import android.content.pm.ActivityInfo
import android.graphics.Color
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.view.View
import android.view.ViewGroup
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import org.json.JSONException
import org.json.JSONObject

/**
 * An episode Dailymotion only shows on its own page, in a browser over the app
 * (episode_page.rs does this on computers). The page has no bridge to the app.
 * Twice a second the app's own page is told where the episode is and says what
 * it wants (lib/episode-page.ts); null closes the browser. Pages inside embedded
 * players can call the bridge too, but only the app's page is ever asked.
 */
class EpisodePage(private val activity: MainActivity) {
  private val handler = Handler(Looper.getMainLooper())
  private var dialog: Dialog? = null
  private var web: WebView? = null
  private var script = ""
  private var address = ""
  private var state = "null"
  private var full = false
  private var orientation: Int? = null

  fun open() {
    if (dialog != null) return
    activity.askPage("window.__kuroganeEpisodePage ? window.__kuroganeEpisodePage.script : null") { answer ->
      val text = try {
        JSONObject("{\"script\":$answer}").optString("script")
      } catch (_: JSONException) {
        ""
      }
      if (answer == "null" || text.isEmpty() || dialog != null || activity.isFinishing) return@askPage
      script = text
      show()
      turn()
    }
  }

  @SuppressLint("SetJavaScriptEnabled")
  private fun show() {
    val browser = WebView(activity)
    val frame = FrameLayout(activity).apply {
      setBackgroundColor(Color.BLACK)
      addView(browser, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
    }
    browser.setBackgroundColor(Color.BLACK)
    browser.settings.javaScriptEnabled = true
    browser.settings.domStorageEnabled = true
    browser.settings.mediaPlaybackRequiresUserGesture = false
    browser.webViewClient = object : WebViewClient() {
      // The window stays on Dailymotion; an ad's link opens in the person's browser.
      override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
        if (!request.isForMainFrame || ours(request.url)) return false
        if (request.url.scheme == "https" && request.hasGesture()) {
          try {
            activity.startActivity(Intent(Intent.ACTION_VIEW, request.url))
          } catch (_: ActivityNotFoundException) {
            // No browser on this device.
          }
        }
        return true
      }
    }
    browser.webChromeClient = object : WebChromeClient() {
      private var video: View? = null
      private var done: CustomViewCallback? = null

      // Dailymotion's own full screen button.
      override fun onShowCustomView(view: View, callback: CustomViewCallback) {
        video = view
        done = callback
        frame.addView(view)
        browser.visibility = View.INVISIBLE
      }

      override fun onHideCustomView() {
        video?.let { frame.removeView(it) }
        video = null
        browser.visibility = View.VISIBLE
        done?.onCustomViewHidden()
        done = null
      }
    }
    web = browser
    dialog = Dialog(activity, android.R.style.Theme_Black_NoTitleBar).apply {
      setContentView(frame)
      setOnDismissListener { closed() }
      show()
    }
    applyFullScreen()
  }

  private fun ours(uri: Uri) =
    uri.scheme == "https" && uri.host.orEmpty().let { it == "dailymotion.com" || it.endsWith(".dailymotion.com") }

  /** Tells the app's page where the episode is, and does what it answers. */
  private fun turn() {
    if (dialog == null) return
    activity.askPage("window.__kuroganeEpisodePage ? window.__kuroganeEpisodePage.turn($state) : null") { answer ->
      val browser = web ?: return@askPage
      val asked = try {
        if (answer == "null") null else JSONObject(answer)
      } catch (_: JSONException) {
        null
      }
      val wanted = asked?.optString("url").orEmpty()
      if (asked == null || !PAGE.matches(wanted)) {
        dialog?.dismiss()
        return@askPage
      }
      if (wanted != address) {
        address = wanted
        state = "null"
        browser.loadUrl(wanted)
      }
      val wish = (asked.optJSONObject("wish") ?: JSONObject()).put("fullscreen", full)
      browser.evaluateJavascript("window.__kuroganePage ? window.__kuroganePage.poll($wish) : null") { said ->
        // A new page. The script leaves other sites' pages, and one that has it, alone.
        if (said == null || said == "null") web?.evaluateJavascript(script, null)
        state = try {
          if (said == null || said == "null") "null" else JSONObject(said).also { now ->
            if (now.optBoolean("fullscreen") != full) {
              full = !full
              applyFullScreen()
            }
          }.toString()
        } catch (_: JSONException) {
          "null"
        }
      }
      handler.postDelayed({ turn() }, TURN_MS)
    }
  }

  private fun applyFullScreen() {
    val window = dialog?.window ?: return
    WindowCompat.setDecorFitsSystemWindows(window, !full)
    val bars = WindowInsetsControllerCompat(window, window.decorView)
    bars.systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
    if (full) {
      bars.hide(WindowInsetsCompat.Type.systemBars())
      if (orientation == null) orientation = activity.requestedOrientation
      activity.requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
    } else {
      bars.show(WindowInsetsCompat.Type.systemBars())
      orientation?.let { activity.requestedOrientation = it }
      orientation = null
    }
    window.decorView.keepScreenOn = true
  }

  /** Back, or the app's page has no episode any more. */
  private fun closed() {
    full = false
    orientation?.let { activity.requestedOrientation = it }
    orientation = null
    handler.removeCallbacksAndMessages(null)
    web?.let {
      it.stopLoading()
      (it.parent as? ViewGroup)?.removeView(it)
      it.destroy()
    }
    web = null
    dialog = null
    address = ""
    state = "null"
    activity.askPage("window.__kuroganeEpisodePage && window.__kuroganeEpisodePage.turn({closed: true})") {}
  }

  /** The app left the screen: the episode waits, as its player would. */
  fun pause() {
    web?.onPause()
  }

  fun resume() {
    web?.onResume()
  }

  fun destroy() {
    dialog?.dismiss()
  }

  companion object {
    private const val TURN_MS = 400L
    private val PAGE = Regex("https://www\\.dailymotion\\.com/video/x[a-z0-9]{4,11}(\\?start=[0-9]{1,5})?")
  }
}
