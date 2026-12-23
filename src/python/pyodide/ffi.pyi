from collections.abc import Awaitable
from typing import TypeVar

_T = TypeVar("_T")
jsnull: object

def can_run_sync() -> bool: ...
def run_sync(awaitable: Awaitable[_T]) -> _T: ...
