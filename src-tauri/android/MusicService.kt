package app.anime3rb.player

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.ServiceInfo
import android.content.res.Configuration
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Color
import android.graphics.drawable.Icon
import android.media.AudioManager
import android.media.MediaMetadata
import android.media.session.MediaSession
import android.media.session.PlaybackState
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.os.Process
import android.os.SystemClock
import android.provider.Settings
import android.util.Base64
import androidx.core.content.ContextCompat
import androidx.core.graphics.ColorUtils
import org.json.JSONObject

/** What the app's player says about the song; read from the page by MainActivity. */
class MusicNow(json: JSONObject) {
  private val at = SystemClock.elapsedRealtime()
  val id: String = json.optString("id")
  val title: String = json.optString("title")
  val artist: String = json.optString("artist")
  val album: String = json.optString("album")
  val playing: Boolean = json.optBoolean("playing")
  val live: Boolean = json.optBoolean("live")
  val hasNext: Boolean = json.optBoolean("hasNext")
  val position: Long = json.optLong("position")
  val duration: Long = json.optLong("duration")
  val shuffle: Boolean = json.optBoolean("shuffle")
  val repeat: String = json.optString("repeat", "off")
  /** Whether Settings asks for the island over other apps. */
  val island: Boolean = json.optBoolean("island")
  val accent: Int = colour(json.optString("accent"))
  private val lines: List<Pair<Long, String>> = json.optJSONArray("lines")?.let { all ->
    (0 until all.length()).map { all.getJSONObject(it).run { optLong("at") to optString("text") } }
  } ?: emptyList()
  val art: Bitmap? = if (json.isNull("art")) null else decode(json.optString("art"))

  /** Where the song is now, in milliseconds. */
  fun time(): Long {
    val moved = if (playing) position + SystemClock.elapsedRealtime() - at else position
    return if (duration > 0) moved.coerceAtMost(duration) else moved
  }

  /** The line sung at a time: empty in a rest, null without lyrics. */
  fun lineAt(time: Long): String? = lines.lastOrNull { it.first <= time }?.second

  /** The page gives the cover's colour as "hsl(210 80% 66%)". */
  private fun colour(text: String): Int {
    val parts = Regex("[0-9.]+").findAll(text).mapNotNull { it.value.toFloatOrNull() }.toList()
    if (parts.size < 3) return Color.WHITE
    return ColorUtils.HSLToColor(floatArrayOf(parts[0] % 360, parts[1] / 100, parts[2] / 100))
  }

  private fun decode(text: String): Bitmap? = try {
    val bytes = Base64.decode(text, Base64.DEFAULT)
    BitmapFactory.decodeByteArray(bytes, 0, bytes.size)
  } catch (_: IllegalArgumentException) {
    null
  }
}

/**
 * Keeps music playing while the app is off the screen, with the system's
 * media controls. The app's page plays the sound; this holds the process
 * awake and passes the buttons back to it. Closing the app from the list of
 * recent apps ends it and the sound.
 */
class MusicService : Service() {
  private lateinit var session: MediaSession
  private lateinit var awake: PowerManager.WakeLock
  private var island: FloatingIsland? = null

  /** Headphones unplugged: pause instead of playing out loud. */
  private val unplugged = object : BroadcastReceiver() {
    override fun onReceive(context: Context?, intent: Intent?) = send("pause")
  }

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onCreate() {
    super.onCreate()
    session = MediaSession(this, "Anime3rb").apply {
      setCallback(object : MediaSession.Callback() {
        override fun onPlay() = send("play")
        override fun onPause() = send("pause")
        override fun onSkipToNext() = send("next")
        override fun onSkipToPrevious() = send("previous")
        override fun onSeekTo(pos: Long) = send("seek", pos)
        override fun onStop() = send("stop")
      })
      isActive = true
    }
    val power = getSystemService(Context.POWER_SERVICE) as PowerManager
    awake = power.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "anime3rb:music")
    awake.setReferenceCounted(false)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      val channel = NotificationChannel(CHANNEL, "Music", NotificationManager.IMPORTANCE_LOW)
      channel.setShowBadge(false)
      notifications().createNotificationChannel(channel)
    }
    ContextCompat.registerReceiver(
      this,
      unplugged,
      IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY),
      ContextCompat.RECEIVER_NOT_EXPORTED
    )
    instance = this
  }

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    val song = now
    if (song == null) {
      stopSelf()
      return START_NOT_STICKY
    }
    val action = intent?.action
    if (action != null) {
      send(action)
      return START_NOT_STICKY
    }
    val notification = show(song)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
      startForeground(NOTIFICATION, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK)
    } else {
      startForeground(NOTIFICATION, notification)
    }
    showIsland()
    return START_NOT_STICKY
  }

  override fun onTaskRemoved(rootIntent: Intent?) {
    // Closed from the recent apps: the sound must not outlive the app.
    end()
    Handler(Looper.getMainLooper()).postDelayed({ Process.killProcess(Process.myPid()) }, 300)
  }

  override fun onConfigurationChanged(newConfig: Configuration) {
    super.onConfigurationChanged(newConfig)
    showIsland()
  }

  override fun onDestroy() {
    instance = null
    island?.hide()
    unregisterReceiver(unplugged)
    if (awake.isHeld) awake.release()
    session.isActive = false
    session.release()
    super.onDestroy()
  }

  private fun end() {
    now = null
    send("stop")
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
      stopForeground(STOP_FOREGROUND_REMOVE)
    }
    stopSelf()
  }

  private fun notifications() = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager

  private fun update(song: MusicNow) {
    notifications().notify(NOTIFICATION, show(song))
    showIsland()
  }

  /**
   * The island is for other apps: it shows while this one is off the screen,
   * and not in landscape, where it would lie over videos and games. Music
   * that is paused doesn't bring it up, but leaves it where it is.
   */
  private fun showIsland() {
    val song = now
    val upright = resources.configuration.orientation != Configuration.ORIENTATION_LANDSCAPE
    if (song == null || !away || !upright || !song.island || !Settings.canDrawOverlays(this)) {
      island?.hide()
      return
    }
    if (!song.playing && island?.shown != true) return
    val pill = island ?: FloatingIsland(this) { action, position -> send(action, position) }.also { island = it }
    pill.show(song)
  }

  /** Tells the system about the song and builds its notification. */
  @Suppress("DEPRECATION")
  private fun show(song: MusicNow): Notification {
    if (song.playing) awake.acquire() else if (awake.isHeld) awake.release()

    val details = MediaMetadata.Builder()
      .putString(MediaMetadata.METADATA_KEY_TITLE, song.title)
      .putString(MediaMetadata.METADATA_KEY_ARTIST, song.artist)
      .putString(MediaMetadata.METADATA_KEY_ALBUM, song.album)
    if (!song.live && song.duration > 0) details.putLong(MediaMetadata.METADATA_KEY_DURATION, song.duration)
    song.art?.let { details.putBitmap(MediaMetadata.METADATA_KEY_ALBUM_ART, it) }
    session.setMetadata(details.build())

    var actions = PlaybackState.ACTION_PLAY or PlaybackState.ACTION_PAUSE or
      PlaybackState.ACTION_PLAY_PAUSE or PlaybackState.ACTION_STOP
    if (!song.live) actions = actions or PlaybackState.ACTION_SKIP_TO_PREVIOUS or PlaybackState.ACTION_SEEK_TO
    if (song.hasNext) actions = actions or PlaybackState.ACTION_SKIP_TO_NEXT
    session.setPlaybackState(
      PlaybackState.Builder()
        .setActions(actions)
        .setState(
          if (song.playing) PlaybackState.STATE_PLAYING else PlaybackState.STATE_PAUSED,
          song.position,
          if (song.playing) 1f else 0f,
          SystemClock.elapsedRealtime()
        )
        .build()
    )

    val builder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      Notification.Builder(this, CHANNEL)
    } else {
      Notification.Builder(this)
    }
    var shown = 0
    if (!song.live) {
      builder.addAction(button("previous", "Previous", R.drawable.ic_music_skip_previous))
      shown += 1
    }
    builder.addAction(
      if (song.playing) button("pause", "Pause", R.drawable.ic_music_pause)
      else button("play", "Play", R.drawable.ic_music_play)
    )
    shown += 1
    if (song.hasNext) {
      builder.addAction(button("next", "Next", R.drawable.ic_music_skip_next))
      shown += 1
    }
    packageManager.getLaunchIntentForPackage(packageName)?.let {
      builder.setContentIntent(PendingIntent.getActivity(this, 0, it, PENDING))
    }
    return builder
      .setSmallIcon(R.drawable.ic_music_music)
      .setLargeIcon(song.art)
      .setContentTitle(song.title)
      .setContentText(song.artist)
      .setDeleteIntent(press("stop"))
      .setVisibility(Notification.VISIBILITY_PUBLIC)
      .setShowWhen(false)
      .setOnlyAlertOnce(true)
      .setOngoing(song.playing)
      .setStyle(
        Notification.MediaStyle()
          .setMediaSession(session.sessionToken)
          .setShowActionsInCompactView(*IntArray(shown) { it })
      )
      .build()
  }

  private fun press(action: String): PendingIntent =
    PendingIntent.getService(this, 0, Intent(this, MusicService::class.java).setAction(action), PENDING)

  private fun button(action: String, label: String, icon: Int): Notification.Action =
    Notification.Action.Builder(Icon.createWithResource(this, icon), label, press(action)).build()

  companion object {
    private const val CHANNEL = "music"
    private const val NOTIFICATION = 31
    private const val PENDING = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE

    private var instance: MusicService? = null
    private var now: MusicNow? = null

    /** The activity whose page plays the music. */
    var host: MainActivity? = null

    /** Whether the app is off the screen. */
    private var away = false

    fun setAway(value: Boolean) {
      away = value
      instance?.showIsland()
    }

    private fun send(action: String, position: Long = 0) {
      host?.musicCommand(action, position)
    }

    /** Shows the song, or ends the service when there is none. Main thread only. */
    fun set(context: Context, song: MusicNow?) {
      now = song
      val running = instance
      when {
        song == null -> context.stopService(Intent(context, MusicService::class.java))
        running != null -> running.update(song)
        // It starts with the first sound, which is while the app is open.
        song.playing -> try {
          context.startService(Intent(context, MusicService::class.java))
        } catch (_: IllegalStateException) {
          // Not allowed from the background; the next song tries again.
        }
      }
    }
  }
}
