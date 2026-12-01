# Android production APK signing

Anime3rb's Android application ID is \`app.anime3rb.player\`. Android treats the signing certificate as part of the app's update identity: every production APK intended to update an existing production installation must use the same certificate.

## GitHub Actions configuration

Add these repository **Actions secrets**:

| Secret | Value |
| --- | --- |
| \`ANDROID_KEY_BASE64\` | Base64-encoded bytes of the production Java keystore |
| \`ANDROID_KEY_PASSWORD\` | Keystore password (the key password must be the same) |
| \`ANDROID_KEY_ALIAS\` | Alias of the signing key |

Add this repository **Actions variable**:

| Variable | Value |
| --- | --- |
| \`ANDROID_SIGNING_CERT_SHA256\` | SHA-256 fingerprint of the production certificate, as 64 hexadecimal characters (colons are also accepted) |

The workflow checks that the keystore opens with the configured alias/password and that its certificate matches the pinned fingerprint before Gradle can build a release. It then verifies every APK's package ID, version, signature, and certificate fingerprint. Missing or mismatched settings fail the release job; they never fall back to a debug key.

For a release, the workflow reads the keystore from the protected secret, writes it only to the ephemeral runner, and creates the ignored \`src-tauri/gen/android/keystore.properties\` file. It removes both files at the end of the job. Pull request and ordinary branch builds remain debug builds and do not consume the production signing secrets.

## Creating and registering the key

Create the production keystore once on a trusted maintainer-controlled machine using the JDK's \`keytool\`. Do not create a new keystore for each release.

\`\`\`sh
keytool -genkeypair -v -keystore anime3rb-production.jks -keyalg RSA -keysize 2048 -validity 10000 -alias anime3rb
\`\`\`

Record the SHA-256 certificate fingerprint from:

\`\`\`sh
keytool -list -v -keystore anime3rb-production.jks -alias anime3rb
\`\`\`

Register the fingerprint as \`ANDROID_SIGNING_CERT_SHA256\`. Encode the keystore file as one base64 value for \`ANDROID_KEY_BASE64\` (for example, \`base64 -w 0 anime3rb-production.jks\` on GNU/Linux). Store the alias and password in their respective GitHub secrets. Do not put the keystore, password, or base64 data in the repository, workflow YAML, issues, pull requests, or build logs.

The Windows updater signing key (\`TAURI_SIGNING_PRIVATE_KEY\`) is a separate signing identity and must not be reused as the Android keystore.

## Custody, backup, and recovery

The project maintainer owns the Android production keystore and controls access to its password. Keep at least two encrypted offline backups in separate locations, verify that each backup can be opened, and record the alias, certificate fingerprint, creation date, and authorized custodian separately from the key material. Never upload a backup to GitHub or attach it to a release.

If the keystore is lost, do not generate a replacement and pretend it is compatible. Android will reject an update signed with a different certificate. Recovery requires restoring the original keystore from a verified backup. A certificate change needs a separately designed and tested Android signing-key migration; otherwise users may need a new application identity and a manual reinstall.

## Existing debug installations and update compatibility

APK files signed by the old debug key cannot be updated in place by the new production certificate. Existing installations using a debug certificate need a deliberate migration path; a direct replacement is not compatible. After the production key is configured, verify the first production install and a subsequent update on a test device before announcing automatic upgrades.

The build produces split APKs for \`arm64-v8a\`, \`armeabi-v7a\`, \`x86\`, and \`x86_64\`, matching the current Android updater ABI selector. This is APK distribution outside Google Play, not a claim of Play Store readiness.

## Debug build compatibility

Non-release builds continue to use the Android debug signing identity. When the optional \`ANDROID_DEBUG_KEYSTORE\` Actions secret is configured, CI restores that keystore for debug builds only, preserving the existing ability to update a debug installation between builds. The secret is scoped to that setup step and is not exposed to production release build steps. Production releases never fall back to the debug certificate.
