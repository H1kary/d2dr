fn main() {
    // App commands are allowed only where capabilities/default.json lists them.
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(tauri_build::AppManifest::new().commands(&[
        "gsi_start",
        "gsi_stop",
        "gsi_install",
        "capture_top",
        "diag_save",
    ])))
    .expect("failed to run tauri-build");
}
