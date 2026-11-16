import base64
import inspect
import io
import json
from types import SimpleNamespace

from _metalbrew_playground import emit

_registry = {}
_roots = {}
_serial = 0
_cell = None


def begin(cell):
    global _cell
    _cell = cell
    for key in [key for key, widget in _registry.items() if widget.cell == cell]:
        del _registry[key]
    for key in [key for key, widget in _roots.items() if widget.cell == cell]:
        del _roots[key]
    emit(json.dumps({"remove_cell_widgets": cell}))


def clear():
    _registry.clear()
    _roots.clear()
    emit(json.dumps({"clear_widgets": True}))


def _bundle(value):
    if hasattr(value, "_repr_mimebundle_"):
        result = value._repr_mimebundle_()
        return result[0] if isinstance(result, tuple) else result
    if hasattr(value, "savefig") or hasattr(value, "save"):
        stream = io.BytesIO()
        if hasattr(value, "savefig"):
            value.savefig(stream, format="png", dpi=110, bbox_inches="tight")
        else:
            value.save(stream, format="PNG")
        return {"image/png": base64.b64encode(stream.getvalue()).decode()}
    if isinstance(value, dict) and any("/" in str(key) for key in value):
        return value
    return {"text/plain": str(value)}


def display(*values, display_id=None):
    for value in values:
        if isinstance(value, Widget):
            _roots[value.id] = value
            emit(json.dumps({"widget": value.tree()}))
        else:
            data = _bundle(value)
            if sum(len(str(item)) for item in data.values()) > 8_000_000:
                raise ValueError("单次输出不得超过 8 MB，请缩小图像或减少数据")
            emit(json.dumps({"data": data, "display_id": display_id}))


class Widget:
    kind = "Label"

    def __init__(self, value=None, description="", disabled=False, **options):
        global _serial
        _serial += 1
        self.id = f"widget-{_serial}"
        self.cell = _cell
        self._value = value
        self._disabled = disabled
        self.description = description
        self.options = options
        self.observers = []
        self.clicks = []
        _registry[self.id] = self

    @property
    def value(self):
        return self._value

    @value.setter
    def value(self, value):
        self._value = value
        self.refresh()

    @property
    def disabled(self):
        return self._disabled

    @disabled.setter
    def disabled(self, value):
        self._disabled = bool(value)
        self.refresh()

    def refresh(self):
        if self.id in _registry:
            emit(json.dumps({"update_widget": self.tree()}))

    def tree(self):
        return {
            "id": self.id,
            "kind": self.kind,
            "value": self.value,
            "description": self.description,
            "disabled": self.disabled,
            **self.options,
        }

    def observe(self, handler, names="value"):
        if names != "value":
            raise ValueError("当前仅支持 value 变化")
        self.observers.append(handler)

    def on_click(self, handler):
        self.clicks.append(handler)


class Text(Widget):
    kind = "Text"

    def __init__(self, value="", **kwargs):
        super().__init__(value=str(value), **kwargs)


class Dropdown(Widget):
    kind = "Dropdown"

    def __init__(self, options=(), value=None, **kwargs):
        options = list(options)
        super().__init__(
            value=options[0] if value is None and options else value,
            options=options,
            **kwargs,
        )


class FloatSlider(Widget):
    kind = "FloatSlider"

    def __init__(self, value=0.0, min=0.0, max=1.0, step=0.01, **kwargs):
        super().__init__(value=value, min=min, max=max, step=step, **kwargs)


class IntSlider(FloatSlider):
    kind = "IntSlider"


class Checkbox(Widget):
    kind = "Checkbox"

    def __init__(self, value=False, **kwargs):
        super().__init__(value=bool(value), **kwargs)


class Button(Widget):
    kind = "Button"


class Label(Widget):
    kind = "Label"


class Output(Widget):
    kind = "Output"

    def append_stdout(self, text):
        self.value = (self.value or "") + str(text)

    def clear_output(self):
        self.value = ""


class VBox(Widget):
    kind = "VBox"

    def __init__(self, children=(), **kwargs):
        super().__init__(**kwargs)
        self.children = list(children)

    def tree(self):
        return {**super().tree(), "children": [child.tree() for child in self.children]}


class HBox(VBox):
    kind = "HBox"


widgets = SimpleNamespace(
    **{
        cls.__name__: cls
        for cls in (
            Text,
            Dropdown,
            FloatSlider,
            IntSlider,
            Checkbox,
            Button,
            Label,
            Output,
            VBox,
            HBox,
        )
    }
)


async def dispatch(event):
    global _cell
    event = json.loads(event)
    widget = _registry.get(event["widget"])
    if widget is None or widget.disabled:
        return
    _cell = widget.cell
    if event["event"] == "click":
        calls = [(callback, widget) for callback in widget.clicks]
    else:
        value = event.get("value")
        if widget.kind == "Dropdown" and value not in widget.options["options"]:
            raise ValueError("无效选项")
        if widget.kind in ("FloatSlider", "IntSlider"):
            value = max(widget.options["min"], min(widget.options["max"], float(value)))
            if widget.kind == "IntSlider":
                value = int(value)
        old = widget.value
        widget.value = value
        change = {
            "name": "value",
            "old": old,
            "new": value,
            "owner": widget,
            "type": "change",
        }
        calls = [(callback, change) for callback in widget.observers]
    try:
        for callback, argument in calls:
            result = callback(argument)
            if inspect.isawaitable(result):
                await result
    finally:
        for root in _roots.values():
            root.refresh()


def install():
    try:
        import matplotlib

        matplotlib.use("module://metalbrew_playground.notebook.plot")
    except ImportError:
        pass
