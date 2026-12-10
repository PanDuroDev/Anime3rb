fn main() {
    // tauri-build tracks the config file, but its Windows resource also consumes
    // the ICO referenced by bundle.icon. Track the ICO itself so Cargo does not
    // reuse a stale executable icon when only the artwork changes.
    println!("cargo:rerun-if-changed=icons/icon.ico");
    tauri_build::build()
}
