# Playground Lite · local-bridge

A local Agent can work with a Playground Lite desktop browser tab on the same computer. Mobile devices do not register tabs. Node.js 22+ runs the CLI and the optional stdio MCP server. Both share one loopback service and one selected tab. No npm dependencies, cloud login or MCP configuration are required.

The user's request defines the scope. Reading this guide has no setup side effects. Installation writes local files. Connecting selects a tab, pauses global chat and leaves RUA available. Neither operation requires a workspace edit, a simulation run, publishing or robot access.

## Files and identity

This Playground build ships local-bridge `[bridge-version]`. Before connecting or reconnecting, compare this version with `doctor <skill-dir>` fields `version`, `skill.version` and, when running, `service.version`. The CLI and service protocol numbers must agree. For an unrecorded installation or missing version, compare both local files with the hashes below. An old running service needs a restart when idle after updating the files. Check again before reconnecting.

The two links below resolve against the origin serving this guide. The GitHub mirrors provide an alternative when a download is unavailable. The SHA-256 values identify the exact bytes in this build, including line endings. A mismatch can indicate a stale guide or a mixed pair.

| File | Mirror | SHA-256 |
| --- | --- | --- |
| [bridge.mjs](/bridge/bridge.mjs) | [GitHub](https://raw.githubusercontent.com/MetalBrew/metalbrew-playground-lite/master/packages/metalbrew-playground-local-bridge/bridge.mjs) | `[sha256:bridge.mjs]` |
| [SKILL.md](/bridge/SKILL.md) | [GitHub](https://raw.githubusercontent.com/MetalBrew/metalbrew-playground-lite/master/packages/metalbrew-playground-local-bridge/SKILL.md) | `[sha256:SKILL.md]` |

The script and Skill live side by side. The CLI works directly from a reviewed download directory. The optional install destination is the **Skill folder itself**, defaulting to `~/.agents/skills/metalbrew-playground-local-bridge`. Actual discovery depends on the Agent client's configured user or project directories. Some clients refresh their Skill list only in a new session.

The installer keeps version and file hashes in `.bridge-install.json`. Earlier installs without this record can still run. An exact match can acquire a record through `install`. An unknown or edited copy stays untouched.

## Local state

Commands below are arguments to `node bridge.mjs`. Brackets indicate optional arguments.

| Command | Effect |
| --- | --- |
| `doctor [skill-dir]` | Read-only. Reports Node, CLI version, protocol, destination files and service status. No startup, tab selection or workspace request. |
| `install [skill-dir]` | Adds missing files, reuses matching files and records installation hashes locally. Reports the destination and optional MCP command. |
| `update [skill-dir]` | Applies the adjacent download to a previous installation when its files still match the recorded hashes. No network fetch or service restart. |
| `status` | Lists tabs, origins, scene IDs and the selected Agent on an existing service. |
| `connect --agent "Agent name" [tab-id]` | Starts the service if needed and returns the tab's runtime status. The display name identifies the Agent in Lite. A single tab is unambiguous. With several tabs, the user's intended scene and tab ID identify the target. |
| `call status` | Live project, backend and readiness on the selected tab. |
| `disconnect` / `stop` | Releases the tab / also exits the service. |

For local development, `start http://localhost:5173` illustrates the extra origin allowed alongside production. The exact scheme, hostname and port come from the running Lite page. An existing service retains its original dev origin and version until restarted.

Release your tab with `disconnect` at the end of each session. This resumes global chat and keeps local-bridge enabled. Normally avoid refreshing the browser. If you refresh it, check `status` for the re-registered tab, reconnect to that project using its new ID and verify readiness and interrupted work.

## Reading the result

- **Files** · `matching` compares against the running copy. `missing` means absent, `updatable` means unchanged since installation but different from the download. `modified`, `different` or `external` preserve local edits, untracked versions and linked files. A separate folder can hold a new copy without replacing them.
- **Service** · `no-local-key` means this account has no local service state. `ECONNREFUSED` means no listener answered. The browser and CLI need the same loopback network. Older services may omit version information.
- **Tab** · An empty tab list can mean the page is closed, Settings → General → local-bridge is off, browser local network permission is pending, or a development origin differs. The page retries automatically. A registered tab can wait for an Agent without pausing chat.
- **Workspace** · A successful connection can still report `ready: false` during loading. No project means the scene browser. SIM and REAL are separate. Device selection and control permissions stay in Lite.

Useful confirmation includes the installed or reused location, any unconfirmed client discovery, the connected scene, backend and readiness, or the specific unresolved condition. The [Skill reference](/bridge/SKILL.md) describes workspace tools, RUA and file transfers.
