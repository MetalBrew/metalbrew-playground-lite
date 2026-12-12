async def move_home(runtime, control, home):
    duration = 1.5
    initial = control.read()[0].copy()
    displacement = home - initial

    def step(state):
        u = min(state.active_elapsed / duration, 1)
        state.command[0] = 40
        state.command[1] = 5
        state.target[:] = initial + (u * u * (3 - 2 * u)) * displacement
        state.command[3] = (6 * u * (1 - u) / duration) * displacement
        if state.mode is None:
            state.comp.tau(state.feedback[0], mode="q", out=state.command[4])

    await runtime.run(control, step, duration=duration)
