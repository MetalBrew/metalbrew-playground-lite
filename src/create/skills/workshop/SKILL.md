# 创意工坊 / WorkShop

For a motion in D01_motion_generation, use list_motions to choose a user-owned motion (example=false).
In idle SIM call workshop(action="check", id=...) first. On explicit request call
workshop(action="publish", id=...) for that same motion. Only its motion ZIP and cover are shared.
The user reviews the files and approves in the private panel. Stop if cancelled. Never handle the management code.
Skip the project steps below for motions.

## Projects

Reserve scene/ for standard scene files. Use notebooks/ for notebooks, panels/ for HTML panels
and their CSS and browser scripts, and tasks/ for Worker JS or Python tasks. Declare panels in playground.json.
Verify playground.json robots and tool variants after reimporting.
Keep IDs unique, check clearances and camera ownership, and exclude connection details or REAL endpoints from
the package.

Use this skill for creating, reviewing and publishing Lite projects.
Read /docs/workshop.md first, then /skills/scene/SKILL.md for modeling and /docs/scene-home.md for the home
pages.
These actions run in normal chat. RUA chat has no file or publication access.

1. Use inspect_environment with scenes to identify the current project, directory, backend and busy state.
   Use SIM. Respect the user's existing workspace.
   To create an independent project call workshop with action create and an optional title.
   Keep the returned id and directory. Write through its absolute paths.
   Creating it does not switch runtimes.
   To run the new project, use open_scene with that id when the user wants it opened.
   This ends the current turn. Leave the plan in README.md before switching.
2. Read playground.json, README.md, scene/models/objects.xml and both home pages. Choose a supported base.
   Keep the world, visual bindings and joint indices consistent.
   Use /assets/index.json for public models, /assets/icons/index.txt for icons and /docs/home.css for
   components.
   Keep unique resources inside the project. Build working, bilingual pages with meaningful actions.
   Test changes with scene preview, apply and simulation inspect. Reload after config or script changes.
   Never connect a real robot to test a submission.
3. Check the actual active project in idle SIM.
   Verify start, reset, collision clearance, app controls, scripts and both languages.
   Inspect the files, notices, authorship and redistribution rights.
   Remove incidental user data only with permission.
   Keep tokens, identity, unpublished photos, logs and unrelated outputs out of public files.
   Run workshop check and inspect its returned file list. Report errors accurately.
   Passing structural checks does not establish trust.
4. Before submission follow the size reduction procedure in /docs/workshop.md.
   Use workshop check to rank large files even when over quota.
   Read geometry.cad, geometry.meshes and matchingCADNames.
   WorkShop automatically excludes generated .lite.obj.gz meshes with a CAD source.
   Leave local caches intact. Preserve essential Meshopt buffers and articulated meshes.
   Prefer redistributable editable sources (CAD, MJCF, scripts and parameters).
   Reference the source directly where possible. Never infer duplication from a name alone.
   Confirm dependencies, units, collisions, colors, scale, license, embedded metadata, author consent and any
   independent edits before removing derived files.
   Keep necessary collision hulls and textures.
   For mesh-only assets, prefer a verified smaller copy when the shape permits.
   Remove authorized scratch outputs and resize oversized images.
   For plain OBJ use workshop simplify with relative path, new output and target faces.
   Compare silhouettes, contacts and behavior before replacing anything.
   Keep attribution and referenced originals until verified. Rerun check and report the size change.
   Never delete user files just to fit a limit.
5.
   On an explicit publication request, frame the intended subject and call workshop publish for the active
   project.
   It captures the live view into scene/ui/preview.webp. The user can change the image.
   The tool waits at a private approval panel above the composer.
   The user reviews the package files and terms, fills in the username and optional public contact, and
   explicitly consents to this exact submission.
   A workspace change requires a new review.
   Never request credentials, approval codes or consent through chat.
   Do not submit on the user's behalf by scripting the form. Stop on cancellation.
   Never use ask_user as an approval substitute. A pending result is awaiting moderation.
   Remind the user to save the private management code and export their ZIP before refreshing.
