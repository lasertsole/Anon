#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
  let result = tauri::Builder::default()
    .setup(|app| {
      if cfg!(debug_assertions) {
        app.handle().plugin(
          tauri_plugin_log::Builder::default()
            .level(log::LevelFilter::Info)
            .build(),
        )?;
      }
      Ok(())
    })
    .run(tauri::generate_context!());

  // 启动失败不再 panic：记录原因后正常返回，让调用方决定怎么收场。
  if let Err(error) = result {
    eprintln!("error while running tauri application: {error}");
  }
}
