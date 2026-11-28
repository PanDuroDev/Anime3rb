## Problem

The Android updater previously preferred an APK whose name contained `arm64`, then fell back to the first APK asset. The release workflow produces split-per-ABI APKs, so this could offer a package that the device cannot install.

## Implemented solution

- The Android WebView bridge exposes `Build.SUPPORTED_ABIS` directly from Android.
- The updater keeps the device-reported ABI preference order and maps only the four ABIs built by the workflow: `arm64-v8a`, `armeabi-v7a`, `x86` and `x86_64`.
- APK names are matched against Gradle's `module-ABI-buildVariant.apk` pattern, including case variations in generated names.
- An explicitly named universal APK may be used only after Android reports at least one ABI supported by this app.
- Missing bridge data, unsupported ABI lists and releases without a compatible APK produce a visible update-check error. The updater no longer selects an arbitrary APK.

## Validation

The deterministic Node test covers all four ABI fixtures, Android preference ordering, duplicate and unknown ABI values, missing split assets, explicitly universal APKs, malformed names and assets without download URLs. The Android CI job runs this test before building the four split APK targets.

## Rollout note

Installations built before the new native bridge exists cannot reliably report their supported ABIs. Those versions will intentionally skip automatic APK selection and show an explanatory error; a one-time manual installation of a build containing this bridge is required before ABI-aware automatic update checks can work.
