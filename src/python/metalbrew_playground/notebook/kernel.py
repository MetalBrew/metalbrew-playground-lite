import json
from base64 import b64decode, b64encode
from contextvars import ContextVar
from struct import unpack_from

import pyodide_kernel as lite
from ipywidgets import Widget
from metalbrew_output import publish
from metalbrew_packages import load_imports, prepare
from metalbrew_script import sdk_hint
from metalbrew_sdk.web.messages import messages
from pyodide_kernel import kernel as lite_kernel
from pyodide_kernel.jsonutil import json_clean

shell = lite.ipython_shell
kernel = lite.kernel_instance
context = ContextVar("notebook_request", default=(None, None))
kernel.get_parent = lambda: {"header": {"msg_id": context.get()[1]}}
lite_kernel._load_packages_from_imports = load_imports


def camera_png(frame):
    png = frame._repr_png_()
    height, width = frame.rgb.shape[:2]
    # PNG IHDR gives the encoded size, including rounding of odd crop dimensions.
    preview = unpack_from(">II", png, 16)
    return png, {"frameSize": [width, height], "previewSize": list(preview)}


shell.display_formatter.formatters["image/png"].for_type_by_name(
    "metalbrew_sdk.camera.frame", "CameraFrame", camera_png
)


def binary(value):
    if isinstance(value, (bytes, bytearray, memoryview)):
        return b64encode(value).decode("ascii")
    raise TypeError(f"Cannot serialize Notebook output of type {type(value).__name__}")


def send(kind, content, metadata=None, buffers=None):
    if kind in ("display_data", "update_display_data", "execute_result"):
        for key, value in content["data"].items():
            if key.startswith("image/") and isinstance(
                value, (bytes, bytearray, memoryview)
            ):
                content["data"][key] = binary(value)
    payload = json.dumps(
        {
            "kind": kind,
            "cell": context.get()[0],
            "parent": context.get()[1],
            "content": json_clean(content),
            "metadata": json_clean(metadata or {}),
            "buffers": buffers or [],
        },
        default=binary,
    )
    if (
        kind in ("display_data", "update_display_data", "execute_result")
        and len(payload) > 8_000_000
    ):
        raise ValueError(messages["output"])
    publish(payload)


def stream(name, text):
    if text:
        send("stream", {"name": name, "text": text})


def display(kind, data, metadata, transient=None):
    send(
        kind,
        {"data": data, "metadata": metadata or {}, "transient": transient or {}},
    )


def result(count, data, metadata):
    send(
        "execute_result",
        {"execution_count": count, "data": data, "metadata": metadata or {}},
    )


def comm(kind, content, metadata, ident, buffers):
    send(kind, content, metadata, buffers)


lite.stdout_stream.publish_stream_callback = stream
lite.stderr_stream.publish_stream_callback = stream
shell.display_pub.display_data_callback = lambda *args: display("display_data", *args)
shell.display_pub.update_display_data_callback = lambda *args: display(
    "update_display_data", *args
)
shell.display_pub.clear_output_callback = lambda wait: send(
    "clear_output", {"wait": wait}
)
shell.displayhook.publish_execution_result = result
shell.send_comm = comm


def reset(real=False):
    Widget.close_all()
    shell.reset(new_session=False)
    shell.user_ns.update(__SIM__=not real, __REAL__=real)


def adopt():
    from metalbrew_script import count, module

    shell.user_module = module
    shell.user_ns = module.__dict__
    shell.ns_table.update(user_global=shell.user_global_ns, user_local=shell.user_ns)
    shell.init_sys_modules()
    existing = shell.user_ns.copy()
    shell.init_user_ns()
    shell.user_ns.update(existing)
    shell.execution_count = count


def execution_count():
    return shell.execution_count


async def execute(source, cell, request):
    token = context.set((cell, request))
    try:
        reply = await kernel.run(await prepare(source))
        if reply["status"] == "error":
            if hint := sdk_hint(source, reply["evalue"]):
                reply["traceback"].append("MetalBrew SDK → " + hint)
            send("error", {key: reply[key] for key in ("ename", "evalue", "traceback")})
            return False
        for entry in reply["payload"]:
            if entry.get("source") == "page" and entry.get("data"):
                display("display_data", entry["data"], {})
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
