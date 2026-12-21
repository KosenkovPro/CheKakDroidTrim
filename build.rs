fn main() {
    println!("cargo:rustc-check-cfg=cfg(trim_coverage)");
    tauri_build::build()
}
