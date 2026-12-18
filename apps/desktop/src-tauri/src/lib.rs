//! Qubit desktop shell: wires the engine crates to the UI through Tauri IPC.
// Tauri commands receive each IPC argument as a parameter.
#![allow(clippy::too_many_arguments)]

mod data;
mod error;
mod files;
mod state;
mod term;
mod tools;

use tauri::Manager;

pub fn run() {
    tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_env("QUBIT_LOG")
                .unwrap_or_else(|_| "info,russh=warn".into()),
        )
        .init();

    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            let dir = app.path().app_data_dir()?;
            let state = state::AppState::new(dir)
                .map_err(|e| -> Box<dyn std::error::Error> { e.into() })?;
            app.manage(state);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            data::app_info,
            data::connections_list,
            data::connection_save,
            data::connection_delete,
            data::connection_toggle_favorite,
            data::connection_ssh_command,
            data::ssh_config_preview,
            data::ssh_config_import,
            data::hostkey_trust,
            data::hostkey_forget,
            data::hostkey_list,
            data::snippets_list,
            data::snippet_save,
            data::snippet_delete,
            data::settings_get,
            data::settings_set,
            data::audit_log,
            data::broadcast_audit,
            data::frontend_log,
            term::shells_list,
            term::term_open_local,
            term::term_open_client,
            term::term_open_linux,
            term::term_open_container,
            term::term_open_wsl,
            term::term_open_ssh,
            term::term_open_ssh_shared,
            term::term_write,
            term::term_resize,
            term::term_close,
            term::prompt_answer,
            term::ssh_ping,
            term::ssh_metrics,
            term::ssh_exec,
            term::local_metrics,
            files::sftp_home,
            files::sftp_list,
            files::sftp_mkdir,
            files::sftp_rename,
            files::sftp_chmod,
            files::sftp_remove,
            files::sftp_read_text,
            files::sftp_write_text,
            files::sftp_download,
            files::sftp_upload,
            files::transfer_cancel,
            tools::tunnels_list,
            tools::tunnel_save,
            tools::tunnel_delete,
            tools::tunnel_start,
            tools::tunnel_stop,
            tools::net_ping,
            tools::net_dns,
            tools::net_reverse,
            tools::net_ports,
            tools::net_subnet,
            tools::net_doctor,
            tools::net_interfaces,
            tools::runtime_detect,
            tools::distro_catalog,
            tools::containers_list,
            tools::linux_env_stop,
            tools::linux_env_remove,
            tools::container_action,
            tools::system_summary,
            tools::remote_desktop_launch,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Qubit");
}
