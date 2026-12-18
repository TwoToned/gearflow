fn main() {
    // Declaring the app's own commands generates an `allow-<command>` permission
    // for each, so capabilities/flow.json can grant them to the remote site by name.
    tauri_build::try_build(
        tauri_build::Attributes::new()
            .app_manifest(tauri_build::AppManifest::new().commands(&[
                "shell_info",
                "list_printers",
                "list_print_queues",
                "add_network_printer",
                "add_queue_printer",
                "remove_printer",
                "print_label",
            ])),
    )
    .expect("failed to run tauri-build");
}
