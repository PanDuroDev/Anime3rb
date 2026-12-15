fn main() {
    // tauri-build tracks the config file, but its Windows resource also consumes
    // the ICO referenced by bundle.icon. Track the ICO itself so Cargo does not
    // reuse a stale executable icon when only the artwork changes.
    println!("cargo:rerun-if-changed=icons/icon.ico");
    // The YouTube Data API key is compiled in (music/youtube.rs).
    println!("cargo:rerun-if-env-changed=YOUTUBE_API_KEY");
    tauri_build::build()
}
