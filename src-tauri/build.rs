fn main() {
    // tauri-build tracks the config file, but its Windows resource also consumes
    // the ICO referenced by bundle.icon. Track the ICO itself so Cargo does not
    // reuse a stale executable icon when only the artwork changes.
    println!("cargo:rerun-if-changed=icons/icon.ico");
    // The YouTube Data API key is compiled in (music/youtube.rs).
    println!("cargo:rerun-if-env-changed=YOUTUBE_API_KEY");
    // So is the desktop app's Google client secret (google.rs).
    println!("cargo:rerun-if-env-changed=GOOGLE_CLIENT_SECRET");
    tauri_build::build()
}
