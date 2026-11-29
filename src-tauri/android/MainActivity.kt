package app.anime3rb.player

import android.content.pm.ActivityInfo
import android.graphics.Color
import android.os.Build
import android.os.Bundle
import android.webkit.JavascriptInterface
import android.webkit.WebView
import android.view.View
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat

class MainActivity : TauriActivity() {
  private var playerFullscreen = false
  private var playerControlsHidden = false
  private var playerPlaybackActive = false
  private var activityResumed = false
  private var orientationBeforePlayerFullscreen: Int? = null

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)

    // Player state is owned by the WebView. Never restore fullscreen flags from
    // a previous Activity instance because the player may no longer exist.
    // Match the app's dark surface behind the status bar and keep its icons visible.
    val statusBarBackground = Color.rgb(15, 15, 15)
    window.statusBarColor = statusBarBackground
    WindowInsetsControllerCompat(window, window.decorView).isAppearanceLightStatusBars = false

    val content = findViewById<View>(android.R.id.content)
    content.setBackgroundColor(statusBarBackground)

    // Android 15+ enforces edge-to-edge for apps targeting API 35 or newer.
    // Keep the WebView below the status bar and display cutout instead of drawing
    // the app header underneath them. Older Android versions use the normal
    // decor fitting behavior because Tauri's enableEdgeToEdge() is not enabled.
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.VANILLA_ICE_CREAM) {
      val initialLeft = content.paddingLeft
      val initialTop = content.paddingTop
      val initialRight = content.paddingRight
      val initialBottom = content.paddingBottom

      ViewCompat.setOnApplyWindowInsetsListener(content) { view, insets ->
        val safeInsets = insets.getInsets(
          WindowInsetsCompat.Type.statusBars() or WindowInsetsCompat.Type.displayCutout()
        )

        view.setPadding(
          initialLeft + safeInsets.left,
          initialTop + safeInsets.top,
          initialRight + safeInsets.right,
          initialBottom
        )

        insets
      }

      ViewCompat.requestApplyInsets(content)
    }
  }

  override fun onWebViewCreate(webView: WebView) {
    super.onWebViewCreate(webView)
    // The app WebView loads the bundled local UI; video media is embedded as <video> sources.
    webView.addJavascriptInterface(PlayerUiBridge(this), "Anime3rbAndroid")
  }

  override fun onResume() {
    super.onResume()
    activityResumed = true
    applyPlayerSystemUi()
    applyPlaybackScreenFlag()
  }

  override fun onPause() {
    activityResumed = false
    applyPlaybackScreenFlag()
    super.onPause()
  }

  internal fun setPlayerUiState(fullscreen: Boolean, controlsHidden: Boolean) {
    runOnUiThread {
      when {
        fullscreen && !playerFullscreen -> {
          orientationBeforePlayerFullscreen = requestedOrientation
          requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
        }
        !fullscreen && playerFullscreen -> {
          requestedOrientation = orientationBeforePlayerFullscreen
            ?: ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
          orientationBeforePlayerFullscreen = null
        }
      }

      playerFullscreen = fullscreen
      playerControlsHidden = fullscreen && controlsHidden
      applyPlayerSystemUi()
    }
  }

  internal fun setPlayerPlaybackActive(active: Boolean) {
    runOnUiThread {
      playerPlaybackActive = active
      applyPlaybackScreenFlag()
    }
  }

  private fun applyPlayerSystemUi() {
    val controller = WindowInsetsControllerCompat(window, window.decorView)
    controller.systemBarsBehavior =
      WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE

    val systemBars = WindowInsetsCompat.Type.systemBars()
    if (playerFullscreen && playerControlsHidden) {
      controller.hide(systemBars)
    } else {
      controller.show(systemBars)
    }
  }

  private fun applyPlaybackScreenFlag() {
    // A playing WebView must not keep the display awake after its Activity
    // leaves the foreground. Reapply the playback state when onResume runs.
    window.decorView.keepScreenOn = activityResumed && playerPlaybackActive
  }
}

class PlayerUiBridge(private val activity: MainActivity) {
  @JavascriptInterface
  fun setPlayerUiState(fullscreen: Boolean, controlsHidden: Boolean) {
    activity.setPlayerUiState(fullscreen, controlsHidden)
  }

  @JavascriptInterface
  fun setPlayerPlaybackActive(active: Boolean) {
    activity.setPlayerPlaybackActive(active)
  }

  @JavascriptInterface
  fun getSupportedAbis(): String {
    // Android reports this list in device preference order.
    return Build.SUPPORTED_ABIS.joinToString(",")
  }
}
