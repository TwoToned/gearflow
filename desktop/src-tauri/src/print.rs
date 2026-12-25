//! Direct label printing (`print.label`), built only with `--features label-printing`.
//!
//! Spec rules (Feature: direct label printing / Security):
//! - The page sends a printer id from this computer's saved list and the label bytes.
//!   It never sends a host, port or path, so a compromised page can't probe the network.
//! - A network printer is added only after the person confirms a native dialog, and only
//!   on a private IPv4 address and the raw printing port 9100.
//! - Printer settings live on this computer (app config dir), not on the server.
//!
//! NOT TESTED ON A PRINTER YET: no label printer has been bought. Keep the feature off
//! in release builds until the phase 2 spike prints a real label on a Mac and a Windows PC.

use serde::{Deserialize, Serialize};
use std::io::{Read, Write};
use std::net::{Ipv4Addr, SocketAddr, SocketAddrV4, TcpStream};
use std::path::PathBuf;
use std::sync::Mutex;
use std::time::Duration;
use tauri::{AppHandle, Manager, Runtime, State};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons};

pub const RAW_PORT: u16 = 9100;
const MAX_JOB_BYTES: usize = 512 * 1024;
const IO_TIMEOUT: Duration = Duration::from_secs(5);

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum Transport {
    Network { ip: Ipv4Addr },
    Queue { queue: String },
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct Printer {
    pub id: String,
    pub name: String,
    pub transport: Transport,
}

/// What the page sees: no addresses.
#[derive(Debug, Serialize, PartialEq, Eq)]
pub struct PrinterView {
    id: String,
    name: String,
    transport: &'static str,
}

impl From<&Printer> for PrinterView {
    fn from(p: &Printer) -> Self {
        let transport = match p.transport {
            Transport::Network { .. } => "network",
            Transport::Queue { .. } => "queue",
        };
        PrinterView { id: p.id.clone(), name: p.name.clone(), transport }
    }
}

#[derive(Default)]
pub struct Printers(pub Mutex<Vec<Printer>>);

fn store_path<R: Runtime>(app: &AppHandle<R>) -> Result<PathBuf, String> {
    let dir = app.path().app_config_dir().map_err(|e| e.to_string())?;
    Ok(dir.join("printers.json"))
}

pub fn load<R: Runtime>(app: &AppHandle<R>) -> Vec<Printer> {
    store_path(app)
        .ok()
        .and_then(|p| std::fs::read(p).ok())
        .and_then(|b| serde_json::from_slice(&b).ok())
        .unwrap_or_default()
}

fn save<R: Runtime>(app: &AppHandle<R>, list: &[Printer]) -> Result<(), String> {
    let path = store_path(app)?;
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    std::fs::write(path, serde_json::to_vec_pretty(list).map_err(|e| e.to_string())?).map_err(|e| e.to_string())
}

/// Only addresses on the person's own network: 10/8, 172.16/12, 192.168/16.
pub fn allowed_printer_ip(ip: Ipv4Addr) -> bool {
    ip.is_private()
}

/// A ZPL job: starts with ^XA, ends with ^XZ, within the size cap.
pub fn valid_zpl(zpl: &str) -> Result<(), String> {
    let t = zpl.trim();
    if t.is_empty() || t.len() > MAX_JOB_BYTES {
        return Err("That label job is empty or too large.".into());
    }
    if !t.starts_with("^XA") || !t.ends_with("^XZ") {
        return Err("That isn't a ZPL label job.".into());
    }
    Ok(())
}

pub fn clean_name(name: &str) -> Result<String, String> {
    let n: String = name.chars().filter(|c| !c.is_control()).collect::<String>().trim().to_string();
    if n.is_empty() || n.chars().count() > 60 {
        return Err("Give the printer a name of up to 60 characters.".into());
    }
    Ok(n)
}

fn new_id() -> String {
    use std::time::{SystemTime, UNIX_EPOCH};
    let nanos = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0);
    format!("p{nanos:x}")
}

/// Zebra `~HS` host status: the reason a printer can't print, or None when it's ready.
pub fn status_problem(reply: &str) -> Option<&'static str> {
    let lines: Vec<Vec<&str>> = reply
        .split(['\u{2}', '\u{3}', '\r', '\n'])
        .map(str::trim)
        .filter(|l| !l.is_empty())
        .map(|l| l.split(',').collect())
        .collect();
    let flag = |line: usize, field: usize| lines.get(line).and_then(|l| l.get(field)).map(|v| v.trim() == "1");
    if flag(0, 1) == Some(true) {
        return Some("out of labels");
    }
    if flag(1, 2) == Some(true) {
        return Some("print head open");
    }
    if flag(1, 3) == Some(true) {
        return Some("out of ribbon");
    }
    if flag(0, 2) == Some(true) {
        return Some("paused");
    }
    None
}

fn send_network(ip: Ipv4Addr, zpl: &str) -> Result<(), String> {
    let addr = SocketAddr::V4(SocketAddrV4::new(ip, RAW_PORT));
    let offline = |_| "offline or not reachable".to_string();
    // Ask for status first, so a paused or empty printer is named before the job goes nowhere.
    let mut probe = TcpStream::connect_timeout(&addr, IO_TIMEOUT).map_err(offline)?;
    probe.set_read_timeout(Some(IO_TIMEOUT)).ok();
    probe.write_all(b"~HS").map_err(offline)?;
    let mut buf = [0u8; 256];
    let n = probe.read(&mut buf).unwrap_or(0);
    if let Some(problem) = status_problem(&String::from_utf8_lossy(&buf[..n])) {
        return Err(problem.to_string());
    }
    drop(probe);
    let mut job = TcpStream::connect_timeout(&addr, IO_TIMEOUT).map_err(offline)?;
    job.set_write_timeout(Some(IO_TIMEOUT)).ok();
    job.write_all(zpl.as_bytes()).map_err(offline)?;
    job.flush().map_err(offline)
}

#[cfg(unix)]
fn os_queues() -> Vec<String> {
    let out = std::process::Command::new("lpstat").arg("-e").output();
    out.map(|o| String::from_utf8_lossy(&o.stdout).lines().map(|l| l.trim().to_string()).filter(|l| !l.is_empty()).collect())
        .unwrap_or_default()
}

#[cfg(windows)]
fn os_queues() -> Vec<String> {
    // TODO(phase 2 spike): list queues through winspool EnumPrinters.
    Vec::new()
}

#[cfg(unix)]
fn send_queue(queue: &str, zpl: &str) -> Result<(), String> {
    use std::process::{Command, Stdio};
    let mut child = Command::new("lp")
        .args(["-d", queue, "-o", "raw"])
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .spawn()
        .map_err(|e| format!("couldn't reach the print queue ({e})"))?;
    child.stdin.take().ok_or("couldn't reach the print queue")?.write_all(zpl.as_bytes()).map_err(|e| e.to_string())?;
    let status = child.wait().map_err(|e| e.to_string())?;
    if status.success() { Ok(()) } else { Err("the print queue refused the job".into()) }
}

#[cfg(windows)]
fn send_queue(_queue: &str, _zpl: &str) -> Result<(), String> {
    // TODO(phase 2 spike): winspool OpenPrinter / StartDocPrinter (RAW) / WritePrinter.
    Err("printing to a Windows print queue isn't built yet; use a network printer".into())
}

#[tauri::command]
pub fn list_printers(state: State<'_, Printers>) -> Vec<PrinterView> {
    state.0.lock().map(|l| l.iter().map(PrinterView::from).collect()).unwrap_or_default()
}

#[tauri::command]
pub fn list_print_queues() -> Vec<String> {
    os_queues()
}

#[tauri::command]
pub async fn add_network_printer<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, Printers>,
    name: String,
    ip: String,
) -> Result<PrinterView, String> {
    let name = clean_name(&name)?;
    let ip: Ipv4Addr = ip.trim().parse().map_err(|_| "That isn't an IPv4 address.".to_string())?;
    if !allowed_printer_ip(ip) {
        return Err("Only printers on your own network can be added.".into());
    }
    let ok = app
        .dialog()
        .message(format!("Add “{name}” at {ip} as a label printer on this computer?\n\nOnly add printers you know."))
        .title("Add label printer")
        .buttons(MessageDialogButtons::OkCancelCustom("Add printer".into(), "Cancel".into()))
        .blocking_show();
    if !ok {
        return Err("Not added.".into());
    }
    let printer = Printer { id: new_id(), name, transport: Transport::Network { ip } };
    let mut list = state.0.lock().map_err(|e| e.to_string())?;
    list.push(printer.clone());
    save(&app, &list)?;
    Ok(PrinterView::from(&printer))
}

#[tauri::command]
pub fn add_queue_printer<R: Runtime>(app: AppHandle<R>, state: State<'_, Printers>, queue: String) -> Result<PrinterView, String> {
    if !os_queues().iter().any(|q| q == &queue) {
        return Err("That print queue isn't on this computer.".into());
    }
    let printer = Printer { id: new_id(), name: clean_name(&queue)?, transport: Transport::Queue { queue } };
    let mut list = state.0.lock().map_err(|e| e.to_string())?;
    list.push(printer.clone());
    save(&app, &list)?;
    Ok(PrinterView::from(&printer))
}

#[tauri::command]
pub fn remove_printer<R: Runtime>(app: AppHandle<R>, state: State<'_, Printers>, printer_id: String) -> Result<(), String> {
    let mut list = state.0.lock().map_err(|e| e.to_string())?;
    list.retain(|p| p.id != printer_id);
    save(&app, &list)
}

#[tauri::command]
pub async fn print_label(state: State<'_, Printers>, printer_id: String, zpl: String) -> Result<(), String> {
    valid_zpl(&zpl)?;
    let printer = state
        .0
        .lock()
        .map_err(|e| e.to_string())?
        .iter()
        .find(|p| p.id == printer_id)
        .cloned()
        .ok_or("That printer isn't set up on this computer.")?;
    let name = printer.name.clone();
    let result = tauri::async_runtime::spawn_blocking(move || match printer.transport {
        Transport::Network { ip } => send_network(ip, &zpl),
        Transport::Queue { queue } => send_queue(&queue, &zpl),
    })
    .await
    .map_err(|e| e.to_string())?;
    result.map_err(|reason| format!("{name}: {reason}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_private_ipv4_printers() {
        assert!(allowed_printer_ip("192.168.1.50".parse().unwrap()));
        assert!(allowed_printer_ip("10.0.0.9".parse().unwrap()));
        assert!(allowed_printer_ip("172.16.4.2".parse().unwrap()));
        assert!(!allowed_printer_ip("8.8.8.8".parse().unwrap()));
        assert!(!allowed_printer_ip("127.0.0.1".parse().unwrap()));
        assert!(!allowed_printer_ip("169.254.169.254".parse().unwrap()));
        assert!(!allowed_printer_ip("172.32.0.1".parse().unwrap()));
    }

    #[test]
    fn zpl_jobs_only() {
        assert!(valid_zpl("^XA^FDHi^FS^XZ").is_ok());
        assert!(valid_zpl("  ^XA^XZ\n").is_ok());
        assert!(valid_zpl("").is_err());
        assert!(valid_zpl("GET / HTTP/1.1\r\n").is_err());
        assert!(valid_zpl("^XA no end").is_err());
        assert!(valid_zpl(&format!("^XA{}^XZ", "x".repeat(MAX_JOB_BYTES))).is_err());
    }

    #[test]
    fn printer_names() {
        assert_eq!(clean_name("  Zebra ZD421\n").unwrap(), "Zebra ZD421");
        assert!(clean_name("   ").is_err());
        assert!(clean_name(&"z".repeat(61)).is_err());
    }

    #[test]
    fn the_page_never_sees_addresses() {
        let p = Printer { id: "p1".into(), name: "Zebra".into(), transport: Transport::Network { ip: "192.168.1.5".parse().unwrap() } };
        let json = serde_json::to_string(&PrinterView::from(&p)).unwrap();
        assert_eq!(json, r#"{"id":"p1","name":"Zebra","transport":"network"}"#);
    }

    #[test]
    fn zebra_status() {
        let ready = "\u{2}030,0,0,1245,000,0,0,0,000,0,0,0\u{3}\r\n\u{2}000,0,0,0,0,2,4,0,00000000,1,000\u{3}\r\n\u{2}1234,0\u{3}\r\n";
        assert_eq!(status_problem(ready), None);
        let empty = "\u{2}030,1,0,1245,000,0,0,0,000,0,0,0\u{3}\r\n\u{2}000,0,0,0,0,2,4,0,00000000,1,000\u{3}\r\n";
        assert_eq!(status_problem(empty), Some("out of labels"));
        let paused = "\u{2}030,0,1,1245,000,0,0,0,000,0,0,0\u{3}\r\n\u{2}000,0,0,0,0,2,4,0,00000000,1,000\u{3}\r\n";
        assert_eq!(status_problem(paused), Some("paused"));
        let head = "\u{2}030,0,0,1245,000,0,0,0,000,0,0,0\u{3}\r\n\u{2}000,0,1,0,0,2,4,0,00000000,1,000\u{3}\r\n";
        assert_eq!(status_problem(head), Some("print head open"));
        assert_eq!(status_problem(""), None);
    }
}
