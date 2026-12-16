package app.anime3rb.player

import android.animation.Animator
import android.animation.AnimatorListenerAdapter
import android.animation.ValueAnimator
import android.annotation.SuppressLint
import android.content.Context
import android.content.Intent
import android.content.res.ColorStateList
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.PixelFormat
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.RippleDrawable
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.text.TextUtils
import android.util.TypedValue
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.view.animation.PathInterpolator
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView
import kotlin.math.abs
import kotlin.math.min
import kotlin.math.roundToInt
import kotlin.math.sin

/**
 * The island over other apps: a black pill under the front camera with the
 * line being sung, opening to the controls on a tap. Android keeps such
 * windows below the status bar, so the pill starts right under it.
 *
 * Shown only with the person's "display over other apps" permission, which
 * the switch in Settings asks for. MusicService decides when. It is drawn
 * here, not in a web page, so it costs little next to the app they are using.
 */
class FloatingIsland(private val context: Context, private val send: (String, Long) -> Unit) {
  private val windows = context.getSystemService(Context.WINDOW_SERVICE) as WindowManager
  private val clock = Handler(Looper.getMainLooper())
  private val density = context.resources.displayMetrics.density
  private val compactWidth = dp(210)
  private val compactHeight = dp(34)
  private val openWidth = min(dp(360), shortSide() - dp(20))
  private val openHeight = dp(176)

  private var song: MusicNow? = null
  /** Swiped away for this song; the next one brings it back. */
  private var dismissed: String? = null
  private var open = false
  private var growth = 0f
  private var growing: ValueAnimator? = null

  var shown = false
    private set

  private val title = label(12.5f, Color.WHITE, bold = true)
  private val name = label(14.5f, Color.WHITE, bold = true)
  private val artist = label(12.5f, DIM)
  private val lyric = label(13.5f, Color.WHITE, bold = true).apply { gravity = Gravity.CENTER }
  private val elapsed = label(11f, DIM)
  private val remaining = label(11f, DIM).apply { gravity = Gravity.END }
  private val art = ImageView(context).apply {
    scaleType = ImageView.ScaleType.CENTER_CROP
    background = round(Color.rgb(44, 44, 46), dp(9))
    clipToOutline = true
  }
  private val meter = Meter(context)
  private val bar = Bar(context)
  private val shuffle = button(R.drawable.ic_music_shuffle, "Shuffle", 18) { send("shuffle", 0) }
  private val previous = button(R.drawable.ic_music_skip_previous, "Previous", 22) { send("previous", 0) }
  private val play = button(R.drawable.ic_music_play, "Play", 27) {
    send(if (song?.playing == true) "pause" else "play", 0)
  }
  private val next = button(R.drawable.ic_music_skip_next, "Next", 22) { send("next", 0) }
  private val repeat = button(R.drawable.ic_music_repeat, "Repeat", 18) { send("repeat", 0) }
  private val expanded = expandedView()
  private val shape = round(Color.BLACK, compactHeight / 2).apply {
    setStroke(dp(1).coerceAtLeast(1), Color.argb(36, 255, 255, 255))
  }
  private val pill = FrameLayout(context).apply {
    // Covers and controls sit the same way round in every language.
    layoutDirection = View.LAYOUT_DIRECTION_LTR
    background = shape
    clipToOutline = true
    addView(title, FrameLayout.LayoutParams(compactWidth - dp(72), compactHeight).apply {
      gravity = Gravity.TOP or Gravity.CENTER_HORIZONTAL
    })
    addView(expanded, FrameLayout.LayoutParams(openWidth, openHeight).apply {
      gravity = Gravity.TOP or Gravity.CENTER_HORIZONTAL
    })
    addView(art, FrameLayout.LayoutParams(0, 0))
    addView(meter, FrameLayout.LayoutParams(dp(18), dp(14)).apply { gravity = Gravity.TOP or Gravity.END })
    setOnClickListener { if (!open) setOpen(true) }
  }
  private val stage = Stage(context).apply {
    addView(pill, FrameLayout.LayoutParams(compactWidth, compactHeight).apply {
      gravity = Gravity.TOP or Gravity.CENTER_HORIZONTAL
    })
  }

  @Suppress("DEPRECATION")
  private val place = WindowManager.LayoutParams(
    compactWidth,
    compactHeight,
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
    else WindowManager.LayoutParams.TYPE_PHONE,
    WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
      WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL or
      WindowManager.LayoutParams.FLAG_WATCH_OUTSIDE_TOUCH,
    PixelFormat.TRANSLUCENT
  ).apply {
    gravity = Gravity.TOP or Gravity.CENTER_HORIZONTAL
    y = dp(4)
    setTitle("Anime3rb island")
  }

  private val tick = object : Runnable {
    override fun run() {
      showTime()
      if (shown && song?.playing == true) clock.postDelayed(this, 250)
    }
  }

  init {
    grow(0f)
  }

  /** Shows the song, unless it was swiped away for this one. */
  fun show(next: MusicNow) {
    val changed = song?.id != next.id
    song = next
    if (dismissed != null && dismissed != next.id) dismissed = null
    if (dismissed != null) return
    if (changed) name.text = next.title
    artist.text = next.artist
    if (next.art != null) {
      art.setImageBitmap(next.art)
      art.scaleType = ImageView.ScaleType.CENTER_CROP
      art.imageTintList = null
    } else {
      art.setImageResource(R.drawable.ic_music_music)
      art.scaleType = ImageView.ScaleType.CENTER_INSIDE
      art.imageTintList = ColorStateList.valueOf(DIM)
    }
    meter.set(next.accent, next.playing)
    play.setImageResource(if (next.playing) R.drawable.ic_music_pause else R.drawable.ic_music_play)
    play.contentDescription = if (next.playing) "Pause" else "Play"
    repeat.setImageResource(if (next.repeat == "one") R.drawable.ic_music_repeat_one else R.drawable.ic_music_repeat)
    repeat.contentDescription = "Repeat: ${next.repeat}"
    shuffle.imageTintList = ColorStateList.valueOf(if (next.shuffle) next.accent else DIM)
    repeat.imageTintList = ColorStateList.valueOf(if (next.repeat != "off") next.accent else DIM)
    enable(this.next, next.hasNext)
    for (control in listOf(shuffle, previous, repeat)) enable(control, !next.live)
    val timed = if (next.live) View.INVISIBLE else View.VISIBLE
    bar.visibility = timed
    remaining.visibility = timed
    if (!shown) {
      try {
        windows.addView(stage, place)
      } catch (_: RuntimeException) {
        // The permission was taken back a moment ago.
        return
      }
      shown = true
      pill.alpha = 0f
      pill.scaleX = 0.6f
      pill.scaleY = 0.6f
      pill.animate().alpha(1f).scaleX(1f).scaleY(1f).setDuration(320).setInterpolator(EASE).start()
    }
    clock.removeCallbacks(tick)
    tick.run()
  }

  fun hide() {
    clock.removeCallbacks(tick)
    if (!shown) return
    shown = false
    growing?.cancel()
    open = false
    grow(0f)
    size(false)
    windows.removeViewImmediate(stage)
  }

  private fun showTime() {
    val now = song ?: return
    val at = now.time()
    val line = now.lineAt(at)
    val words = line?.takeIf { it.isNotEmpty() } ?: now.title
    if (title.text.toString() != words) {
      title.text = words
      if (!open) rise(title)
    }
    val sung = line.orEmpty()
    if (lyric.text.toString() != sung) {
      lyric.text = sung
      if (open) rise(lyric)
    }
    if (!bar.seeking) showPosition(at)
  }

  private fun showPosition(at: Long) {
    val now = song ?: return
    elapsed.text = if (now.live) "LIVE" else minutes(at)
    remaining.text = if (now.duration > 0) "-" + minutes(now.duration - at) else ""
    bar.set(if (now.duration > 0) at.toFloat() / now.duration else 0f, now.accent)
  }

  /** A new line comes up into its place, as in the desktop island. */
  private fun rise(view: View) {
    view.animate().cancel()
    view.alpha = 0.2f
    view.translationY = dp(5).toFloat()
    view.animate().alpha(1f).translationY(0f).setDuration(260).setInterpolator(EASE).start()
  }

  private fun setOpen(value: Boolean) {
    if (open == value || !shown) return
    open = value
    val before = growing
    growing = null
    before?.cancel()
    // The window takes the open size first and gives it up last, so the pill
    // grows inside it instead of the window being resized every frame.
    if (value) size(true)
    growing = ValueAnimator.ofFloat(growth, if (value) 1f else 0f).apply {
      duration = if (value) 420 else 320
      interpolator = EASE
      addUpdateListener { grow(it.animatedValue as Float) }
      addListener(object : AnimatorListenerAdapter() {
        override fun onAnimationEnd(animation: Animator) {
          if (shown && !open && growing === animation) size(false)
        }
      })
      start()
    }
  }

  private fun size(open: Boolean) {
    place.width = if (open) openWidth else compactWidth
    place.height = if (open) openHeight else compactHeight
    if (shown) windows.updateViewLayout(stage, place)
  }

  /** Lays the pill out between resting (0) and open (1). */
  private fun grow(to: Float) {
    growth = to
    pill.layoutParams = pill.layoutParams.apply {
      width = between(compactWidth, openWidth)
      height = between(compactHeight, openHeight)
    }
    shape.cornerRadius = between(compactHeight / 2, dp(30)).toFloat()
    art.layoutParams = (art.layoutParams as FrameLayout.LayoutParams).apply {
      width = between(dp(24), dp(44))
      height = width
      leftMargin = between(dp(5), dp(18))
      topMargin = between(dp(5), dp(16))
    }
    (art.background as GradientDrawable).cornerRadius = between(dp(12), dp(10)).toFloat()
    meter.layoutParams = (meter.layoutParams as FrameLayout.LayoutParams).apply {
      rightMargin = between(dp(12), dp(20))
      topMargin = between(dp(10), dp(31))
    }
    title.visibility = if (to > 0.4f) View.INVISIBLE else View.VISIBLE
    // Its own alpha belongs to the rising lines.
    title.setTextColor(Color.argb(((1 - to * 2.5f).coerceIn(0f, 1f) * 255).roundToInt(), 255, 255, 255))
    expanded.alpha = ((to - 0.35f) / 0.65f).coerceIn(0f, 1f)
    expanded.visibility = if (to < 0.35f) View.INVISIBLE else View.VISIBLE
  }

  private fun between(resting: Int, open: Int) = (resting + (open - resting) * growth).roundToInt()

  private fun expandedView(): View {
    val titles = LinearLayout(context).apply {
      orientation = LinearLayout.VERTICAL
      gravity = Gravity.CENTER_VERTICAL
      // Room for the cover and the meter, which lie over both sizes.
      setPadding(dp(74), 0, dp(50), 0)
      contentDescription = "Open in Anime3rb"
      addView(name)
      addView(artist)
      setOnClickListener {
        setOpen(false)
        openApp()
      }
    }
    val times = LinearLayout(context).apply {
      gravity = Gravity.CENTER_VERTICAL
      setPadding(dp(18), 0, dp(18), 0)
      addView(elapsed, LinearLayout.LayoutParams(dp(38), WRAP))
      addView(bar, LinearLayout.LayoutParams(0, dp(26), 1f))
      addView(remaining, LinearLayout.LayoutParams(dp(42), WRAP))
    }
    val controls = LinearLayout(context).apply {
      gravity = Gravity.CENTER
      for (control in listOf(shuffle, previous, play, next, repeat)) {
        addView(control, LinearLayout.LayoutParams(dp(44), dp(44)).apply {
          leftMargin = dp(5)
          rightMargin = dp(5)
        })
      }
    }
    return LinearLayout(context).apply {
      orientation = LinearLayout.VERTICAL
      addView(titles, LinearLayout.LayoutParams(MATCH, dp(44)).apply { topMargin = dp(16) })
      addView(lyric, LinearLayout.LayoutParams(MATCH, dp(22)).apply {
        topMargin = dp(8)
        leftMargin = dp(18)
        rightMargin = dp(18)
      })
      addView(times, LinearLayout.LayoutParams(MATCH, dp(26)))
      addView(controls, LinearLayout.LayoutParams(MATCH, dp(44)).apply { topMargin = dp(4) })
    }
  }

  private fun openApp() {
    val intent = context.packageManager.getLaunchIntentForPackage(context.packageName) ?: return
    intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    context.startActivity(intent)
    send("open", 0)
  }

  private fun label(size: Float, color: Int, bold: Boolean = false) = TextView(context).apply {
    setTextSize(TypedValue.COMPLEX_UNIT_DIP, size)
    setTextColor(color)
    if (bold) typeface = Typeface.create("sans-serif-medium", Typeface.NORMAL)
    gravity = Gravity.START or Gravity.CENTER_VERTICAL
    textDirection = View.TEXT_DIRECTION_FIRST_STRONG
    includeFontPadding = false
    ellipsize = TextUtils.TruncateAt.END
    setSingleLine()
  }

  private fun button(icon: Int, description: String, size: Int, press: () -> Unit) = ImageView(context).apply {
    setImageResource(icon)
    imageTintList = ColorStateList.valueOf(Color.WHITE)
    contentDescription = description
    val edge = dp((44 - size) / 2)
    setPadding(edge, edge, edge, edge)
    background = RippleDrawable(
      ColorStateList.valueOf(Color.argb(60, 255, 255, 255)),
      null,
      GradientDrawable().apply {
        this.shape = GradientDrawable.OVAL
        setColor(Color.WHITE)
      }
    )
    setOnClickListener { press() }
  }

  private fun enable(view: View, on: Boolean) {
    view.isEnabled = on
    view.alpha = if (on) 1f else 0.3f
  }

  private fun round(color: Int, radius: Int) = GradientDrawable().apply {
    setColor(color)
    cornerRadius = radius.toFloat()
  }

  private fun shortSide() = context.resources.displayMetrics.run { min(widthPixels, heightPixels) }
  private fun dp(value: Int) = (value * density).roundToInt()
  private fun minutes(ms: Long): String {
    val seconds = (ms / 1000).coerceAtLeast(0)
    return "${seconds / 60}:${(seconds % 60).toString().padStart(2, '0')}"
  }

  /** The window's content: swipes up close or dismiss it, a tap elsewhere closes it. */
  private inner class Stage(context: Context) : FrameLayout(context) {
    private var startY = 0f

    override fun onInterceptTouchEvent(event: MotionEvent): Boolean {
      when (event.actionMasked) {
        MotionEvent.ACTION_DOWN -> startY = event.rawY
        MotionEvent.ACTION_MOVE -> if (startY - event.rawY > dp(16)) {
          if (open) setOpen(false)
          else {
            dismissed = song?.id
            // Not while this touch is still being handed out.
            post { hide() }
          }
          return true
        }
      }
      return false
    }

    @SuppressLint("ClickableViewAccessibility")
    override fun onTouchEvent(event: MotionEvent): Boolean {
      if (event.actionMasked == MotionEvent.ACTION_OUTSIDE) setOpen(false)
      return true
    }
  }

  /** Four bars that move while the music plays. */
  private inner class Meter(context: Context) : View(context) {
    private val paint = Paint(Paint.ANTI_ALIAS_FLAG)
    private var moving = false

    fun set(color: Int, playing: Boolean) {
      paint.color = color
      moving = playing
      alpha = if (playing) 1f else 0.45f
      invalidate()
    }

    override fun onDraw(canvas: Canvas) {
      val bar = dp(5) / 2f
      val gap = (width - bar * 4) / 3
      val time = SystemClock.uptimeMillis() / 1000.0
      for (index in 0 until 4) {
        val level = 0.3f + 0.7f * abs(sin(time * SPEEDS[index] + index * 1.3)).toFloat()
        val x = index * (bar + gap)
        val half = height * level / 2
        canvas.drawRoundRect(x, height / 2f - half, x + bar, height / 2f + half, bar / 2, bar / 2, paint)
      }
      if (moving) postInvalidateDelayed(50)
    }
  }

  /** The song's progress; dragging it moves the song. */
  private inner class Bar(context: Context) : View(context) {
    private val paint = Paint(Paint.ANTI_ALIAS_FLAG)
    private var fraction = 0f
    private var color = Color.WHITE
    var seeking = false
      private set

    fun set(to: Float, accent: Int) {
      fraction = to.coerceIn(0f, 1f)
      color = accent
      invalidate()
    }

    override fun onDraw(canvas: Canvas) {
      val thick = dp(if (seeking) 7 else 4).toFloat()
      val top = (height - thick) / 2
      paint.color = Color.argb(56, 255, 255, 255)
      canvas.drawRoundRect(0f, top, width.toFloat(), top + thick, thick / 2, thick / 2, paint)
      paint.color = color
      canvas.drawRoundRect(0f, top, width * fraction, top + thick, thick / 2, thick / 2, paint)
    }

    @SuppressLint("ClickableViewAccessibility")
    override fun onTouchEvent(event: MotionEvent): Boolean {
      val duration = song?.duration ?: 0L
      if (duration <= 0 || width == 0) return false
      val at = ((event.x / width).coerceIn(0f, 1f) * duration).toLong()
      when (event.actionMasked) {
        MotionEvent.ACTION_DOWN -> {
          seeking = true
          (parent as ViewGroup).requestDisallowInterceptTouchEvent(true)
        }
        MotionEvent.ACTION_UP -> {
          seeking = false
          send("seek", at)
        }
        MotionEvent.ACTION_CANCEL -> seeking = false
      }
      showPosition(at)
      return true
    }
  }

  companion object {
    private const val MATCH = ViewGroup.LayoutParams.MATCH_PARENT
    private const val WRAP = ViewGroup.LayoutParams.WRAP_CONTENT
    private val DIM = Color.argb(160, 255, 255, 255)
    private val EASE = PathInterpolator(0.32f, 0.72f, 0f, 1f)
    private val SPEEDS = doubleArrayOf(3.9, 5.1, 3.3, 4.5)
  }
}
