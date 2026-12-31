"""A single pending action or closed-loop policy per robot interpreter."""

import inspect
import io
from functools import partial
from time import perf_counter

from metalbrew_sdk.rua import Result
from pyodide.ffi import run_sync
from rua_session import schedule

from . import bridge
from .bridge import Rejected, background, call, deciding, scope
from .observation import sample

pending = None


class Cancelled(BaseException):
    pass


class Job:
    def __init__(self):
        self.cancelled = False
        self.finished = False
        self.error = None
        self.result = None
        self.watcher = None
        self.stop_events = []
        self.output = io.StringIO()
        self.steps = 0
        self.last = None
        self.stages = []

    def schedule(self, callback):
        # Each JSPI stack gets its own Python context across suspending SDK calls.
        def run():
            token = background.set(self)
            try:
                callback()
            finally:
                background.reset(token)

        return schedule(run)

    def check_cancelled(self):
        if self.cancelled:
            raise Cancelled

    def cancel(self):
        if not self.finished and not self.cancelled:
            self.cancelled = True
            call("interrupt", channel="monitor")

    def watch(self, predicate):
        if self.finished:
            return
        if self.watcher is not None:
            raise ValueError("A stop condition is already active")

        def check():
            token = deciding.set(True)
            try:
                snapshot = call("monitor", channel="monitor", peek=True)
                while not self.finished and not self.cancelled:
                    if predicate(snapshot):
                        self.stop_events = [
                            e["id"] for e in snapshot["events"] if e.get("alert")
                        ]
                        self.cancel()
                        break
                    snapshot = call("monitor", channel="monitor", peek=True, next=True)
            except Cancelled:
                pass
            except Exception as exc:
                self.error = exc
                self.cancel()
            finally:
                deciding.reset(token)

        self.watcher = self.schedule(check)

    def run(self, loop):
        status = "completed"
        try:
            if loop:
                self.result = loop()
            else:
                self.result = call("wait", channel="monitor")
                if (
                    isinstance(self.result, dict)
                    and self.result.get("submitted") is False
                ):
                    raise Rejected("Action", self.result["why"])
        except Cancelled:
            pass
        except Exception as exc:
            if not self.cancelled:
                self.error = exc
        finally:
            self.finished = True
        if self.error:
            status = "rejected" if isinstance(self.error, Rejected) else "unknown"
        elif self.cancelled:
            status = "interrupted"
        if loop and self.result is None:
            self.result = Result(
                steps=self.steps, last=self.last, stages=self.stages, reason=status
            )
        self.receipt = Result(
            call(
                "finish",
                channel="monitor",
                motion=status,
                error=str(self.error) if self.error else None,
                steps=self.steps if loop else None,
                reason=self.result.reason if loop else None,
            )
        )


def launch(robot, action, args, kwargs, stop_if):
    global pending
    if deciding.get() or background.get():
        raise ValueError("Return the action from policy instead of executing it")
    if pending:
        raise RuntimeError("Join the previous action first")
    if stop_if is not None and not callable(stop_if):
        raise TypeError("Expected stop_if(snapshot)")
    loop = None
    if action == "control":
        loop = prepare_control(robot, *args, **kwargs)
        receipt = call("control", channel="launch")
    else:
        bridge.launching = True
        try:
            receipt = robot._action(action, args, kwargs)
        finally:
            bridge.launching = False
    bridge.moved = False
    job = pending = Job()
    job.done = job.schedule(lambda: job.run(loop))
    if stop_if is not None:
        job.watch(stop_if)
    return Result(receipt)


def collect(*, stop_if=None, interrupt=False):
    global pending
    job = pending
    if not job or background.get() or deciding.get():
        raise RuntimeError("No pending action to collect")
    if interrupt:
        job.cancel()
    elif stop_if is not None:
        if not callable(stop_if):
            raise TypeError("Expected stop_if(snapshot)")
        job.watch(stop_if)
    run_sync(job.done)
    if job.watcher is not None:
        run_sync(job.watcher)
    call("collect", channel="monitor")
    pending = None
    receipt = job.receipt
    bridge.moved = job.steps > 0 or (
        receipt.get("action") is not None and receipt.motion != "rejected"
    )
    output = job.output.getvalue()
    if output:
        print(output, end="")
    if job.error and not interrupt:
        raise job.error
    receipt["result"] = job.result
    if job.cancelled:
        receipt["stop_events"] = job.stop_events
    return receipt


def prepare_control(robot, policy, *, steps, cam=None):
    if (
        not callable(policy)
        or type(steps) is not int
        or steps < 1
        or (cam is not None and (not isinstance(cam, str) or cam == "all"))
    ):
        raise ValueError(
            "Expected callable policy, positive steps and at most one camera"
        )
    return partial(run_control, robot, policy, steps, cam)


def control(policy, *, steps, cam=None):
    if deciding.get() or background.get():
        raise ValueError("Cannot nest control policies")
    loop = prepare_control(scope["robot"], policy, steps=steps, cam=cam)
    return loop()


def run_control(robot, policy, steps, cam):
    job = background.get()
    staged = inspect.isgeneratorfunction(policy)
    program = last = None
    stages = job.stages if job else []
    try:
        for step in range(steps + staged):
            start = perf_counter()
            obs = sample(robot, cam)
            ready = perf_counter()
            token = deciding.set(True)
            try:
                if staged:
                    try:
                        if program is None:
                            program = policy(obs)
                            command = next(program)
                        else:
                            command = program.send((obs, last))
                    except StopIteration as end:
                        return Result(
                            reason="stop",
                            steps=step,
                            last=last,
                            outcome=end.value,
                            stages=stages,
                        )
                    stage, action, kwargs = command
                    if not isinstance(stage, str) or not stage:
                        raise ValueError("Expected a stage name")
                    if step == steps:
                        break
                else:
                    command = policy(obs, last)
                    if command is None:
                        return Result(reason="stop", steps=step, last=last)
                    action, kwargs = command
                    stage = action
            finally:
                deciding.reset(token)
            decided = perf_counter()
            del obs
            result = robot._action(action, (), kwargs)
            last = Result(
                stage=stage,
                action=action,
                result=result,
                sample_ms=1000 * (ready - start),
                decision_ms=1000 * (decided - ready),
                action_ms=1000 * (perf_counter() - decided),
            )
            if job:
                job.steps, job.last = step + 1, last
            if staged:
                if not stages or stages[-1].stage != stage:
                    stages.append(Result(stage=stage, steps=0, elapsed_ms=0.0))
                stages[-1]["steps"] += 1
                stages[-1]["elapsed_ms"] += (
                    last.sample_ms + last.decision_ms + last.action_ms
                )
            if isinstance(result, dict) and result.get("ok") is False:
                return Result(reason="failed", steps=step + 1, last=last, stages=stages)
        return Result(reason="limit", steps=steps, last=last, stages=stages)
    finally:
        if program is not None:
            token = deciding.set(True)
            try:
                program.close()
            finally:
                deciding.reset(token)
