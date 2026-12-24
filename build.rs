fn main() {
    println!("cargo:rustc-check-cfg=cfg(trim_coverage)");
    if std::env::var("CARGO_CFG_TARGET_ENV").as_deref() == Ok("msvc")
        && std::env::var("PROFILE").as_deref() == Ok("release")
    {
        println!("cargo:rustc-link-arg-bin=CheKakDroidTrim=/Brepro");
    }
    tauri_build::build()
}
