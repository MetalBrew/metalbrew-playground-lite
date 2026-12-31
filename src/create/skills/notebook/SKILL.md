# Notebook 教学 / Notebook teaching

Read /docs/formats/notebook.md and a nearby example in the user's language.
Start with a short goal, then a small initialization cell and directly runnable steps.
Use the existing Robot import and backend selection.
Avoid wrappers, await, robot.init(), environment overrides, and Colab directives.
Put notebooks in notebooks/ and helper modules in tasks/. Keep scene/ for standard scene files. Edit cells by stable ID, preserve metadata and markdown.
Use read_file for cell IDs, patch_file(cells=[...]) for one batch, run(path=...,cell=...) for one code cell. Run in order and explain observable results.
When delivering a runnable notebook, use show_run_card for its .ipynb path.
