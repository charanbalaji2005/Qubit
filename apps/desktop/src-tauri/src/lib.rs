//! Qubit desktop shell: wires the engine crates to the UI through Tauri IPC.
// Tauri commands receive each IPC argument as a parameter.
#![allow(clippy::too_many_arguments)]

mod data;
mod devops;
mod error;
mod files;
mod ftp;
mod localfs;
mod netstudio;
mod plugins;
mod servers;
mod state;
mod stream;
mod telemetry;
mod term;
mod tools;
mod xml;

use tauri::Manager;

fn web_destination(url: &tauri::Url) -> bool {
    matches!(url.scheme(), "https" | "http")
        && url.username().is_empty()
        && url.password().is_none()
        && url
            .host_str()
            .is_some_and(|h| h != "tauri.localhost" && h != "ipc.localhost")
}

#[tauri::command]
async fn web_session(app: tauri::AppHandle, address: String) -> Result<(), String> {
    let url = tauri::Url::parse(&address).map_err(|e| e.to_string())?;
    if !web_destination(&url) {
        return Err("Enter an HTTP or HTTPS address without credentials".into());
    }
    let title = format!("Qubit · {}", url.host_str().unwrap_or_default());
    tauri::WebviewWindowBuilder::new(
        &app,
        format!("web-{}", uuid::Uuid::new_v4()),
        tauri::WebviewUrl::External(url),
    )
    .title(title)
    .inner_size(1100., 760.)
    .on_navigation(web_destination)
    .build()
    .map_err(|e| e.to_string())?;
    Ok(())
}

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
        .register_uri_scheme_protocol(plugins::SCHEME, plugins::protocol)
        .setup(|app| {
            // QUBIT_DATA_DIR keeps sessions, settings and known hosts in a
            // chosen folder (portable installs, separate test profiles).
            let dir = match std::env::var_os("QUBIT_DATA_DIR").filter(|d| !d.is_empty()) {
                Some(d) => std::path::PathBuf::from(d),
                None => app.path().app_data_dir()?,
            };
            let state = state::AppState::new(dir)
                .map_err(|e| -> Box<dyn std::error::Error> { e.into() })?;
            app.manage(state);
            telemetry::start(app.handle());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            data::app_info,
            web_session,
            ftp::ftp_transfer,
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
            term::stream_write,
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
            servers::servers_list,
            servers::server_start,
            servers::server_stop,
            telemetry::telemetry_status,
            telemetry::telemetry_set_consent,
            telemetry::telemetry_track,
            devops::docker_images,
            devops::docker_image_pull,
            devops::docker_image_remove,
            devops::docker_stats,
            devops::docker_logs,
            devops::docker_inspect,
            devops::docker_container_remove,
            devops::docker_volumes,
            devops::docker_compose_ls,
            devops::docker_compose_action,
            devops::kube_config,
            devops::kube_list,
            devops::kube_describe,
            devops::kube_yaml,
            devops::kube_logs,
            devops::kube_scale,
            devops::kube_restart,
            devops::kube_delete,
            devops::kube_apply,
            devops::term_open_kube,
            devops::kube_port_forward_start,
            devops::kube_port_forwards,
            devops::kube_port_forward_stop,
            devops::devops_tools,
            devops::github_runs,
            devops::github_jobs,
            devops::github_rerun,
            devops::github_token_set,
            devops::github_token_status,
            plugins::plugins_list,
            plugins::plugins_set_enabled,
            plugins::plugins_templates,
            plugins::plugins_create,
            plugins::plugins_install,
            plugins::plugins_remove,
            plugins::plugins_reveal,
            plugins::plugin_storage_get,
            plugins::plugin_storage_set,
            localfs::local_fs_list,
            localfs::local_fs_drives,
            localfs::local_fs_home,
            localfs::local_fs_mkdir,
            localfs::local_fs_rename,
            localfs::local_fs_remove,
            localfs::local_fs_read_text,
            localfs::local_fs_write_text,
            localfs::local_fs_copy,
            xml::xml_check,
            xml::xml_format,
            xml::xml_minify,
            xml::xml_to_json,
            xml::xml_query,
            xml::xml_open,
            xml::xml_save,
            netstudio::net_tls,
            netstudio::net_http,
            netstudio::net_rdap,
            netstudio::net_wol,
            netstudio::net_sockets,
            netstudio::net_public_ip,
            netstudio::net_traceroute_start,
            netstudio::net_traceroute_stop,
        ])
        .build(tauri::generate_context!())
        .expect("error while building Qubit")
        .run(|_app, event| {
            // Port-forwards live in a process-wide map that is never dropped,
            // so kill_on_drop alone would leave kubectl holding local ports.
            if let tauri::RunEvent::Exit = event {
                devops::stop_all_port_forwards();
                netstudio::stop_all_traceroutes();
            }
        });
}
