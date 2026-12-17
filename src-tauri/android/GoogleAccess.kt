package app.kurogane.player

import android.accounts.Account
import android.accounts.AccountManager
import android.content.ActivityNotFoundException
import android.content.IntentSender
import android.app.Activity
import androidx.activity.result.IntentSenderRequest
import androidx.activity.result.contract.ActivityResultContracts
import com.google.android.gms.auth.api.identity.AuthorizationRequest
import com.google.android.gms.auth.api.identity.AuthorizationResult
import com.google.android.gms.auth.api.identity.Identity
import com.google.android.gms.common.api.ApiException
import com.google.android.gms.common.api.CommonStatusCodes
import com.google.android.gms.common.api.Scope
import org.json.JSONObject

/**
 * Short-lived tokens for the app's hidden folder in the person's Google Drive,
 * from the phone's Play services. Google knows the app by its package and
 * signature, so there is no secret here. Everything runs on the main thread;
 * src/lib/google-link.ts is the other side.
 *
 * Made with the activity: it registers for answers, which must happen early.
 */
class GoogleAccess(private val activity: MainActivity) {
  private var request = 0
  private var email: String? = null

  private val chooser = activity.registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
    val chosen = result.data?.getStringExtra(AccountManager.KEY_ACCOUNT_NAME)
    if (result.resultCode != Activity.RESULT_OK || chosen == null) problem("cancelled") else authorize(chosen, true)
  }

  private val consent = activity.registerForActivityResult(ActivityResultContracts.StartIntentSenderForResult()) { result ->
    if (result.resultCode != Activity.RESULT_OK) {
      problem("cancelled")
      return@registerForActivityResult
    }
    try {
      give(Identity.getAuthorizationClient(activity).getAuthorizationResultFromIntent(result.data))
    } catch (error: ApiException) {
      failed(error)
    }
  }

  /** `ask` lets the person choose and agree; without it nothing is shown. */
  fun start(id: Int, account: String, ask: Boolean) {
    request = id
    if (!ask) {
      authorize(account, false)
      return
    }
    try {
      // Android's own list of the phone's accounts; it needs no permission.
      chooser.launch(AccountManager.newChooseAccountIntent(null, null, arrayOf(GOOGLE), null, null, null, null))
    } catch (_: ActivityNotFoundException) {
      problem("unavailable")
    }
  }

  private fun authorize(account: String, ask: Boolean) {
    email = account
    val wanted = AuthorizationRequest.builder()
      .setRequestedScopes(listOf(Scope(DRIVE_APP_FOLDER)))
      .setAccount(Account(account, GOOGLE))
      .build()
    val id = request
    Identity.getAuthorizationClient(activity).authorize(wanted)
      .addOnSuccessListener(activity) { result ->
        val question = result.pendingIntent
        when {
          id != request -> Unit
          !result.hasResolution() -> give(result)
          !ask || question == null -> problem("reconnect")
          else -> try {
            consent.launch(IntentSenderRequest.Builder(question.intentSender).build())
          } catch (_: IntentSender.SendIntentException) {
            problem("failed")
          }
        }
      }
      .addOnFailureListener(activity) { error -> if (id == request) failed(error) }
  }

  private fun give(result: AuthorizationResult) {
    val token = result.accessToken
    if (token == null || DRIVE_APP_FOLDER !in result.grantedScopes.map { it.toString() }) {
      problem("reconnect")
      return
    }
    activity.answerGoogle(request, JSONObject().put("token", token).put("email", email))
  }

  private fun failed(error: Exception) = problem(
    when ((error as? ApiException)?.statusCode) {
      CommonStatusCodes.CANCELED -> "cancelled"
      CommonStatusCodes.NETWORK_ERROR, CommonStatusCodes.TIMEOUT -> "network"
      CommonStatusCodes.SIGN_IN_REQUIRED, CommonStatusCodes.RESOLUTION_REQUIRED, CommonStatusCodes.INVALID_ACCOUNT -> "reconnect"
      // This build's signature is not the one Google was told about.
      CommonStatusCodes.DEVELOPER_ERROR -> "signature"
      // Play services are missing, off or too old.
      CommonStatusCodes.API_NOT_CONNECTED, SERVICE_MISSING, SERVICE_OLD, SERVICE_DISABLED -> "unavailable"
      else -> "failed"
    },
  )

  private fun problem(name: String) = activity.answerGoogle(request, JSONObject().put("problem", name))

  companion object {
    private const val GOOGLE = "com.google"
    private const val DRIVE_APP_FOLDER = "https://www.googleapis.com/auth/drive.appdata"

    // ConnectionResult's names for them.
    private const val SERVICE_MISSING = 1
    private const val SERVICE_OLD = 2
    private const val SERVICE_DISABLED = 3
  }
}
