use std::{fs, io::ErrorKind, path::PathBuf, time::Duration};

use tauri::{
    menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Emitter, Manager, PhysicalPosition, WebviewWindow, WindowEvent,
};
use tauri_plugin_autostart::{MacosLauncher, ManagerExt};
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};

/// Passed by the autostart entry so the app starts in the tray.
const HIDDEN_ARG: &str = "--hidden";

/// Ctrl+Alt+Space on Windows; the same keys (Control+Option+Space) on a Mac.
const HOTKEY_LABEL: &str = if cfg!(target_os = "macos") { "⌃⌥Space" } else { "Ctrl+Alt+Space" };
const AUTOSTART_LABEL: &str = if cfg!(target_os = "macos") { "Open at login" } else { "Start with Windows" };
const DATA_FILE: &str = "tally";

fn main_window(app: &AppHandle) -> Option<WebviewWindow> {
    app.get_webview_window("main")
}

/// If the window sits on a different monitor from the mouse, move it there
/// (centred, a quarter of the way down). Otherwise leave it where the user put it.
fn follow_cursor_monitor(app: &AppHandle, win: &WebviewWindow) {
    let Ok(cursor) = app.cursor_position() else { return };
    let Ok(Some(target)) = app.monitor_from_point(cursor.x, cursor.y) else { return };
    if let Ok(Some(current)) = win.current_monitor() {
        if current.position() == target.position() {
            return;
        }
    }
    let Ok(size) = win.outer_size() else { return };
    let (pos, area) = (target.position(), target.size());
    let x = pos.x + (area.width as i32 - size.width as i32) / 2;
    let y = pos.y + (area.height as i32 - size.height as i32) / 4;
    let _ = win.set_position(PhysicalPosition::new(x, y));
}

fn show(app: &AppHandle) {
    if let Some(win) = main_window(app) {
        follow_cursor_monitor(app, &win);
        // Appear on whichever desktop space is in use, not the one Tally last opened on.
        #[cfg(target_os = "macos")]
        let _ = win.set_visible_on_all_workspaces(true);
        let _ = win.unminimize();
        let _ = win.show();
        let _ = win.set_focus();
        let _ = app.emit("summoned", ());
    }
}

fn hide(app: &AppHandle) {
    if let Some(win) = main_window(app) {
        let _ = app.emit("hidden", ());
        let _ = win.hide();
    }
}

/// WebView2 bounces focus (gained, lost, gained) while a window is being shown,
/// so only hide if the window is still unfocused a moment after losing focus.
fn hide_if_still_unfocused(app: AppHandle) {
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(200));
        if let Some(win) = main_window(&app) {
            if win.is_visible().unwrap_or(false) && !win.is_focused().unwrap_or(false) {
                hide(&app);
            }
        }
    });
}

fn toggle(app: &AppHandle) {
    match main_window(app) {
        Some(win) if win.is_visible().unwrap_or(false) && win.is_focused().unwrap_or(false) => hide(app),
        _ => show(app),
    }
}

// Portable builds never fall back to the installed copy's data directory.
const PORTABLE: bool = cfg!(all(windows, feature = "portable"));

fn portable_dir() -> std::io::Result<PathBuf> {
    let exe = std::env::current_exe()?;
    Ok(exe.with_file_name("Data"))
}

#[tauri::command]
fn open_project() -> Result<(), String> {
    // Only this fixed URL can be opened. Never accept a command or URL from the sheet.
    let url = "https://github.com/chrism-ai-labs/tally-web";
    let launcher = if cfg!(windows) {
        PathBuf::from(std::env::var_os("SystemRoot").ok_or("Missing SystemRoot")?).join("explorer.exe")
    } else if cfg!(target_os = "macos") {
        PathBuf::from("/usr/bin/open")
    } else {
        PathBuf::from("xdg-open")
    };
    std::process::Command::new(launcher).arg(url).spawn().map(|_| ()).map_err(|e| e.to_string())
}

fn data_path(app: &AppHandle, name: &str) -> Result<PathBuf, String> {
    if name.is_empty() || !name.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_') {
        return Err(format!("invalid data name: {name}"));
    }
    let dir = if PORTABLE {
        portable_dir().map_err(|e| e.to_string())?
    } else {
        app.path().app_data_dir().map_err(|e| e.to_string())?
    };
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir.join(format!("{name}.json")))
}

#[tauri::command]
fn load_data(app: AppHandle, name: String) -> Result<Option<String>, String> {
    match fs::read_to_string(data_path(&app, &name)?) {
        Ok(s) => Ok(Some(s)),
        Err(e) if e.kind() == ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}

/// Writes to a temp file and renames it over the old one, so a crash never leaves half a file.
#[tauri::command]
fn save_data(app: AppHandle, name: String, contents: String) -> Result<(), String> {
    let path = data_path(&app, &name)?;
    let tmp = path.with_extension("json.tmp");
    fs::write(&tmp, contents).map_err(|e| e.to_string())?;
    fs::rename(&tmp, &path).map_err(|e| e.to_string())
}

#[tauri::command]
fn hide_window(app: AppHandle) {
    hide(&app);
}

/// Called after the editor has parsed and validated this launch's file.
#[tauri::command]
fn backup_data(app: AppHandle) -> Result<(), String> {
    let path = data_path(&app, DATA_FILE)?;
    let tmp = path.with_extension("bak.tmp");
    fs::copy(&path, &tmp).map_err(|e| e.to_string())?;
    fs::rename(tmp, path.with_extension("bak.json")).map_err(|e| e.to_string())
}

#[tauri::command]
fn show_unsaved(app: AppHandle) {
    show(&app);
}

#[tauri::command]
fn finish_quit(app: AppHandle) {
    app.exit(0);
}

/// Turn on "Start with Windows" the first time the app runs; after that it's the user's choice.
fn enable_autostart_once(app: &AppHandle) {
    let Ok(dir) = app.path().app_data_dir() else { return };
    let marker = dir.join("autostart-initialised");
    if !marker.exists() {
        let _ = app.autolaunch().enable();
        let _ = fs::create_dir_all(&dir);
        let _ = fs::write(marker, "");
    }
}

fn build_tray(app: &AppHandle) -> tauri::Result<()> {
    let autostart_on = !PORTABLE && app.autolaunch().is_enabled().unwrap_or(false);
    let show_item = MenuItem::with_id(app, "show", format!("Show Tally\t{HOTKEY_LABEL}"), true, None::<&str>)?;
    let new_item = MenuItem::with_id(app, "new", "New sheet", true, None::<&str>)?;
    let autostart_item = CheckMenuItem::with_id(app, "autostart", AUTOSTART_LABEL, true, autostart_on, None::<&str>)?;
    let quit_item = MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?;
    let menu = if PORTABLE {
        Menu::with_items(app, &[&show_item, &new_item, &quit_item])?
    } else {
        Menu::with_items(
            app,
            &[
                &show_item,
                &new_item,
                &PredefinedMenuItem::separator(app)?,
                &autostart_item,
                &PredefinedMenuItem::separator(app)?,
                &quit_item,
            ],
        )?
    };

    let icon = app.default_window_icon().cloned().expect("app icon missing");
    TrayIconBuilder::with_id("tray")
        .icon(icon)
        .tooltip(format!("Tally ({HOTKEY_LABEL})"))
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(move |app, event| match event.id().as_ref() {
            "show" => show(app),
            "new" => {
                show(app);
                let _ = app.emit("new-sheet", ());
            }
            "autostart" if !PORTABLE => {
                let launcher = app.autolaunch();
                let _ = if launcher.is_enabled().unwrap_or(false) { launcher.disable() } else { launcher.enable() };
                let _ = autostart_item.set_checked(launcher.is_enabled().unwrap_or(false));
            }
            "quit" => { let _ = app.emit("quit-requested", ()); },
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = event {
                toggle(tray.app_handle());
            }
        })
        .build(app)?;
    Ok(())
}

/// On a Mac the app lives in the menu bar (no Dock icon). It still needs an Edit menu so
/// ⌘C/⌘V/⌘Z work in the editor, and it leaves out the standard "Hide" item so ⌘H
/// reaches Tally's History shortcut.
#[cfg(target_os = "macos")]
fn setup_macos(app: &mut tauri::App) -> tauri::Result<()> {
    use tauri::menu::Submenu;
    app.set_activation_policy(tauri::ActivationPolicy::Accessory);
    let handle = app.handle();
    let app_menu = Submenu::with_items(handle, "Tally", true, &[&PredefinedMenuItem::quit(handle, Some("Quit Tally"))?])?;
    let edit_menu = Submenu::with_items(
        handle,
        "Edit",
        true,
        &[
            &PredefinedMenuItem::undo(handle, None)?,
            &PredefinedMenuItem::redo(handle, None)?,
            &PredefinedMenuItem::separator(handle)?,
            &PredefinedMenuItem::cut(handle, None)?,
            &PredefinedMenuItem::copy(handle, None)?,
            &PredefinedMenuItem::paste(handle, None)?,
            &PredefinedMenuItem::select_all(handle, None)?,
        ],
    )?;
    let menu = Menu::with_items(handle, &[&app_menu, &edit_menu])?;
    app.set_menu(menu)?;
    Ok(())
}

pub fn run() {
    let mut context = tauri::generate_context!();
    if PORTABLE {
        // Separate the instance lock from the installed app and put WebView2
        // state beside the sheets, including first-run preferences.
        context.config_mut().identifier.push_str(".portable");
        context.config_mut().app.windows[0].create = false;
    }
    let mut builder = tauri::Builder::default()
        // Must be first: a second launch just shows the running instance.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| show(app)));
    if !PORTABLE {
        builder = builder.plugin(tauri_plugin_autostart::init(MacosLauncher::LaunchAgent, Some(vec![HIDDEN_ARG])));
    }
    builder
        .invoke_handler(tauri::generate_handler![
            open_project,
            load_data,
            backup_data,
            finish_quit,
            show_unsaved,
            save_data,
            hide_window
        ])
        .on_window_event(|window, event| match event {
            // Behave like a launcher: clicking anywhere else puts it away.
            WindowEvent::Focused(false) => hide_if_still_unfocused(window.app_handle().clone()),
            WindowEvent::CloseRequested { api, .. } => {
                api.prevent_close();
                hide(window.app_handle());
            }
            _ => {}
        })
        .setup(|app| {
            #[cfg(target_os = "macos")]
            setup_macos(app)?;
            if PORTABLE {
                let dir = portable_dir()?;
                fs::create_dir_all(&dir)?;
                tauri::WebviewWindowBuilder::from_config(app, &app.config().app.windows[0])?
                    .data_directory(dir.join("WebView"))
                    .build()?;
            }
            let handle = app.handle();
            if !PORTABLE {
                enable_autostart_once(handle);
            }
            build_tray(handle)?;

            let hotkey = Shortcut::new(Some(Modifiers::CONTROL | Modifiers::ALT), Code::Space);
            handle.plugin(
                tauri_plugin_global_shortcut::Builder::new()
                    .with_handler(move |app, shortcut, event| {
                        if shortcut == &hotkey && event.state() == ShortcutState::Pressed {
                            toggle(app);
                        }
                    })
                    .build(),
            )?;
            if let Err(e) = handle.global_shortcut().register(hotkey) {
                eprintln!("Could not register {HOTKEY_LABEL} (another app may own it): {e}");
            }

            if !std::env::args().any(|a| a == HIDDEN_ARG) {
                show(handle);
            }
            Ok(())
        })
        .run(context)
        .expect("error while running Tally");
}
