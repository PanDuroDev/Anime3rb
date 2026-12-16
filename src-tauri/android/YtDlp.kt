package app.kurogane.player

import com.chaquo.python.PyObject
import com.chaquo.python.Python
import com.chaquo.python.android.AndroidPlatform
import org.json.JSONObject
import java.io.File
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicInteger

/**
 * yt-dlp inside the app, in the Python that Chaquopy packs with it
 * (kurogane_ytdlp.py). The page asks with a number and a question, and is
 * given the answer under the same number; src/lib/ytdlp.ts is the other side.
 */
class YtDlp(private val activity: MainActivity) {
  // A song that is wanted now needn't wait for one being prepared.
  private val workers = Executors.newFixedThreadPool(2)
  private val waiting = AtomicInteger()

  /** Pages inside embedded players can see the bridge too, so questions are few, short and of known kinds. */
  fun ask(id: Int, kind: String, value: String): Boolean {
    if (kind !in KINDS || value.isBlank() || value.length > 250) return false
    if (waiting.incrementAndGet() > MAX_WAITING) {
      waiting.decrementAndGet()
      return false
    }
    workers.execute {
      // Throwable: a missing native library is an Error, and must not close the app.
      val answer = try {
        python().callAttr("ask", kind, value).toString()
      } catch (error: Throwable) {
        JSONObject().put("error", error.message ?: "yt-dlp could not start").toString()
      } finally {
        waiting.decrementAndGet()
      }
      activity.answerYtDlp(id, answer)
    }
    return true
  }

  private fun python(): PyObject = synchronized(LOCK) {
    if (!Python.isStarted()) Python.start(AndroidPlatform(activity.applicationContext))
    Python.getInstance().getModule("kurogane_ytdlp").also {
      it.callAttr("keep_in", File(activity.noBackupFilesDir, "yt-dlp").path)
    }
  }

  companion object {
    private val KINDS = setOf("search", "playlist", "audio")
    private const val MAX_WAITING = 6
    private val LOCK = Any()
  }
}
