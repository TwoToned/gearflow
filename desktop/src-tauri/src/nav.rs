//! Where a link in the main window may go.

use tauri::ipc::CapabilityBuilder;
use url::Url;

#[derive(Debug, PartialEq, Eq)]
pub enum Decision {
    /// Same site as the app: load it in the window.
    Stay,
    /// Another web page, mail or phone link: hand it to the system.
    OpenOutside,
    /// Anything else (file:, javascript:, custom schemes): ignore it.
    Block,
}

pub fn decide(home: &Url, target: &Url) -> Decision {
    if target.origin() == home.origin() {
        return Decision::Stay;
    }
    match target.scheme() {
        "https" | "http" | "mailto" | "tel" => Decision::OpenOutside,
        _ => Decision::Block,
    }
}

/// Debug builds only: the same commands as capabilities/flow.json, for a dev server origin.
pub fn dev_capability(dev: &Url) -> CapabilityBuilder {
    let origin = dev.origin().ascii_serialization();
    let mut cap = CapabilityBuilder::new("flow-dev").window("main").remote(format!("{origin}/*")).permission("allow-shell-info");
    if cfg!(feature = "label-printing") {
        for p in [
            "allow-list-printers",
            "allow-list-print-queues",
            "allow-add-network-printer",
            "allow-add-queue-printer",
            "allow-remove-printer",
            "allow-print-label",
        ] {
            cap = cap.permission(p);
        }
    }
    cap
}

#[cfg(test)]
mod tests {
    use super::*;

    fn u(s: &str) -> Url {
        Url::parse(s).unwrap()
    }

    #[test]
    fn the_app_stays_in_the_window() {
        let home = u("https://flow.rvlt.app");
        assert_eq!(decide(&home, &u("https://flow.rvlt.app/warehouse/jobs?x=1")), Decision::Stay);
    }

    #[test]
    fn look_alike_hosts_open_outside() {
        let home = u("https://flow.rvlt.app");
        assert_eq!(decide(&home, &u("https://flow.rvlt.app.evil.test/")), Decision::OpenOutside);
        assert_eq!(decide(&home, &u("http://flow.rvlt.app/")), Decision::OpenOutside);
        assert_eq!(decide(&home, &u("https://docs.rvlt.app/")), Decision::OpenOutside);
    }

    #[test]
    fn mail_and_phone_links_open_outside() {
        let home = u("https://flow.rvlt.app");
        assert_eq!(decide(&home, &u("mailto:a@example.com")), Decision::OpenOutside);
        assert_eq!(decide(&home, &u("tel:+61200000000")), Decision::OpenOutside);
    }

    #[test]
    fn other_schemes_are_blocked() {
        let home = u("https://flow.rvlt.app");
        assert_eq!(decide(&home, &u("file:///etc/passwd")), Decision::Block);
        assert_eq!(decide(&home, &u("javascript:alert(1)")), Decision::Block);
        assert_eq!(decide(&home, &u("smb://server/share")), Decision::Block);
    }

    #[test]
    fn a_dev_server_port_is_its_own_origin() {
        let home = u("http://localhost:3000");
        assert_eq!(decide(&home, &u("http://localhost:3000/login")), Decision::Stay);
        assert_eq!(decide(&home, &u("http://localhost:3001/")), Decision::OpenOutside);
    }
}
