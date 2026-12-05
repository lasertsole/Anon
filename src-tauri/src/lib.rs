use tauri::{Emitter, Manager};

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
  let result = tauri::Builder::default()
    .plugin(tauri_plugin_store::Builder::default().build())
    .invoke_handler(tauri::generate_handler![
      close_answer,
      get_close_pref,
      reset_close_pref
    ])
    .setup(|app| {
      if cfg!(debug_assertions) {
        app.handle().plugin(
          tauri_plugin_log::Builder::default()
            .level(log::LevelFilter::Info)
            .build(),
        )?;
      }
      setup_tray(app)?;
      setup_window_icon(app)?;
      Ok(())
    })
    .on_window_event(|window, event| {
      if let tauri::WindowEvent::CloseRequested { api, .. } = event {
        // 先阻止默认关闭：偏好可能是「最小化到托盘」或「询问」。
        api.prevent_close();
        handle_close_request(window);
      }
    })
    .run(tauri::generate_context!());

  // 启动失败不再 panic：记录原因后正常返回，让调用方决定怎么收场。
  if let Err(error) = result {
    eprintln!("error while running tauri application: {error}");
  }
}

/// 关闭偏好键：`ask` / `minimize` / `exit`（缺省视为 ask）。
const CLOSE_PREF_KEY: &str = "closePref";
const STORE_PATH: &str = "anon-settings.json";
const TRAY_ID: &str = "main";

/// 读取持久化的关闭偏好。任何异常都退化为 `ask`（最安全：询问用户）。
fn read_close_pref(app: &tauri::AppHandle) -> String {
  use tauri_plugin_store::StoreExt;
  app
    .store(STORE_PATH)
    .ok()
    .and_then(|store| store.get(CLOSE_PREF_KEY))
    .and_then(|value| value.as_str().map(str::to_string))
    .unwrap_or_else(|| "ask".to_string())
}

/// 写入关闭偏好并立即落盘（避免退出前 auto-save 未触发）。
fn write_close_pref(app: &tauri::AppHandle, pref: &str) {
  use tauri_plugin_store::StoreExt;
  if let Ok(store) = app.store(STORE_PATH) {
    store.set(CLOSE_PREF_KEY, pref);
    if let Err(error) = store.save() {
      eprintln!("failed to persist close preference: {error}");
    }
  }
}

/// 处理窗口关闭请求：按持久化偏好分派——最小化 / 退出 / 通知前端弹询问框。
fn handle_close_request(window: &tauri::Window) {
  let app = window.app_handle();
  match read_close_pref(app).as_str() {
    "minimize" => {
      let _ = window.hide();
    }
    "exit" => app.exit(0),
    _ => {
      // 默认 ask：让前端弹 modal，用户的选择通过 close-answer 命令回传。
      let _ = window.emit("close-requested", ());
    }
  }
}

/// 前端 modal 回传：`{ action: "minimize"|"exit"|"cancel", remember: bool }`。
#[tauri::command]
fn close_answer(app: tauri::AppHandle, action: String, remember: bool) {
  let window = match app.get_webview_window("main") {
    Some(window) => window,
    None => return,
  };
  match action.as_str() {
    "minimize" => {
      if remember {
        write_close_pref(&app, "minimize");
      }
      let _ = window.hide();
    }
    "exit" => {
      if remember {
        write_close_pref(&app, "exit");
      }
      app.exit(0);
    }
    // cancel：什么都不做，窗口保持原样。
    _ => {}
  }
}

/// 前端可查询当前偏好（用于未来设置页展示），缺省 `ask`。
#[tauri::command]
fn get_close_pref(app: tauri::AppHandle) -> String {
  read_close_pref(&app)
}

/// 托盘「清除关闭记忆」：把偏好重置为 ask，下次点 × 重新询问。
#[tauri::command]
fn reset_close_pref(app: tauri::AppHandle) {
  write_close_pref(&app, "ask");
}

/// 设置主窗口左上角 / 任务栏图标（tauri 2.7 的窗口配置无 icon 字段，用代码设置）。
fn setup_window_icon(app: &mut tauri::App) -> Result<(), Box<dyn std::error::Error>> {
  use tauri::Manager;
  if let Some(window) = app.get_webview_window("main") {
    #[cfg(target_os = "macos")]
    window.set_icon(tauri::include_image!("icons/icon.png"))?;
    #[cfg(not(target_os = "macos"))]
    window.set_icon(tauri::include_image!("icons/32x32.png"))?;
  }
  Ok(())
}

/// 建立系统托盘：菜单「显示窗口 / 清除关闭记忆 / 退出」，左键单击切换显示。
fn setup_tray(app: &mut tauri::App) -> Result<(), Box<dyn std::error::Error>> {
  use tauri::{
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    Manager,
  };

  let show = MenuItem::with_id(app, "show", "显示窗口", true, None::<&str>)?;
  let reset = MenuItem::with_id(app, "reset_close_pref", "清除关闭记忆", true, None::<&str>)?;
  let quit = MenuItem::with_id(app, "quit", "退出", true, None::<&str>)?;
  let menu = Menu::with_items(app, &[&show, &reset, &quit])?;

  let tray = TrayIconBuilder::with_id(TRAY_ID)
    .menu(&menu)
    .show_menu_on_left_click(false)
    .on_menu_event(|app, event| match event.id.as_ref() {
      "show" => {
        if let Some(window) = app.get_webview_window("main") {
          let _ = window.show();
          let _ = window.set_focus();
        }
      }
      "reset_close_pref" => write_close_pref(app, "ask"),
      "quit" => app.exit(0),
      _ => {}
    })
    .on_tray_icon_event(|tray, event| {
      if let TrayIconEvent::Click {
        button: MouseButton::Left,
        button_state: MouseButtonState::Up,
        ..
      } = event
      {
        let app = tray.app_handle();
        if let Some(window) = app.get_webview_window("main") {
          match window.is_visible() {
            Ok(true) => {
              let _ = window.hide();
            }
            _ => {
              let _ = window.show();
              let _ = window.set_focus();
            }
          }
        }
      }
    });

  // 图标在编译期嵌入二进制：运行时不能用相对路径（打包后 cwd 不保证是 src-tauri）。
  // 按平台选：Windows 用 ico（含 16×16），macOS 用 png 模板，Linux 用 32x32。
  #[cfg(target_os = "windows")]
  let tray = tray.icon(tauri::include_image!("icons/icon.ico"));

  #[cfg(target_os = "macos")]
  let tray = tray
    .icon(tauri::include_image!("icons/icon.png"))
    .icon_as_template(true);

  #[cfg(target_os = "linux")]
  let tray = tray.icon(tauri::include_image!("icons/32x32.png"));

  tray.build(app)?;
  Ok(())
}
