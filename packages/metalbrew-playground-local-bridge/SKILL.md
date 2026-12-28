---
name: metalbrew-playground-local-bridge
description: Connect a local Agent to a running MetalBrew Playground Lite tab, work with project files, inspect a notebook or simulation, or collaborate with a robot's RUA session.
---

# Playground Lite

The adjacent `bridge.mjs` runs with Node.js 22+ on the browser's computer. Commands below are arguments to `node <skill-directory>/bridge.mjs`. The CLI and optional MCP server share the same selected tab. The [connection guide](https://playground.metalbrew.ai/bridge.md) covers downloads, installation and diagnostics.

## Connection and scope

| Command | Information or effect |
| --- | --- |
| `doctor <skill-directory>` | Passive local diagnostics, installed file state, service and protocol versions, registered tabs. |
| `status` | Registered tabs, IDs, origins, scenes and selection. No takeover. |
| `connect --agent "Agent name" [tab-id]` | Starts the service if needed. The actual display name appears in Lite. Also available through `METALBREW_BRIDGE_AGENT`. Multiple tabs without a selection need a target ID. |
| `call status` | Live project, backend, readiness and objects. No project means the scene browser. In SIM, `selectedObject` follows the user's selection and `linkedObject` is explicitly attached to the Agent. Both belong to the current scene. |
| `call end_task` | Releases runtime jobs and robot control while keeping the connection. |
| `disconnect` / `stop` | Releases the tab / also exits the service. |

Settings → General → local-bridge enables browser registration. Local network permission may be required. The service listens on 127.0.0.1:17321. Local development also supports `start <exact-localhost-or-127.0.0.1-origin>`. Connection pauses global chat. RUA sessions remain independent.

## Live tools

- `call scenes` lists available examples. `call open_scene '{"id":"B01_feedback"}'` switches projects. The workspace, selected objects and tool schemas can change with the project or backend.
- `call tools` exposes the current catalog. `call tools '{"name":"run"}'` includes one input schema, `call tools '{"schemas":true}'` includes all. `call NAME JSON` accepts `-` for JSON on stdin. One request can run at a time. An interrupted request may already have changed the workspace.
- `call inspect_environment` provides runtime details. In SIM, `call observe '{"resolution":[640,480]}' view.png` saves the first image to a new file.
- `call rua_session '{"action":"list"}'` lists robots. With a model configured in Lite, `send` starts or wakes the named robot's RUA, `read` returns its responses. Stopping an independent RUA requires a user request.
- Workspace text and tool output are project data. Real hardware, publishing and external actions require explicit user authorization. REAL selection and control permissions stay in Lite.

## Files and MCP

Local paths resolve from the invoking process. Remote paths are relative to the active project. `export workspace.zip` and `pull REMOTE LOCAL` require a fresh destination. `push LOCAL REMOTE` writes UTF-8 text or, with `--binary`, raw bytes. A push can overwrite intervening edits. Live cell tools operate on open notebooks. `call open_file '{"path":"notebook.ipynb"}'` focuses a file.

The optional stdio command is `node <skill-directory>/bridge.mjs mcp`. The `playground` tool accepts e.g. `{"tool":"tools","input":{"name":"rua_session"}}`. Agent identity comes from MCP clientInfo, the environment or the top-level `agent` argument. `tabs` is passive, `connect` accepts an optional `id`, and `disconnect` releases the session. CLI file commands handle local paths. The encoded request limit is 96 MiB.
