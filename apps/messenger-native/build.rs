fn main() {
    println!("cargo:rerun-if-changed=assets/icon.ico");
    // Explorer, the taskbar and the Start menu show the icon that the program file carries.
    #[cfg(windows)]
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("windows") {
        let mut resource = winresource::WindowsResource::new();
        resource
            .set_icon("assets/icon.ico")
            .set("ProductName", "DayFlow Messenger")
            .set("FileDescription", "DayFlow Messenger");
        resource.compile().expect("the program's icon");
    }
    // libwebrtc's Linux screencast portal calls GIO directly.
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("linux") {
        for lib in ["gio-2.0", "gobject-2.0", "glib-2.0"] {
            println!("cargo:rustc-link-arg=-l{lib}");
        }
    }
}
