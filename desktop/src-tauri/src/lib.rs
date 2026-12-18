//! RVLT Flow desktop shell.
//!
//! The window loads the live site (remote URL mode, docs/designs/native-app.md §3),
//! so every web deploy reaches the app at once. The shell only adds what a
//! browser can't do, and the web app reaches it through `src/lib/native/`.
//!
//! Security rules (spec: "RVLT Flow desktop app spec", Shell choice / Security):
//! - Only the app's own origin may call native commands (capabilities/flow.json).
//! - The main window never shows another site: other links open in the system browser.

mod nav;

use serde::Serialize;
use tauri::{Manager, WebviewUrl, WebviewWindowBuilder};
use tauri_plugin_opener::OpenerExt;
use url::Url;

/// The production site. Release builds load nothing else.
pub const PROD_ORIGIN: &str = "https://flow.rvlt.app";

/// What the shell tells the web app about itself. Read on the web side by
/// `src/lib/native/platform.ts`; keep the two in step.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct ShellInfo {
    pub platform: &'static str,
    pub version: String,
    /// Capability keys this build implements (`print.label`, …). Empty in 0.1:
    /// the web app treats every capability as unavailable and keeps its browser path.
    pub capabilities: Vec<&'static str>,
}

pub fn platform_name() -> &'static str {
    if cfg!(target_os = "macos") {
        "macos-shell"
    } else if cfg!(target_os = "windows") {
        "windows-shell"
    } else {
        // Linux builds are for development only; the web app treats this like a browser.
        "linux-shell"
    }
}

pub fn build_shell_info(version: &str) -> ShellInfo {
    ShellInfo { platform: platform_name(), version: version.to_string(), capabilities: Vec::new() }
}

/// The script that runs before the page's own scripts, on every page load in the main window.
pub fn init_script(info: &ShellInfo) -> String {
    let json = serde_json::to_string(info).expect("shell info serialises");
    format!(
        "Object.defineProperty(window,'__RVLT_SHELL__',{{value:Object.freeze({json}),writable:false,configurable:false}});"
    )
}

/// The site the window loads. Debug builds may point at a dev server with
/// `RVLT_FLOW_URL`; release builds always load production.
fn app_url() -> Url {
    if cfg!(debug_assertions) {
        let dev = std::env::var("RVLT_FLOW_URL").unwrap_or_else(|_| "http://localhost:3000".into());
        Url::parse(&dev).expect("RVLT_FLOW_URL must be a full URL, like http://localhost:3000")
    } else {
        Url::parse(PROD_ORIGIN).expect("production origin parses")
    }
}

#[tauri::command]
fn shell_info(app: tauri::AppHandle) -> ShellInfo {
    build_shell_info(&app.package_info().version.to_string())
}

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![shell_info])
        .setup(|app| {
            let url = app_url();
            let info = build_shell_info(&app.package_info().version.to_string());

            if cfg!(debug_assertions) && url.origin() != Url::parse(PROD_ORIGIN)?.origin() {
                // Dev builds also let the dev server call the commands. Release builds never add this.
                app.add_capability(nav::dev_capability(&url))?;
            }

            let handle = app.handle().clone();
            let home = url.clone();
            WebviewWindowBuilder::new(app, "main", WebviewUrl::External(url))
                .title("RVLT Flow")
                .inner_size(1440.0, 900.0)
                .min_inner_size(1024.0, 640.0)
                .initialization_script(init_script(&info))
                .on_navigation(move |target| match nav::decide(&home, target) {
                    nav::Decision::Stay => true,
                    nav::Decision::OpenOutside => {
                        let _ = handle.opener().open_url(target.as_str(), None::<&str>);
                        false
                    }
                    nav::Decision::Block => false,
                })
                .build()?;
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running RVLT Flow");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn init_script_freezes_the_shell_info() {
        let s = init_script(&ShellInfo { platform: "macos-shell", version: "0.1.0".into(), capabilities: vec![] });
        assert!(s.contains("\"platform\":\"macos-shell\""));
        assert!(s.contains("\"version\":\"0.1.0\""));
        assert!(s.contains("\"capabilities\":[]"));
        assert!(s.contains("Object.freeze"));
        assert!(s.contains("writable:false"));
    }

    #[test]
    fn release_builds_load_production() {
        assert_eq!(Url::parse(PROD_ORIGIN).unwrap().host_str(), Some("flow.rvlt.app"));
    }
}
