mod capture;
mod gsi;

use std::io::BufWriter;
use std::time::{SystemTime, UNIX_EPOCH};

use tauri::{AppHandle, Manager, State};

use capture::Capture;
use gsi::Gsi;

/// The token goes into the game's config file as is: only 32 hex digits, as the app generates them.
fn check_token(token: &str) -> Result<(), String> {
    if token.len() == 32 && token.bytes().all(|b| b.is_ascii_hexdigit()) {
        Ok(())
    } else {
        Err("неверный токен GSI".into())
    }
}

#[tauri::command]
async fn gsi_start(app: AppHandle, gsi: State<'_, Gsi>, token: String) -> Result<(), String> {
    check_token(&token)?;
    gsi.start(app, token)
}

#[tauri::command]
async fn gsi_stop(gsi: State<'_, Gsi>) -> Result<(), String> {
    gsi.stop();
    Ok(())
}

#[tauri::command]
async fn gsi_install(token: String) -> Result<String, String> {
    check_token(&token)?;
    gsi::install(&token)
}

#[tauri::command]
async fn capture_top(capture: State<'_, Capture>) -> Result<tauri::ipc::Response, String> {
    capture.grab().map(tauri::ipc::Response::new)
}

fn write_png(path: &std::path::Path, payload: &[u8]) -> Result<(), String> {
    let w = u32::from_le_bytes(payload[0..4].try_into().unwrap());
    let h = u32::from_le_bytes(payload[4..8].try_into().unwrap());
    let file = std::fs::File::create(path).map_err(|e| e.to_string())?;
    let mut enc = png::Encoder::new(BufWriter::new(file), w, h);
    enc.set_color(png::ColorType::Rgba);
    enc.set_depth(png::BitDepth::Eight);
    let mut writer = enc.write_header().map_err(|e| e.to_string())?;
    writer.write_image_data(&payload[8..]).map_err(|e| e.to_string())
}

/// Saves the last captured top bar, the last GSI payload and the app's own report for troubleshooting.
#[tauri::command]
async fn diag_save(app: AppHandle, gsi: State<'_, Gsi>, capture: State<'_, Capture>, report: String) -> Result<String, String> {
    let stamp = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?.join("diagnostics").join(stamp.to_string());
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    std::fs::write(dir.join("report.json"), report).map_err(|e| e.to_string())?;
    let last_gsi = gsi.last.lock().unwrap().clone();
    if let Some(v) = last_gsi {
        std::fs::write(dir.join("gsi.json"), serde_json::to_string_pretty(&v).unwrap_or_default()).map_err(|e| e.to_string())?;
    }
    let strip = capture.last.lock().unwrap().clone();
    if let Some(bytes) = strip {
        write_png(&dir.join("topbar.png"), &bytes)?;
    }
    Ok(dir.display().to_string())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_http::init())
        .plugin(tauri_plugin_store::Builder::new().build())
        .manage(Gsi::default())
        .manage(Capture::default())
        .invoke_handler(tauri::generate_handler![gsi_start, gsi_stop, gsi_install, capture_top, diag_save])
        .run(tauri::generate_context!())
        .expect("error while running d2dr");
}

#[cfg(test)]
mod tests {
    use super::check_token;

    #[test]
    fn token_must_be_32_hex_digits() {
        assert!(check_token("0123456789abcdef0123456789abcdef").is_ok());
        assert!(check_token("0123456789abcdef").is_err());
        assert!(check_token("0123456789abcdef0123456789abcde\"").is_err());
        assert!(check_token("0123456789abcdef0123456789abcdeg").is_err());
    }
}
