//! Grabs the top bar of the screen Dota 2 is on. DXGI Desktop Duplication is used because, unlike GDI, it also
//! sees games running in fullscreen. D3D objects stay on one worker thread; commands talk to it over a channel.
//!
//! While the Dota 2 window is minimized or covered by d2dr itself (one monitor, Alt+Tab) the capture returns the
//! error COVERED instead of a frame of some other window.
//!
//! Payload: [u32 width][u32 height][RGBA...], little-endian. The top STRIP_LINES/1080 of the screen, scaled so that
//! one pixel is 1/1080 of the screen height (the top bar scales with the height and is centred).

use std::sync::mpsc::{channel, Sender};
use std::sync::{Arc, Mutex};
use std::time::Duration;

/// Keep in sync with STRIP_LINES in src/engine/topbar.ts and scripts/gen-portrait-refs.py.
pub const STRIP_LINES: usize = 104;
/// Keep in sync with CAPTURE_COVERED in src/data/native.ts.
pub const COVERED: &str = "covered";

type Reply = Sender<Result<Vec<u8>, String>>;

#[derive(Default)]
pub struct Capture {
    worker: Mutex<Option<Sender<Reply>>>,
    /// Last captured payload, for diagnostics.
    pub last: Arc<Mutex<Option<Vec<u8>>>>,
}

impl Capture {
    pub fn grab(&self) -> Result<Vec<u8>, String> {
        let worker = {
            let mut w = self.worker.lock().unwrap();
            w.get_or_insert_with(|| spawn_worker(self.last.clone())).clone()
        };
        let (tx, rx) = channel();
        if worker.send(tx).is_err() {
            *self.worker.lock().unwrap() = None;
            return Err("поток захвата остановился".into());
        }
        rx.recv_timeout(Duration::from_secs(5)).map_err(|_| "захват экрана не ответил".to_string())?
    }
}

fn spawn_worker(last: Arc<Mutex<Option<Vec<u8>>>>) -> Sender<Reply> {
    let (tx, rx) = channel::<Reply>();
    std::thread::spawn(move || {
        let mut source = platform::Source::default();
        for reply in rx {
            let result = source.grab();
            if let Ok(bytes) = &result {
                *last.lock().unwrap() = Some(bytes.clone());
            }
            let _ = reply.send(result);
        }
    });
    tx
}

/// Box-filters the top of a BGRA frame down to lines (1 px = 1/1080 of `screen_h`) and packs it as the payload.
fn to_strip(bgra: &[u8], pitch: usize, w: usize, rows: usize, screen_h: usize) -> Vec<u8> {
    let s = screen_h as f64 / 1080.0;
    let out_w = (w as f64 / s).round() as usize;
    let range = |o: usize, limit: usize| {
        let a = ((o as f64 * s).floor() as usize).min(limit - 1);
        let b = (((o + 1) as f64 * s).floor() as usize).min(limit).max(a + 1);
        (a, b)
    };
    let xr: Vec<(usize, usize)> = (0..out_w).map(|o| range(o, w)).collect();
    let mut out = Vec::with_capacity(8 + out_w * STRIP_LINES * 4);
    out.extend_from_slice(&(out_w as u32).to_le_bytes());
    out.extend_from_slice(&(STRIP_LINES as u32).to_le_bytes());
    for oy in 0..STRIP_LINES {
        let (y0, y1) = range(oy, rows);
        for &(x0, x1) in &xr {
            let (mut b, mut g, mut r) = (0u32, 0u32, 0u32);
            for y in y0..y1 {
                let row = &bgra[y * pitch..];
                for x in x0..x1 {
                    b += row[x * 4] as u32;
                    g += row[x * 4 + 1] as u32;
                    r += row[x * 4 + 2] as u32;
                }
            }
            let n = ((y1 - y0) * (x1 - x0)) as u32;
            out.extend_from_slice(&[((r + n / 2) / n) as u8, ((g + n / 2) / n) as u8, ((b + n / 2) / n) as u8, 255]);
        }
    }
    out
}

/// Screen rows needed for the strip.
fn rows_for(screen_h: usize) -> usize {
    ((STRIP_LINES * screen_h).div_ceil(1080)).min(screen_h)
}

#[cfg(windows)]
mod platform {
    use super::{rows_for, to_strip, COVERED};
    use windows::core::{w, Interface, PCWSTR};
    use windows::Win32::Foundation::{HMODULE, HWND, POINT};
    use windows::Win32::Graphics::Direct3D::D3D_DRIVER_TYPE_UNKNOWN;
    use windows::Win32::Graphics::Direct3D11::{
        D3D11CreateDevice, ID3D11Device, ID3D11DeviceContext, ID3D11Texture2D, D3D11_BOX, D3D11_CPU_ACCESS_READ,
        D3D11_CREATE_DEVICE_BGRA_SUPPORT, D3D11_MAPPED_SUBRESOURCE, D3D11_MAP_READ, D3D11_SDK_VERSION,
        D3D11_TEXTURE2D_DESC, D3D11_USAGE_STAGING,
    };
    use windows::Win32::Graphics::Dxgi::Common::{DXGI_FORMAT_B8G8R8A8_UNORM, DXGI_SAMPLE_DESC};
    use windows::Win32::Graphics::Dxgi::{
        CreateDXGIFactory1, IDXGIAdapter, IDXGIFactory1, IDXGIOutput1, IDXGIOutputDuplication, IDXGIResource,
        DXGI_ERROR_WAIT_TIMEOUT, DXGI_OUTDUPL_FRAME_INFO,
    };
    use windows::Win32::Graphics::Gdi::{GetMonitorInfoW, MonitorFromWindow, HMONITOR, MONITORINFO, MONITOR_DEFAULTTOPRIMARY};
    use windows::Win32::System::Threading::GetCurrentProcessId;
    use windows::Win32::UI::WindowsAndMessaging::{
        FindWindowW, GetAncestor, GetWindowThreadProcessId, IsIconic, WindowFromPoint, GA_ROOT,
    };

    fn err(e: windows::core::Error) -> String {
        format!("захват экрана: {e}")
    }

    fn dota_window() -> HWND {
        unsafe { FindWindowW(PCWSTR::null(), w!("Dota 2")).unwrap_or(HWND::default()) }
    }

    /// Dota 2 is minimized, or our own window sits over the middle of its top bar. Windows of other programs
    /// (overlays and the like) are not counted, so they can't stop the reading by mistake.
    fn dota_hidden(dota: HWND, monitor: HMONITOR) -> bool {
        if dota.is_invalid() {
            return false;
        }
        unsafe {
            if IsIconic(dota).as_bool() {
                return true;
            }
            let mut info = MONITORINFO { cbSize: std::mem::size_of::<MONITORINFO>() as u32, ..Default::default() };
            if !GetMonitorInfoW(monitor, &mut info).as_bool() {
                return false;
            }
            let r = info.rcMonitor;
            let at = POINT { x: (r.left + r.right) / 2, y: r.top + (r.bottom - r.top) * 30 / 1080 };
            let top = GetAncestor(WindowFromPoint(at), GA_ROOT);
            if top.is_invalid() || top == dota {
                return false;
            }
            let mut pid = 0u32;
            GetWindowThreadProcessId(top, Some(&mut pid));
            pid == GetCurrentProcessId()
        }
    }

    struct Staging {
        tex: ID3D11Texture2D,
        width: u32,
        rows: u32,
        screen_h: u32,
    }

    struct Duplicator {
        monitor: HMONITOR,
        context: ID3D11DeviceContext,
        device: ID3D11Device,
        dup: IDXGIOutputDuplication,
        staging: Option<Staging>,
        has_frame: bool,
    }

    impl Duplicator {
        fn new(monitor: HMONITOR) -> Result<Self, String> {
            unsafe {
                let factory: IDXGIFactory1 = CreateDXGIFactory1().map_err(err)?;
                let mut a = 0;
                while let Ok(adapter) = factory.EnumAdapters1(a) {
                    let mut o = 0;
                    while let Ok(output) = adapter.EnumOutputs(o) {
                        o += 1;
                        if output.GetDesc().map_err(err)?.Monitor != monitor {
                            continue;
                        }
                        let (mut device, mut context) = (None, None);
                        let adapter: IDXGIAdapter = adapter.cast().map_err(err)?;
                        D3D11CreateDevice(
                            &adapter,
                            D3D_DRIVER_TYPE_UNKNOWN,
                            HMODULE::default(),
                            D3D11_CREATE_DEVICE_BGRA_SUPPORT,
                            None,
                            D3D11_SDK_VERSION,
                            Some(&mut device),
                            None,
                            Some(&mut context),
                        )
                        .map_err(err)?;
                        let device = device.ok_or("захват экрана: нет устройства D3D11")?;
                        let context = context.ok_or("захват экрана: нет контекста D3D11")?;
                        let dup = output.cast::<IDXGIOutput1>().map_err(err)?.DuplicateOutput(&device).map_err(err)?;
                        return Ok(Self { monitor, context, device, dup, staging: None, has_frame: false });
                    }
                    a += 1;
                }
                Err("захват экрана: монитор не найден".into())
            }
        }

        /// Copies the top rows of the newest frame into a CPU-readable texture; keeps the old copy if nothing changed.
        fn acquire(&mut self) -> Result<(), String> {
            unsafe {
                let mut info = DXGI_OUTDUPL_FRAME_INFO::default();
                let mut resource: Option<IDXGIResource> = None;
                let timeout = if self.has_frame { 50 } else { 500 };
                match self.dup.AcquireNextFrame(timeout, &mut info, &mut resource) {
                    Ok(()) => {}
                    Err(e) if e.code() == DXGI_ERROR_WAIT_TIMEOUT && self.has_frame => return Ok(()),
                    Err(e) if e.code() == DXGI_ERROR_WAIT_TIMEOUT => return Err("захват экрана: нет кадра".into()),
                    Err(e) => return Err(err(e)),
                }
                let copied = self.copy_top(resource);
                let _ = self.dup.ReleaseFrame();
                copied?;
                self.has_frame = true;
                Ok(())
            }
        }

        unsafe fn copy_top(&mut self, resource: Option<IDXGIResource>) -> Result<(), String> {
            let tex: ID3D11Texture2D = resource.ok_or("захват экрана: пустой кадр")?.cast().map_err(err)?;
            let mut desc = D3D11_TEXTURE2D_DESC::default();
            tex.GetDesc(&mut desc);
            if desc.Format != DXGI_FORMAT_B8G8R8A8_UNORM {
                return Err(format!("захват экрана: неподдерживаемый формат {:?}", desc.Format));
            }
            let rows = rows_for(desc.Height as usize) as u32;
            if !self.staging.as_ref().is_some_and(|s| s.width == desc.Width && s.screen_h == desc.Height) {
                let sd = D3D11_TEXTURE2D_DESC {
                    Width: desc.Width,
                    Height: rows,
                    MipLevels: 1,
                    ArraySize: 1,
                    Format: desc.Format,
                    SampleDesc: DXGI_SAMPLE_DESC { Count: 1, Quality: 0 },
                    Usage: D3D11_USAGE_STAGING,
                    BindFlags: 0,
                    CPUAccessFlags: D3D11_CPU_ACCESS_READ.0 as u32,
                    MiscFlags: 0,
                };
                let mut staging = None;
                self.device.CreateTexture2D(&sd, None, Some(&mut staging)).map_err(err)?;
                let tex = staging.ok_or("захват экрана: нет текстуры")?;
                self.staging = Some(Staging { tex, width: desc.Width, rows, screen_h: desc.Height });
            }
            let staging = self.staging.as_ref().unwrap();
            let area = D3D11_BOX { left: 0, top: 0, front: 0, right: desc.Width, bottom: rows, back: 1 };
            self.context.CopySubresourceRegion(&staging.tex, 0, 0, 0, 0, &tex, 0, Some(&area));
            Ok(())
        }

        fn read(&self) -> Result<Vec<u8>, String> {
            let s = self.staging.as_ref().ok_or("захват экрана: нет кадра")?;
            unsafe {
                let mut mapped = D3D11_MAPPED_SUBRESOURCE::default();
                self.context.Map(&s.tex, 0, D3D11_MAP_READ, 0, Some(&mut mapped)).map_err(err)?;
                let pitch = mapped.RowPitch as usize;
                let bytes = std::slice::from_raw_parts(mapped.pData as *const u8, pitch * s.rows as usize);
                let out = to_strip(bytes, pitch, s.width as usize, s.rows as usize, s.screen_h as usize);
                self.context.Unmap(&s.tex, 0);
                Ok(out)
            }
        }
    }

    #[derive(Default)]
    pub struct Source {
        dup: Option<Duplicator>,
    }

    impl Source {
        pub fn grab(&mut self) -> Result<Vec<u8>, String> {
            // The monitor with the Dota 2 window, or the primary one.
            let dota = dota_window();
            let monitor = unsafe { MonitorFromWindow(dota, MONITOR_DEFAULTTOPRIMARY) };
            if dota_hidden(dota, monitor) {
                return Err(COVERED.into());
            }
            if self.dup.as_ref().is_some_and(|d| d.monitor != monitor) {
                self.dup = None;
            }
            if self.dup.is_none() {
                self.dup = Some(Duplicator::new(monitor)?);
            }
            let d = self.dup.as_mut().unwrap();
            // Mode switches and fullscreen transitions invalidate the duplication: start over next time.
            match d.acquire().and_then(|_| d.read()) {
                Ok(v) => Ok(v),
                Err(e) => {
                    self.dup = None;
                    Err(e)
                }
            }
        }
    }
}

#[cfg(not(windows))]
mod platform {
    #[derive(Default)]
    pub struct Source;

    impl Source {
        pub fn grab(&mut self) -> Result<Vec<u8>, String> {
            Err("захват экрана есть только в Windows".into())
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn scales_4k_to_lines() {
        let (w, h) = (3840usize, 2160usize);
        let rows = rows_for(h);
        assert_eq!(rows, 208);
        // Left half white, right half black (BGRA).
        let mut frame = vec![0u8; w * 4 * rows];
        for y in 0..rows {
            for x in 0..w / 2 {
                frame[(y * w + x) * 4..(y * w + x) * 4 + 4].copy_from_slice(&[255, 255, 255, 255]);
            }
        }
        let out = to_strip(&frame, w * 4, w, rows, h);
        assert_eq!(u32::from_le_bytes(out[0..4].try_into().unwrap()), 1920);
        assert_eq!(u32::from_le_bytes(out[4..8].try_into().unwrap()), STRIP_LINES as u32);
        assert_eq!(out.len(), 8 + 1920 * STRIP_LINES * 4);
        assert_eq!(&out[8..12], &[255, 255, 255, 255]);
        let last = out.len() - 4;
        assert_eq!(&out[last..], &[0, 0, 0, 255]);
    }

    #[test]
    fn keeps_1080p_as_is_and_swaps_channels() {
        let (w, h) = (4usize, 1080usize);
        let rows = rows_for(h);
        let frame: Vec<u8> = (0..rows * w).flat_map(|_| [10u8, 20, 30, 255]).collect();
        let out = to_strip(&frame, w * 4, w, rows, h);
        assert_eq!(&out[8..12], &[30, 20, 10, 255]);
    }
}
