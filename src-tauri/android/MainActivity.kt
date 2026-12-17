package app.kurogane.player

import android.Manifest
import android.content.ActivityNotFoundException
import android.content.ClipboardManager
import android.content.Intent
import android.content.pm.ActivityInfo
import android.content.pm.PackageManager
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.webkit.JavascriptInterface
import android.webkit.WebView
import android.view.View
import android.view.WindowManager
import android.view.inputmethod.InputMethodManager
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.content.ContextCompat
import androidx.core.graphics.Insets
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import org.json.JSONException
import org.json.JSONObject

class MainActivity : TauriActivity() {
  private var playerFullscreen = false
  private var playerPlaybackActive = false
  private var orientationBeforePlayerFullscreen: Int? = null
  private var page: WebView? = null
  /** A song that may go on with the app off the screen is loaded, and playing. */
  @Volatile private var musicLoaded = false
  private var musicPlaying = false
  private val google = GoogleAccess(this)
  private val episodePage = EpisodePage(this)
  private val voice by lazy { VoiceTyping(this) }
  /** The language to listen in once the microphone is allowed. */
  private var voiceLanguage = ""
  private val askForMicrophone = registerForActivityResult(ActivityResultContracts.RequestPermission()) { allowed ->
    if (allowed) voice.start(voiceLanguage) else answerVoice(JSONObject().put("problem", "denied"))
  }

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    MusicService.host = this

    // Android can retain a runtime orientation request across Activity process
    // recreation. Restore only the pre-player policy, never the old fullscreen state.
    savedInstanceState?.takeIf { it.containsKey(STATE_ORIENTATION_BEFORE_PLAYER_FULLSCREEN) }?.let {
      requestedOrientation = it.getInt(STATE_ORIENTATION_BEFORE_PLAYER_FULLSCREEN)
    }

    // Player fullscreen state is owned by the WebView and starts inactive.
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
        // The native content view owns status-bar and display-cutout padding.
        // Zero those dimensions before forwarding insets to WebView to avoid
        // applying the same safe area a second time in CSS.
        val nativeHandledInsets =
          WindowInsetsCompat.Type.statusBars() or WindowInsetsCompat.Type.displayCutout()
        val safeInsets = insets.getInsets(nativeHandledInsets)

        view.setPadding(
          initialLeft + safeInsets.left,
          initialTop + safeInsets.top,
          initialRight + safeInsets.right,
          initialBottom
        )

        // Leave navigation-bar insets untouched so the player CSS can keep its
        // controls clear of the gesture/navigation area in fullscreen.
        WindowInsetsCompat.Builder(insets)
          .setInsets(nativeHandledInsets, Insets.NONE)
          .build()
      }

      ViewCompat.requestApplyInsets(content)
    }
  }

  override fun onWebViewCreate(webView: WebView) {
    super.onWebViewCreate(webView)
    page = webView
    // The app WebView loads the bundled local UI; video media is embedded as <video> sources.
    webView.addJavascriptInterface(PlayerUiBridge(this), "Anime3rbAndroid")
  }

  override fun onSaveInstanceState(outState: Bundle) {
    orientationBeforePlayerFullscreen?.let {
      outState.putInt(STATE_ORIENTATION_BEFORE_PLAYER_FULLSCREEN, it)
    }
    super.onSaveInstanceState(outState)
  }

  override fun onPause() {
    super.onPause()
    episodePage.pause()
    // The base class has just paused the page; music needs it to go on.
    if (musicPlaying) page?.onResume()
  }

  override fun onStart() {
    super.onStart()
    MusicService.setAway(false)
  }

  override fun onStop() {
    super.onStop()
    // The microphone is never on with the app off the screen.
    voice.stop()
    MusicService.setAway(true)
  }

  internal fun canShowIsland(): Boolean = Settings.canDrawOverlays(this)

  /** Opens Android's own switch for it, if the app's page asked (see readMusic). */
  internal fun askForIsland() {
    runOnUiThread {
      page?.evaluateJavascript("Boolean(window.__anime3rbMusic && window.__anime3rbMusic.wantsIsland())") { answer ->
        if (answer != "true" || canShowIsland()) return@evaluateJavascript
        try {
          startActivity(Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, Uri.parse("package:$packageName")))
        } catch (_: ActivityNotFoundException) {
          // Some devices have no such screen.
        }
      }
    }
  }

  override fun onDestroy() {
    if (MusicService.host === this) {
      MusicService.host = null
      MusicService.set(applicationContext, null)
    }
    episodePage.destroy()
    page = null
    super.onDestroy()
  }

  /**
   * Asks the app's own page for the song. Pages inside embedded players can
   * call the bridge too, but this runs in the app's page only, so they can't
   * put anything in the notification.
   */
  internal fun readMusic() {
    runOnUiThread {
      page?.evaluateJavascript("window.__anime3rbMusic ? window.__anime3rbMusic.state() : null") { answer ->
        val song = try {
          if (answer == null || answer == "null") null else MusicNow(JSONObject(answer))
        } catch (_: JSONException) {
          null
        }
        musicLoaded = song != null
        musicPlaying = song?.playing == true
        MusicService.set(applicationContext, song)
      }
    }
  }

  /** Gives the app's own page what yt-dlp answered (YtDlp.kt). */
  internal fun answerYtDlp(id: Int, answer: String) {
    runOnUiThread {
      page?.evaluateJavascript("window.__kuroganeYtdlp && window.__kuroganeYtdlp($id, ${JSONObject.quote(answer)})", null)
    }
  }

  /**
   * Gives the app's own page the clipboard's text, for its keyboard. Pages
   * inside embedded players can call the bridge too, so the app's page is asked
   * first, and the text goes to that page only (lib/keyboard-clipboard.ts).
   */
  internal fun readClipboard() {
    runOnUiThread {
      page?.evaluateJavascript("Boolean(window.__kuroganeClipboard && window.__kuroganeClipboard.wanted())") { wanted ->
        if (wanted != "true") return@evaluateJavascript
        val clip = (getSystemService(CLIPBOARD_SERVICE) as? ClipboardManager)?.primaryClip
        val text = clip?.takeIf { it.itemCount > 0 }?.getItemAt(0)?.text?.toString()?.take(CLIPBOARD_LIMIT)
        // ClipDescription.EXTRA_IS_SENSITIVE, which has a name since Android 13.
        val secret = clip?.description?.extras?.getBoolean("android.content.extra.IS_SENSITIVE") == true
        // When it was copied, so a text deleted from the app's list does not come back.
        val copied = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) clip?.description?.timestamp ?: 0L else 0L
        val value = if (text == null) "null" else JSONObject.quote(text)
        page?.evaluateJavascript("window.__kuroganeClipboard && window.__kuroganeClipboard.take($value, $secret, $copied)", null)
      }
    }
  }

  internal fun canListen(): Boolean = voice.isAvailable()

  /**
   * Types by voice, for the app's keyboard. As with the clipboard, the app's
   * page is asked first, so a page inside an embedded player cannot turn the
   * microphone on, and only the app's page is given the words.
   */
  internal fun startListening(language: String) {
    if (!LANGUAGE_TAG.matches(language)) return
    runOnUiThread {
      page?.evaluateJavascript("Boolean(window.__kuroganeVoice && window.__kuroganeVoice.wanted())") { wanted ->
        if (wanted != "true") return@evaluateJavascript
        voiceLanguage = language
        val allowed = ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED
        if (allowed) voice.start(language) else askForMicrophone.launch(Manifest.permission.RECORD_AUDIO)
      }
    }
  }

  internal fun stopListening() {
    runOnUiThread { voice.stop() }
  }

  internal fun answerVoice(answer: JSONObject) {
    // Stopped while Android was asking for the microphone: let it go again.
    page?.evaluateJavascript("Boolean(window.__kuroganeVoice && window.__kuroganeVoice.wanted() && (window.__kuroganeVoice.answer($answer), true))") { wanted ->
      if (wanted != "true") voice.stop()
    }
  }

  /**
   * Asks the phone for a Google token. As with the clipboard, the app's page is
   * asked first, and only that page is given the answer: a page inside an
   * embedded player gets nothing.
   */
  internal fun askGoogle(id: Int, email: String, ask: Boolean) {
    runOnUiThread {
      page?.evaluateJavascript("Boolean(window.__kuroganeGoogle && window.__kuroganeGoogle.wanted($id))") { wanted ->
        if (wanted == "true") google.start(id, email, ask)
      }
    }
  }

  internal fun answerGoogle(id: Int, answer: JSONObject) {
    page?.evaluateJavascript("window.__kuroganeGoogle && window.__kuroganeGoogle.answer($id, $answer)", null)
  }

  /** The phone's own keyboard, for languages the app's has no keys for. */
  internal fun showPhoneKeyboard() {
    runOnUiThread {
      val view = page ?: return@runOnUiThread
      // The page has just said that the field may have it; Android hears that a moment later.
      view.postDelayed({
        view.requestFocus()
        (getSystemService(INPUT_METHOD_SERVICE) as? InputMethodManager)?.showSoftInput(view, 0)
      }, 120)
    }
  }

  /** A button outside the app was pressed. The actions are MusicService's own. */
  internal fun musicCommand(action: String, position: Long) {
    runOnUiThread {
      // Paused in the background, the page sleeps until it is needed.
      page?.onResume()
      page?.evaluateJavascript("window.__anime3rbMusic && window.__anime3rbMusic.run('$action', $position)", null)
    }
  }

  /** Back on the first page: with music loaded the app only leaves the screen. */
  internal fun leaveWithMusic(): Boolean {
    if (!musicLoaded) return false
    runOnUiThread { moveTaskToBack(true) }
    return true
  }

  /** Asks the app's own page, which pages inside embedded players cannot answer for. */
  internal fun askPage(question: String, answer: (String) -> Unit) {
    page?.evaluateJavascript(question) { answer(it ?: "null") }
  }

  internal fun openEpisodePage() {
    runOnUiThread { episodePage.open() }
  }

  override fun onResume() {
    super.onResume()
    episodePage.resume()
    applyPlayerSystemUi()
    applyPlaybackScreenFlag()
  }

  internal fun setPlayerUiState(fullscreen: Boolean) {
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
      applyPlayerSystemUi()
    }
  }

  internal fun setPlayerPlaybackActive(active: Boolean) {
    runOnUiThread {
      playerPlaybackActive = active
      applyPlaybackScreenFlag()
    }
  }

  /** Sleep mode dims this window only; null gives the phone's own brightness back. */
  internal fun setPlayerScreenBrightness(value: Float?) {
    runOnUiThread {
      val attributes = window.attributes
      attributes.screenBrightness = value?.coerceIn(0.01f, 1f)
        ?: WindowManager.LayoutParams.BRIGHTNESS_OVERRIDE_NONE
      window.attributes = attributes
    }
  }

  private fun applyPlayerSystemUi() {
    val controller = WindowInsetsControllerCompat(window, window.decorView)
    controller.systemBarsBehavior =
      WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE

    val systemBars = WindowInsetsCompat.Type.systemBars()
    // Keep immersive mode active for the entire fullscreen session. Showing
    // in-player controls must not reveal Android's status/navigation bars.
    if (playerFullscreen) {
      controller.hide(systemBars)
    } else {
      controller.show(systemBars)
    }
  }

  private fun applyPlaybackScreenFlag() {
    // Android applies this flag only while the containing window is visible,
    // including visible paused activities such as picture-in-picture windows.
    window.decorView.keepScreenOn = playerPlaybackActive
  }

  companion object {
    private const val CLIPBOARD_LIMIT = 5000
    private val LANGUAGE_TAG = Regex("[a-z]{2}-[A-Z]{2}")
    private const val STATE_ORIENTATION_BEFORE_PLAYER_FULLSCREEN =
      "orientation_before_player_fullscreen"
  }
}

class PlayerUiBridge(private val activity: MainActivity) {
  private val episodes = EpisodeDownloads(activity)
  private val ytDlp = YtDlp(activity)

  @JavascriptInterface
  fun ytdlp(id: Int, kind: String, value: String): Boolean = ytDlp.ask(id, kind, value)

  @JavascriptInterface
  fun startEpisodeDownload(link: String, id: String, title: String): Boolean =
    episodes.start(link, id, title)

  @JavascriptInterface
  fun episodeDownloadStatus(id: String): String = episodes.status(id)

  @JavascriptInterface
  fun cancelEpisodeDownload(id: String) = episodes.cancel(id)

  @JavascriptInterface
  fun openEpisodePage() = activity.openEpisodePage()

  @JavascriptInterface
  fun setPlayerUiState(fullscreen: Boolean) {
    activity.setPlayerUiState(fullscreen)
  }

  @JavascriptInterface
  fun setPlayerPlaybackActive(active: Boolean) {
    activity.setPlayerPlaybackActive(active)
  }

  @JavascriptInterface
  fun setPlayerScreenBrightness(value: Double) {
    if (value.isFinite()) activity.setPlayerScreenBrightness(value.toFloat())
  }

  @JavascriptInterface
  fun clearPlayerScreenBrightness() = activity.setPlayerScreenBrightness(null)

  @JavascriptInterface
  fun musicChanged() = activity.readMusic()

  @JavascriptInterface
  fun canShowIsland(): Boolean = activity.canShowIsland()

  @JavascriptInterface
  fun askForIsland() = activity.askForIsland()

  @JavascriptInterface
  fun readClipboard() = activity.readClipboard()

  @JavascriptInterface
  fun showPhoneKeyboard() = activity.showPhoneKeyboard()

  @JavascriptInterface
  fun canListen(): Boolean = activity.canListen()

  @JavascriptInterface
  fun startListening(language: String) = activity.startListening(language)

  @JavascriptInterface
  fun stopListening() = activity.stopListening()

  @JavascriptInterface
  fun askGoogle(id: Int, email: String, ask: Boolean) = activity.askGoogle(id, email, ask)

  @JavascriptInterface
  fun leaveWithMusic(): Boolean = activity.leaveWithMusic()

  @JavascriptInterface
  fun getSupportedAbis(): String {
    // Android reports this list in device preference order.
    return Build.SUPPORTED_ABIS.joinToString(",")
  }
}
