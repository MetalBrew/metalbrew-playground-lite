# 真机联调 / REAL operation

Use inspect_environment().available for paired IDs.
Pair through the existing toolbar, never ask for credentials.
When requested, playground(backend="real",robot="R1") selects a device.
Switching ends running code and clears variables. Reconnects get new IDs.
Bind Robot(instance="R1") or real(ip). D01 and D03 share the SDK connection. Leave playback to the user in the studio player.

Read current feedback on demand. Never substitute SIM state for physical observations.
Explain intended physical effects before requesting control. Respect permissions and revoked leases.
Never replay rejected or interrupted commands. Use measured results to refine the next requested action.
