import json
from base64 import b64decode, b64encode
from contextvars import ContextVar

import pyodide_kernel as lite
from _metalbrew_packages import load_imports, prepare
from _metalbrew_playground import publish
from ipywidgets import Widget
from metalbrew_sdk._messages import messages
from pyodide_kernel import kernel as lite_kernel
from pyodide_kernel.jsonutil import json_clean

shell = lite.ipython_shell
kernel = lite.kernel_instance
context = ContextVar("notebook_request", default=(None, None))
kernel.get_parent = lambda: {"header": {"msg_id": context.get()[1]}}
lite_kernel._load_packages_from_imports = load_imports


def _binary(value):
    if isinstance(value, (bytes, bytearray, memoryview)):
        return b64encode(value).decode("ascii")
    raise TypeError(f"Cannot serialize Notebook output of type {type(value).__name__}")


def _send(kind, content, metadata=None, buffers=None):
    if kind in ("display_data", "update_display_data", "execute_result"):
        for key, value in content["data"].items():
            if key.startswith("image/") and isinstance(value, (bytes, bytearray, memoryview)):
                content["data"][key] = _binary(value)
    payload = json.dumps(
        {
            "kind": kind,
            "cell": context.get()[0],
            "parent": context.get()[1],
            "content": json_clean(content),
            "metadata": json_clean(metadata or {}),
            "buffers": buffers or [],
        },
        default=_binary,
    )
    if (
        kind in ("display_data", "update_display_data", "execute_result")
        and len(payload) > 8_000_000
    ):
        raise ValueError(messages["output"])
    publish(payload)


def _stream(name, text):
    if text:
        _send("stream", {"name": name, "text": text})


def _display(kind, data, metadata, transient=None):
    _send(
        kind,
        {"data": data, "metadata": metadata or {}, "transient": transient or {}},
    )


def _result(count, data, metadata):
    _send(
        "execute_result",
        {"execution_count": count, "data": data, "metadata": metadata or {}},
    )


def _comm(kind, content, metadata, ident, buffers):
    _send(kind, content, metadata, buffers)


lite.stdout_stream.publish_stream_callback = _stream
lite.stderr_stream.publish_stream_callback = _stream
shell.display_pub.display_data_callback = lambda *args: _display("display_data", *args)
shell.display_pub.update_display_data_callback = lambda *args: _display(
    "update_display_data", *args
)
shell.display_pub.clear_output_callback = lambda wait: _send(
    "clear_output", {"wait": wait}
)
shell.displayhook.publish_execution_result = _result
shell.send_comm = _comm


def reset(real=False):
    Widget.close_all()
    shell.reset(new_session=False)
    shell.user_ns.update(__SIM__=not real, __REAL__=real)


def execution_count():
    return shell.execution_count


async def execute(source, cell, request):
    token = context.set((cell, request))
    try:
        reply = await kernel.run(await prepare(source))
        if reply["status"] == "error":
            _send(
                "error", {key: reply[key] for key in ("ename", "evalue", "traceback")}
            )
            return False
        for entry in reply["payload"]:
            if entry.get("source") == "page" and entry.get("data"):
                _display("display_data", entry["data"], {})
        return True
    finally:
        context.reset(token)


def receive(payload, cell, request):
    message = json.loads(payload)
    if message["kind"] not in ("comm_open", "comm_msg", "comm_close"):
        return
    token = context.set((cell, request))
    try:
        buffers = [memoryview(b64decode(value)) for value in message.get("buffers", ())]
        handler = getattr(kernel.comm_manager, message["kind"])
        handler(
            None,
            None,
            {
                "content": message["content"],
                "metadata": message.get("metadata", {}),
                "buffers": buffers,
            },
        )
    finally:
        context.reset(token)
