# Changelog

All notable changes to the Omnigent VS Code extension are documented here.

## [Unreleased]

- Opening the panel before the server is running no longer gets stuck on
"Resolving Omnigent server…". The panel says what is wrong and connects on its
own once a local server is up.
- **Omnigent: Open** now finds a server that restarted on a different port, and
changes to `omnigent.serverUrl` apply without reloading the window.
- New **Omnigent: Reload** command to reload the panel.

## [0.1.0]

Initial release — a minimal, iframe-only client for a locally running Omnigent
server.

- Open a running local Omnigent server in an editor-beside panel.
- **Omnigent: Open** command, available from the editor-title bar and the
command palette, plus an activity-bar view with an "Open Omnigent" button.
- Automatically discovers a local server via `~/.omnigent/local_server.pid`, or
point the extension at one with the `omnigent.serverUrl` setting. Localhost
servers only in this build.

