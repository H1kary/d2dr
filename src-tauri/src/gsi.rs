//! Dota 2 Game State Integration: a local HTTP receiver the game POSTs its state to, and the config file that
//! tells the game where to send it. In normal matches GSI only reports the phase, our team and our own hero;
//! the picks themselves are read from the screen (see capture.rs).

use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::thread::JoinHandle;
use std::time::{Duration, Instant};

use serde::Serialize;
use serde_json::Value;
use tauri::{AppHandle, Emitter};

pub const PORT: u16 = 47217;
const MAX_BODY: usize = 1 << 20;
const MAX_HEAD: usize = 8 << 10;
/// A whole request must arrive within this time, so a stalled client can't hold the receiver.
const REQUEST_DEADLINE: Duration = Duration::from_secs(3);
const ACCEPT_POLL: Duration = Duration::from_millis(100);
const CFG_NAME: &str = "gamestate_integration_d2dr.cfg";

#[derive(Default)]
pub struct Gsi {
    running: Mutex<Option<Running>>,
    /// Last accepted payload without its auth block and player identity, for diagnostics.
    pub last: Arc<Mutex<Option<Value>>>,
}

struct Running {
    token: String,
    stop: Arc<AtomicBool>,
    thread: JoinHandle<()>,
}

impl Running {
    fn stop(self) {
        self.stop.store(true, Ordering::Relaxed);
        let _ = self.thread.join();
    }
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct GsiEvent {
    match_id: Option<String>,
    game_state: Option<String>,
    team: Option<String>,
    team_slot: Option<i64>,
    hero_id: Option<i64>,
}

fn str_at(v: &Value, a: &str, b: &str) -> Option<String> {
    v.get(a)?.get(b)?.as_str().map(str::to_owned)
}

fn int_at(v: &Value, a: &str, b: &str) -> Option<i64> {
    let x = v.get(a)?.get(b)?;
    x.as_i64().or_else(|| x.as_str()?.parse().ok())
}

/// What the request head allows us to read next: the body length.
#[derive(Debug, PartialEq)]
enum Head {
    /// Body length, and whether the client waits for "100 Continue" before sending it.
    Body(usize, bool),
    Reject,
}

/// Accepts only what Dota sends: a POST to our own host with a known, small body. Browsers always add Origin, so
/// pages can't reach the receiver; chunked bodies and missing lengths are refused before anything is read.
fn parse_head(head: &str) -> Head {
    let mut lines = head.split("\r\n");
    if !lines.next().is_some_and(|l| l.starts_with("POST ")) {
        return Head::Reject;
    }
    let mut length = None;
    let mut expect = false;
    for line in lines {
        let Some((name, value)) = line.split_once(':') else { continue };
        let value = value.trim();
        match name.trim().to_ascii_lowercase().as_str() {
            "content-length" => length = value.parse::<usize>().ok(),
            "transfer-encoding" | "origin" => return Head::Reject,
            "expect" => expect = value.eq_ignore_ascii_case("100-continue"),
            "host" if value != format!("127.0.0.1:{PORT}") && value != format!("localhost:{PORT}") => return Head::Reject,
            _ => {}
        }
    }
    match length {
        Some(n) if n <= MAX_BODY => Head::Body(n, expect),
        _ => Head::Reject,
    }
}

/// Reads one request; Ok(body) only for an acceptable one. Every read is bounded by the request deadline.
fn read_request(stream: &mut TcpStream) -> std::io::Result<Option<Vec<u8>>> {
    let deadline = Instant::now() + REQUEST_DEADLINE;
    let mut buf = Vec::with_capacity(4096);
    let mut chunk = [0u8; 4096];
    let read = |stream: &mut TcpStream, chunk: &mut [u8]| -> std::io::Result<usize> {
        let left = deadline.saturating_duration_since(Instant::now());
        if left.is_zero() {
            return Err(std::io::ErrorKind::TimedOut.into());
        }
        stream.set_read_timeout(Some(left))?;
        stream.read(chunk)
    };
    let head_end = loop {
        if let Some(i) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
            break i;
        }
        if buf.len() > MAX_HEAD {
            return Ok(None);
        }
        let n = read(stream, &mut chunk)?;
        if n == 0 {
            return Ok(None);
        }
        buf.extend_from_slice(&chunk[..n]);
    };
    let Head::Body(len, expect) = parse_head(&String::from_utf8_lossy(&buf[..head_end])) else { return Ok(None) };
    let mut body = buf.split_off(head_end + 4);
    if expect && body.len() < len {
        stream.set_write_timeout(Some(REQUEST_DEADLINE))?;
        stream.write_all(b"HTTP/1.1 100 Continue\r\n\r\n")?;
    }
    while body.len() < len {
        let n = read(stream, &mut chunk)?;
        if n == 0 {
            return Ok(None);
        }
        body.extend_from_slice(&chunk[..n]);
    }
    body.truncate(len);
    Ok(Some(body))
}

fn handle(mut stream: TcpStream, expected: &str, last: &Mutex<Option<Value>>, app: &AppHandle) {
    let body = read_request(&mut stream);
    let _ = stream.set_write_timeout(Some(REQUEST_DEADLINE));
    let _ = stream.write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
    let Ok(Some(body)) = body else { return };
    let Ok(mut v) = serde_json::from_slice::<Value>(&body) else { return };
    if v.pointer("/auth/token").and_then(Value::as_str) != Some(expected) {
        return;
    }
    if let Some(o) = v.as_object_mut() {
        o.remove("auth");
    }
    let event = GsiEvent {
        match_id: str_at(&v, "map", "matchid"),
        game_state: str_at(&v, "map", "game_state"),
        team: str_at(&v, "player", "team_name"),
        team_slot: int_at(&v, "player", "team_slot"),
        hero_id: int_at(&v, "hero", "id"),
    };
    *last.lock().unwrap() = Some(for_diagnostics(&v));
    let _ = app.emit("gsi", event);
}

/// Diagnostics may be shared: keep the game state the app reads, not who the players are.
fn for_diagnostics(v: &Value) -> Value {
    let pick = |block: &str, keys: &[&str]| {
        let src = v.get(block).and_then(Value::as_object);
        let kept: serde_json::Map<String, Value> =
            keys.iter().filter_map(|k| Some((k.to_string(), src?.get(*k)?.clone()))).collect();
        (block.to_string(), Value::Object(kept))
    };
    Value::Object(
        [
            pick("provider", &["name", "appid", "version"]),
            pick("map", &["matchid", "game_state", "clock_time", "customgamename"]),
            pick("player", &["team_name", "team_slot", "player_slot", "activity"]),
            pick("hero", &["id", "name"]),
        ]
        .into_iter()
        .collect(),
    )
}

impl Gsi {
    pub fn start(&self, app: AppHandle, token: String) -> Result<(), String> {
        let previous = {
            let mut guard = self.running.lock().unwrap();
            if guard.as_ref().is_some_and(|r| r.token == token && !r.thread.is_finished()) {
                return Ok(());
            }
            guard.take()
        };
        if let Some(r) = previous {
            r.stop();
        }
        let listener = TcpListener::bind(("127.0.0.1", PORT)).map_err(|e| format!("не удалось открыть порт {PORT}: {e}"))?;
        listener.set_nonblocking(true).map_err(|e| e.to_string())?;
        let stop = Arc::new(AtomicBool::new(false));
        let (flag, last, expected) = (stop.clone(), self.last.clone(), token.clone());
        // Dota posts one update at a time, so requests are served one by one on this thread.
        let thread = std::thread::spawn(move || {
            while !flag.load(Ordering::Relaxed) {
                match listener.accept() {
                    Ok((stream, _)) => {
                        if stream.set_nonblocking(false).is_ok() {
                            handle(stream, &expected, &last, &app);
                        }
                    }
                    Err(_) => std::thread::sleep(ACCEPT_POLL),
                }
            }
        });
        let mut guard = self.running.lock().unwrap();
        let replaced = guard.replace(Running { token, stop, thread });
        drop(guard);
        if let Some(r) = replaced {
            r.stop();
        }
        Ok(())
    }

    pub fn stop(&self) {
        let running = self.running.lock().unwrap().take();
        if let Some(r) = running {
            r.stop();
        }
    }
}

fn config(token: &str) -> String {
    format!(
        "\"d2dr\"\n{{\n  \"uri\" \"http://127.0.0.1:{PORT}/\"\n  \"timeout\" \"5.0\"\n  \"buffer\" \"0.1\"\n  \"throttle\" \"0.5\"\n  \"heartbeat\" \"10.0\"\n  \"data\"\n  {{\n    \"provider\" \"1\"\n    \"map\" \"1\"\n    \"player\" \"1\"\n    \"hero\" \"1\"\n  }}\n  \"auth\"\n  {{\n    \"token\" \"{token}\"\n  }}\n}}\n"
    )
}

/// Steam library folders listed in steamapps/libraryfolders.vdf, plus Steam's own folder.
fn libraries(steam: &Path) -> Vec<PathBuf> {
    let mut out = vec![steam.to_path_buf()];
    let vdf = std::fs::read_to_string(steam.join("steamapps").join("libraryfolders.vdf")).unwrap_or_default();
    for line in vdf.lines() {
        let line = line.trim();
        if let Some(rest) = line.strip_prefix("\"path\"") {
            let path = rest.trim().trim_matches('"').replace("\\\\", "\\");
            if !path.is_empty() {
                out.push(PathBuf::from(path));
            }
        }
    }
    out
}

#[cfg(windows)]
fn steam_roots() -> Vec<PathBuf> {
    use winreg::enums::{HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE};
    use winreg::RegKey;
    let mut out = Vec::new();
    if let Ok(k) = RegKey::predef(HKEY_CURRENT_USER).open_subkey("Software\\Valve\\Steam") {
        if let Ok(p) = k.get_value::<String, _>("SteamPath") {
            out.push(PathBuf::from(p.replace('/', "\\")));
        }
    }
    if let Ok(k) = RegKey::predef(HKEY_LOCAL_MACHINE).open_subkey("SOFTWARE\\WOW6432Node\\Valve\\Steam") {
        if let Ok(p) = k.get_value::<String, _>("InstallPath") {
            out.push(PathBuf::from(p));
        }
    }
    out
}

#[cfg(not(windows))]
fn steam_roots() -> Vec<PathBuf> {
    Vec::new()
}

/// Writes the GSI config into the Dota 2 folder and returns its path.
pub fn install(token: &str) -> Result<String, String> {
    let dota = steam_roots()
        .iter()
        .flat_map(|root| libraries(root))
        .map(|lib| lib.join("steamapps").join("common").join("dota 2 beta").join("game").join("dota"))
        .find(|p| p.is_dir())
        .ok_or("Папка Dota 2 не найдена: проверьте, что игра установлена через Steam")?;
    let dir = dota.join("cfg").join("gamestate_integration");
    std::fs::create_dir_all(&dir).map_err(|e| format!("не удалось создать {}: {e}", dir.display()))?;
    let file = dir.join(CFG_NAME);
    std::fs::write(&file, config(token)).map_err(|e| format!("не удалось записать {}: {e}", file.display()))?;
    Ok(file.display().to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_library_paths() {
        let dir = std::env::temp_dir().join("d2dr-gsi-test");
        std::fs::create_dir_all(dir.join("steamapps")).unwrap();
        std::fs::write(
            dir.join("steamapps").join("libraryfolders.vdf"),
            "\"libraryfolders\"\n{\n\t\"0\"\n\t{\n\t\t\"path\"\t\t\"D:\\\\SteamLibrary\"\n\t}\n}\n",
        )
        .unwrap();
        assert_eq!(libraries(&dir), vec![dir.clone(), PathBuf::from("D:\\SteamLibrary")]);
    }

    #[test]
    fn accepts_only_what_dota_sends() {
        let ok = format!("POST / HTTP/1.1\r\nHost: 127.0.0.1:{PORT}\r\nContent-Type: application/json\r\nContent-Length: 42");
        assert_eq!(parse_head(&ok), Head::Body(42, false));
        assert_eq!(parse_head(&format!("{ok}\r\nexpect: 100-Continue")), Head::Body(42, true));
        assert_eq!(parse_head(&format!("{ok}\r\nOrigin: https://example.com")), Head::Reject);
        assert_eq!(parse_head(&format!("{ok}\r\nTransfer-Encoding: chunked")), Head::Reject);
        assert_eq!(parse_head(&ok.replace("127.0.0.1", "evil.example")), Head::Reject);
        assert_eq!(parse_head(&ok.replace("POST", "GET")), Head::Reject);
        assert_eq!(parse_head(&ok.replace("42", "18446744073709551615")), Head::Reject);
        assert_eq!(parse_head(&ok.replace("42", &(MAX_BODY + 1).to_string())), Head::Reject);
        assert_eq!(parse_head(&format!("POST / HTTP/1.1\r\nHost: 127.0.0.1:{PORT}")), Head::Reject);
    }

    /// Sends `raw` to read_request over a real loopback connection; `stall` keeps the client connection open.
    fn serve(raw: &'static [u8], stall: bool) -> (std::io::Result<Option<Vec<u8>>>, Duration) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let client = std::thread::spawn(move || {
            let mut c = TcpStream::connect(addr).unwrap();
            c.write_all(raw).unwrap();
            if stall {
                std::thread::sleep(REQUEST_DEADLINE + Duration::from_secs(1));
            }
        });
        let (mut stream, _) = listener.accept().unwrap();
        let started = Instant::now();
        let result = read_request(&mut stream);
        let took = started.elapsed();
        drop(stream);
        client.join().unwrap();
        (result, took)
    }

    #[test]
    fn reads_a_body_and_refuses_huge_or_stalled_requests() {
        let (ok, _) = serve(b"POST / HTTP/1.1\r\nContent-Length: 4\r\n\r\n{}{}", false);
        assert_eq!(ok.unwrap(), Some(b"{}{}".to_vec()));
        // A huge declared length is refused from the head, without reading or allocating.
        let (huge, took) = serve(b"POST / HTTP/1.1\r\nContent-Length: 18446744073709551615\r\n\r\n", true);
        assert_eq!(huge.unwrap(), None);
        assert!(took < Duration::from_secs(1));
        // A client that stops sending is let go at the deadline.
        let (stalled, took) = serve(b"POST / HTTP/1.1\r\nContent-Length: 100\r\n\r\n{", true);
        assert!(stalled.is_err());
        assert!(took <= REQUEST_DEADLINE + Duration::from_millis(500));
    }

    #[test]
    fn diagnostics_keep_state_but_not_identity() {
        let v: Value = serde_json::from_str(
            r#"{"map":{"matchid":"1","game_state":"S"},"player":{"steamid":"7656","name":"me","team_name":"dire",
            "team2":{"player0":{"steamid":"1"}}},"hero":{"id":25},"auth":{"token":"x"}}"#,
        )
        .unwrap();
        let d = for_diagnostics(&v);
        assert_eq!(d.pointer("/player/team_name"), Some(&Value::from("dire")));
        assert_eq!(d.pointer("/hero/id"), Some(&Value::from(25)));
        let text = d.to_string();
        assert!(!text.contains("7656") && !text.contains("\"me\"") && !text.contains("team2") && !text.contains("auth"));
    }

    #[test]
    fn config_carries_port_and_token() {
        let c = config("abc");
        assert!(c.contains(&format!("http://127.0.0.1:{PORT}/")));
        assert!(c.contains("\"token\" \"abc\""));
    }
}
