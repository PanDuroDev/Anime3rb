package app.kurogane.player

import android.content.Intent
import android.os.Bundle
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import org.json.JSONObject

/**
 * Typing by voice for the app's keyboard, with the phone's own speech service.
 * Everything here runs on the main thread, as SpeechRecognizer wants;
 * src/lib/voice-typing.ts is the other side.
 */
class VoiceTyping(private val activity: MainActivity) : RecognitionListener {
  private var recognizer: SpeechRecognizer? = null

  fun isAvailable(): Boolean = SpeechRecognizer.isRecognitionAvailable(activity)

  fun start(language: String) {
    stop()
    if (!isAvailable()) {
      problem("unavailable")
      return
    }
    val request = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH)
      .putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
      .putExtra(RecognizerIntent.EXTRA_LANGUAGE, language)
      .putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
      .putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1)
      .putExtra(RecognizerIntent.EXTRA_CALLING_PACKAGE, activity.packageName)
    try {
      recognizer = SpeechRecognizer.createSpeechRecognizer(activity).also {
        it.setRecognitionListener(this)
        it.startListening(request)
      }
    } catch (_: RuntimeException) {
      // A speech service that is switched off or broken throws instead of answering.
      stop()
      problem("failed")
    }
  }

  /** Lets the microphone go; nothing more is answered. */
  fun stop() {
    val old = recognizer ?: return
    recognizer = null
    old.setRecognitionListener(null)
    old.destroy()
  }

  private fun words(results: Bundle?): String =
    results?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull().orEmpty()

  private fun problem(name: String) = activity.answerVoice(JSONObject().put("problem", name))

  override fun onPartialResults(partialResults: Bundle?) {
    if (recognizer != null) activity.answerVoice(JSONObject().put("text", words(partialResults)))
  }

  override fun onResults(results: Bundle?) {
    if (recognizer == null) return
    stop()
    activity.answerVoice(JSONObject().put("text", words(results)).put("final", true))
  }

  override fun onError(error: Int) {
    if (recognizer == null) return
    stop()
    problem(
      when (error) {
        SpeechRecognizer.ERROR_NO_MATCH, SpeechRecognizer.ERROR_SPEECH_TIMEOUT -> "nothing"
        SpeechRecognizer.ERROR_NETWORK, SpeechRecognizer.ERROR_NETWORK_TIMEOUT, SpeechRecognizer.ERROR_SERVER -> "network"
        SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS -> "denied"
        ERROR_LANGUAGE_NOT_SUPPORTED, ERROR_LANGUAGE_UNAVAILABLE -> "language"
        else -> "failed"
      },
    )
  }

  override fun onReadyForSpeech(params: Bundle?) = Unit
  override fun onBeginningOfSpeech() = Unit
  override fun onRmsChanged(rmsdB: Float) = Unit
  override fun onBufferReceived(buffer: ByteArray?) = Unit
  override fun onEndOfSpeech() = Unit
  override fun onEvent(eventType: Int, params: Bundle?) = Unit

  companion object {
    // SpeechRecognizer has names for these since Android 12.
    private const val ERROR_LANGUAGE_NOT_SUPPORTED = 12
    private const val ERROR_LANGUAGE_UNAVAILABLE = 13
  }
}
