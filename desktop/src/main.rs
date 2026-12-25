// GLB 뷰어 (윈도우·리눅스): 창을 띄우고, 파라미터로 받은 파일을 화면 쪽(web/)에 넘긴다.
// 화면은 운영체제에 있는 웹뷰(윈도우 WebView2, 리눅스 WebKitGTK)가 three.js 로 그린다.
#![cfg_attr(target_os = "windows", windows_subsystem = "windows")]

use std::{
    borrow::Cow,
    ffi::OsString,
    fs,
    path::{absolute, Path, PathBuf},
    sync::{Arc, Mutex},
};

use tao::{
    dpi::LogicalSize,
    event::{Event, WindowEvent},
    event_loop::{ControlFlow, EventLoopBuilder, EventLoopProxy},
    window::{Icon, Window, WindowBuilder},
};
use wry::{
    http::{header, Response},
    DragDropEvent, WebContext, WebView, WebViewBuilder,
};

const TITLE: &str = "GLB 뷰어";
const BACKGROUND: (u8, u8, u8, u8) = (0x1d, 0x20, 0x24, 0xff);

// 실행 파일 안에 넣는 화면 파일들 (web/build.mjs 가 만든다).
const ASSETS: &[(&str, &str, &[u8])] = &[
    ("/", "text/html; charset=utf-8", include_bytes!("../web/dist/index.html")),
    ("/style.css", "text/css; charset=utf-8", include_bytes!("../web/dist/style.css")),
    ("/viewer.js", "text/javascript; charset=utf-8", include_bytes!("../web/dist/viewer.js")),
    ("/libs/draco/gltf/draco_wasm_wrapper.js", "text/javascript", include_bytes!("../web/dist/libs/draco/gltf/draco_wasm_wrapper.js")),
    ("/libs/draco/gltf/draco_decoder.wasm", "application/wasm", include_bytes!("../web/dist/libs/draco/gltf/draco_decoder.wasm")),
    ("/libs/basis/basis_transcoder.js", "text/javascript", include_bytes!("../web/dist/libs/basis/basis_transcoder.js")),
    ("/libs/basis/basis_transcoder.wasm", "application/wasm", include_bytes!("../web/dist/libs/basis/basis_transcoder.wasm")),
];

enum Msg {
    Ready,
    Open(PathBuf),
    Pick,
    Reload,
    Opened(String),
    Report(String),
    Drag(bool),
}

// 화면이 읽어 갈 수 있는 파일은 지금 열라고 한 것 하나뿐이다.
#[derive(Default)]
struct Shared {
    serial: u64,
    path: Option<PathBuf>,
}

fn main() {
    std::panic::set_hook(Box::new(|info| alert(&format!("프로그램 오류로 멈췄어요.\n\n{info}"))));
    if let Err(e) = run() {
        alert(&start_error(e.as_ref()));
        std::process::exit(1);
    }
}

fn start_error(e: &dyn std::error::Error) -> String {
    let help = if cfg!(target_os = "windows") {
        "화면을 그리는 Microsoft Edge WebView2 런타임이 없거나 켜지지 않아요.\n마이크로소프트 사이트에서 \"WebView2 런타임\"을 받아 설치한 뒤 다시 실행해 주세요."
    } else {
        "화면을 켜지 못했어요. 그래픽 화면(X11 또는 Wayland)에서 실행했는지 확인해 주세요."
    };
    format!("{help}\n\n{e}")
}

fn run() -> Result<(), Box<dyn std::error::Error>> {
    let first = std::env::args_os().nth(1).map(from_arg);

    let event_loop = EventLoopBuilder::<Msg>::with_user_event().build();
    let proxy = event_loop.create_proxy();
    let window = WindowBuilder::new()
        .with_title(TITLE)
        .with_window_icon(icon())
        .with_background_color(BACKGROUND)
        .with_inner_size(LogicalSize::new(1180.0, 780.0))
        .with_min_inner_size(LogicalSize::new(480.0, 360.0))
        .build(&event_loop)?;

    let shared = Arc::new(Mutex::new(Shared::default()));
    let mut context = WebContext::new(data_dir());
    let webview = build_webview(&window, &mut context, &proxy, shared.clone())?;
    let mut pending = first;
    let mut current: Option<PathBuf> = None;

    event_loop.run(move |event, _, flow| {
        *flow = ControlFlow::Wait;
        let _keep = &context;
        match event {
            Event::WindowEvent { event: WindowEvent::CloseRequested, .. } => *flow = ControlFlow::Exit,
            Event::UserEvent(msg) => match msg {
                Msg::Ready => {
                    if let Some(p) = pending.take() {
                        open(&webview, &shared, &mut current, p);
                    }
                    let _ = webview.focus();
                }
                Msg::Open(p) => open(&webview, &shared, &mut current, p),
                Msg::Reload => {
                    if let Some(p) = current.clone() {
                        open(&webview, &shared, &mut current, p);
                    }
                }
                Msg::Pick => pick(&window, &proxy, current.as_deref()),
                Msg::Opened(name) => window.set_title(&format!("{name} - {TITLE}")),
                Msg::Report(text) => alert(&format!("화면을 시작하지 못했어요.\n\n{text}")),
                Msg::Drag(on) => call(&webview, "drag", &[on.into()]),
            },
            _ => {}
        }
    });
}

// 실행 파라미터: 보통 경로, 또는 리눅스 파일 관리자가 넘기는 file:// 주소.
fn from_arg(arg: OsString) -> PathBuf {
    if let Some(rest) = arg.to_str().and_then(|s| s.strip_prefix("file://")) {
        let decoded = percent_encoding::percent_decode_str(rest).decode_utf8_lossy().into_owned();
        // 윈도우의 file:///C:/... 는 맨 앞 / 를 뗀다.
        let path = if cfg!(target_os = "windows") { decoded.trim_start_matches('/') } else { &decoded };
        return PathBuf::from(path);
    }
    PathBuf::from(arg)
}

fn open(webview: &WebView, shared: &Mutex<Shared>, current: &mut Option<PathBuf>, path: PathBuf) {
    let path = absolute(&path).unwrap_or(path);
    let problem = match fs::metadata(&path) {
        Err(e) => Some(read_error(&e)),
        Ok(m) if m.is_dir() => Some("파일이 아니라 폴더예요. GLB 파일을 골라 주세요."),
        Ok(_) => None,
    };
    if let Some(text) = problem {
        return call(webview, "error", &[format!("{text}\n{}", path.display()).into()]);
    }
    let serial = {
        let mut s = shared.lock().unwrap();
        s.serial += 1;
        s.path = Some(path.clone());
        s.serial
    };
    let name = path.file_name().unwrap_or_default().to_string_lossy().into_owned();
    *current = Some(path);
    call(webview, "open", &[format!("/file/{serial}").into(), name.into()]);
}

fn read_error(e: &std::io::Error) -> &'static str {
    match e.kind() {
        std::io::ErrorKind::NotFound => "파일을 찾을 수 없어요.",
        std::io::ErrorKind::PermissionDenied => "이 파일을 읽을 권한이 없어요.",
        std::io::ErrorKind::InvalidInput | std::io::ErrorKind::InvalidFilename => "파일 이름이나 경로가 올바르지 않아요.",
        _ => "파일을 읽지 못했어요.",
    }
}

fn call(webview: &WebView, method: &str, args: &[serde_json::Value]) {
    let args: Vec<String> = args.iter().map(|a| a.to_string()).collect();
    let _ = webview.evaluate_script(&format!("App.{method}({})", args.join(",")));
}

type Reply = Response<Cow<'static, [u8]>>;

fn reply(status: u16, kind: &str, body: impl Into<Cow<'static, [u8]>>) -> Reply {
    Response::builder()
        .status(status)
        .header(header::CONTENT_TYPE, kind)
        .header(header::CACHE_CONTROL, "no-store")
        .body(body.into())
        .unwrap()
}

fn serve(path: &str, shared: &Mutex<Shared>) -> Reply {
    if let Some((_, kind, body)) = ASSETS.iter().find(|a| a.0 == path) {
        return reply(200, kind, *body);
    }
    let wanted = path.strip_prefix("/file/").and_then(|n| n.parse::<u64>().ok());
    let file = {
        let s = shared.lock().unwrap();
        if wanted == Some(s.serial) { s.path.clone() } else { None }
    };
    let text = "text/plain; charset=utf-8";
    match file.map(fs::read) {
        Some(Ok(data)) => reply(200, "application/octet-stream", data),
        Some(Err(e)) => reply(500, text, read_error(&e).as_bytes()),
        None => reply(404, text, &b""[..]),
    }
}

fn build_webview(window: &Window, context: &mut WebContext, proxy: &EventLoopProxy<Msg>, shared: Arc<Mutex<Shared>>) -> wry::Result<WebView> {
    let (ipc, drops) = (proxy.clone(), proxy.clone());
    let builder = WebViewBuilder::new_with_web_context(context)
        .with_background_color(BACKGROUND)
        .with_devtools(false)
        .with_focused(true)
        .with_asynchronous_custom_protocol("glb".into(), move |_, request, responder| {
            let path = request.uri().path().to_owned();
            let shared = shared.clone();
            std::thread::spawn(move || responder.respond(serve(&path, &shared)));
        })
        .with_ipc_handler(move |request| {
            let Ok(v) = serde_json::from_str::<serde_json::Value>(request.body()) else { return };
            let text = |key: &str| v[key].as_str().unwrap_or_default().to_owned();
            let _ = ipc.send_event(match v["cmd"].as_str() {
                Some("ready") => Msg::Ready,
                Some("pick") => Msg::Pick,
                Some("reload") => Msg::Reload,
                Some("opened") => Msg::Opened(text("name")),
                Some("report") => Msg::Report(text("text")),
                _ => return,
            });
        })
        .with_drag_drop_handler(move |event| {
            let _ = match event {
                DragDropEvent::Enter { .. } => drops.send_event(Msg::Drag(true)),
                DragDropEvent::Leave => drops.send_event(Msg::Drag(false)),
                DragDropEvent::Drop { paths, .. } => {
                    let _ = drops.send_event(Msg::Drag(false));
                    paths.into_iter().next().map_or(Ok(()), |p| drops.send_event(Msg::Open(p)))
                }
                _ => Ok(()),
            };
            true
        })
        // 화면은 프로그램 안의 파일만 연다.
        .with_navigation_handler(|url| url.starts_with("glb://localhost") || url.starts_with("http://glb.localhost"))
        .with_url("glb://localhost/");

    #[cfg(target_os = "windows")]
    {
        use wry::WebViewBuilderExtWindows;
        builder.with_browser_accelerator_keys(false).with_default_context_menus(false).build(window)
    }
    #[cfg(target_os = "linux")]
    {
        use tao::platform::unix::WindowExtUnix;
        use wry::WebViewBuilderExtUnix;
        builder.build_gtk(window.default_vbox().expect("vbox"))
    }
}

// 웹뷰가 쓰는 임시 파일 자리. 정하지 않으면 실행 파일 옆에 폴더가 생긴다.
fn data_dir() -> Option<PathBuf> {
    let base = if cfg!(target_os = "windows") {
        std::env::var_os("LOCALAPPDATA").map(PathBuf::from)
    } else {
        std::env::var_os("XDG_CACHE_HOME").map(PathBuf::from).filter(|p| p.is_absolute())
            .or_else(|| std::env::var_os("HOME").map(|h| Path::new(&h).join(".cache")))
    };
    base.map(|b| b.join("glb-viewer"))
}

fn icon() -> Option<Icon> {
    const SIZE: u32 = 64;
    Icon::from_rgba(include_bytes!("../assets/icon-64.rgba").to_vec(), SIZE, SIZE).ok()
}

#[cfg(target_os = "windows")]
fn pick(window: &Window, proxy: &EventLoopProxy<Msg>, current: Option<&Path>) {
    let mut dialog = rfd::AsyncFileDialog::new()
        .set_parent(window)
        .set_title("GLB 파일 열기")
        .add_filter("GLB 모델", &["glb", "gltf", "vrm"])
        .add_filter("모든 파일", &["*"]);
    if let Some(dir) = current.and_then(Path::parent) {
        dialog = dialog.set_directory(dir);
    }
    // 창을 멈추지 않게 따로 기다린다.
    let (proxy, chosen) = (proxy.clone(), dialog.pick_file());
    std::thread::spawn(move || {
        if let Some(file) = pollster::block_on(chosen) {
            let _ = proxy.send_event(Msg::Open(file.path().to_owned()));
        }
    });
}

#[cfg(target_os = "linux")]
fn pick(window: &Window, proxy: &EventLoopProxy<Msg>, current: Option<&Path>) {
    use gtk::prelude::*;
    use tao::platform::unix::WindowExtUnix;
    let dialog = gtk::FileChooserNative::new(
        Some("GLB 파일 열기"), Some(window.gtk_window()), gtk::FileChooserAction::Open, Some("열기"), Some("취소"),
    );
    dialog.set_modal(true);
    for (name, patterns) in [("GLB 모델", &["*.glb", "*.GLB", "*.gltf", "*.vrm"][..]), ("모든 파일", &["*"][..])] {
        let filter = gtk::FileFilter::new();
        filter.set_name(Some(name));
        patterns.iter().for_each(|p| filter.add_pattern(p));
        dialog.add_filter(filter);
    }
    if let Some(dir) = current.and_then(Path::parent) {
        dialog.set_current_folder(dir);
    }
    if dialog.run() == gtk::ResponseType::Accept {
        if let Some(path) = dialog.filename() {
            let _ = proxy.send_event(Msg::Open(path));
        }
    }
    dialog.destroy();
}

#[cfg(target_os = "windows")]
fn alert(text: &str) {
    rfd::MessageDialog::new().set_level(rfd::MessageLevel::Error).set_title(TITLE).set_description(text).show();
}

#[cfg(target_os = "linux")]
fn alert(text: &str) {
    use gtk::prelude::*;
    eprintln!("{text}");
    if gtk::is_initialized_main_thread() || (!gtk::is_initialized() && gtk::init().is_ok()) {
        let dialog = gtk::MessageDialog::new(None::<&gtk::Window>, gtk::DialogFlags::MODAL, gtk::MessageType::Error, gtk::ButtonsType::Close, text);
        dialog.set_title(TITLE);
        dialog.run();
        dialog.close();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn args() {
        assert_eq!(from_arg("모델/내 모델.glb".into()), PathBuf::from("모델/내 모델.glb"));
        if cfg!(target_os = "windows") {
            assert_eq!(from_arg("file:///C:/a%20b/%ED%95%9C.glb".into()), PathBuf::from("C:/a b/한.glb"));
            assert_eq!(from_arg(r"C:\모델\100%.glb".into()), PathBuf::from(r"C:\모델\100%.glb"));
        } else {
            assert_eq!(from_arg("file:///a%20b/%ED%95%9C.glb".into()), PathBuf::from("/a b/한.glb"));
        }
    }

    #[test]
    fn serves_only_the_current_file() {
        let dir = std::env::temp_dir().join("glb 뷰어 시험");
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("한글 이름.glb"), b"glTF").unwrap();
        std::env::set_current_dir(&dir).unwrap();
        let path = absolute("한글 이름.glb").unwrap();
        let shared = Mutex::new(Shared { serial: 2, path: Some(path) });
        assert_eq!(serve("/file/2", &shared).body().as_ref(), b"glTF");
        assert_eq!(serve("/file/1", &shared).status(), 404);
        assert_eq!(serve("/../../etc/passwd", &shared).status(), 404);
        assert_eq!(serve("/", &shared).status(), 200);
        shared.lock().unwrap().path = Some(dir.join("없음.glb"));
        assert_eq!(serve("/file/2", &shared).status(), 500);
    }
}
