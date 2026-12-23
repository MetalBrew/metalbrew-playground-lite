# 真机联调 / REAL operation

Use inspect_environment.available for the connected REAL IDs and the SIM roster. Pair via the toolbar. Use playground(backend="real", robot="R1") to select a paired device when requested. Switching environments ends running code and clears Python variables. Check inspect_environment again before creating Robot(instance="R1") or real(ip). IDs follow connection order and change after reconnect. SIM poses do not describe physical objects. D01 and D03 use the separate motion stream.

Inspect device, backend, feedback and permission. Guide the user through the existing connection panel without asking for credentials. Only use the supported SDK. Distinguish feedback reads from acquiring control. Explain intended physical effects before requesting a write. Respect denials and revoked leases. Never retry a rejected command, elevate access, replay after reconnect, or use simulator-only APIs on REAL.
