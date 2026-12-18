fn main() {
    // Usage statistics endpoint (see src/telemetry.rs): from the environment
    // (CI secret) or the git-ignored telemetry.local file. Never commit it.
    println!("cargo:rerun-if-env-changed=QUBIT_TELEMETRY_URL");
    if std::path::Path::new("telemetry.local").exists() {
        println!("cargo:rerun-if-changed=telemetry.local");
    } else {
        // Notice when the file is created.
        println!("cargo:rerun-if-changed=.");
    }
    if std::env::var_os("QUBIT_TELEMETRY_URL").is_none() {
        if let Ok(text) = std::fs::read_to_string("telemetry.local") {
            if let Some(url) = text
                .lines()
                .map(str::trim)
                .find(|l| l.starts_with("postgres://") || l.starts_with("postgresql://"))
            {
                println!("cargo:rustc-env=QUBIT_TELEMETRY_URL={url}");
            }
        }
    }
    tauri_build::build()
}
