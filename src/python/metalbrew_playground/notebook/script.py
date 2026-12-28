"""Plain Python in a namespace that can become the Notebook user module."""

import ast
import sys
from types import ModuleType

from metalbrew_packages import load_imports, prepare
from pyodide.code import eval_code_async

module = ModuleType("__main__")
count = 1


def reset(real=False):
    global count
    count = 1
    module.__dict__.clear()
    module.__dict__.update(__name__="__main__", __SIM__=not real, __REAL__=real)
    sys.modules["__main__"] = module


def execution_count():
    return count


def needs_notebook(source):
    # Inspect syntax only. A comment or string mentioning IPython must not
    # change how the script executes, and user code must never be retried.
    rich = {"IPython", "ipywidgets", "matplotlib", "pyodide_kernel"}
    try:
        tree = ast.parse(source)
    except SyntaxError:
        return any(line.lstrip().startswith(("%", "!", "?")) for line in source.splitlines())
    for node in ast.walk(tree):
        if isinstance(node, ast.ImportFrom) and (node.module or "").split(".")[0] in rich:
            return True
        if isinstance(node, ast.Import) and any(alias.name.split(".")[0] in rich for alias in node.names):
            return True
        if (
            isinstance(node, ast.Call)
            and isinstance(node.func, ast.Name)
            and node.func.id in ("display", "get_ipython")
        ):
            return True
    return False


async def execute(source, cell, request):
    global count
    count += 1
    code = await prepare(source)
    await load_imports(code)
    try:
        result = await eval_code_async(code, globals=module.__dict__)
        if result is not None:
            module._ = result
            print(repr(result))
        return True
    finally:
        sys.stdout.flush()
        sys.stderr.flush()
