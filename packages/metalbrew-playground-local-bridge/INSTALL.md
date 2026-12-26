# metalbrew-playground-local-bridge

Connect a local Agent to a Playground Lite workspace on the same computer. Use Node.js 22+.

- Download [bridge.mjs](https://raw.githubusercontent.com/MetalBrew/metalbrew-playground-lite/master/packages/metalbrew-playground-local-bridge/bridge.mjs) and [SKILL.md](https://raw.githubusercontent.com/MetalBrew/metalbrew-playground-lite/master/packages/metalbrew-playground-local-bridge/SKILL.md) together. Review them, then run `node bridge.mjs install [skill-directory]`. The default is `~/.agents/skills/metalbrew-playground-local-bridge`. Choose the host's skill directory for other clients. The installer also prints the optional stdio MCP command.
- From the installed directory, run `node bridge.mjs connect --agent "Codex"` with your actual Agent name. Only for local development, first run `node bridge.mjs start <origin>` with the localhost or 127.0.0.1 origin serving this guide, including its port.
- If needed, enable **Settings → General → local-bridge** in the user's Playground tab with browser tools, or ask the user to enable it. For multiple instances, ask which one and append its tab ID to the connect command.

Report the connected scene and runtime status. Connecting pauses global chat and leaves RUA available. Setup requires no workspace edits or hardware operation.
