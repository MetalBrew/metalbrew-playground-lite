from ._browser import BrowserBackend


def available_devices(*, robot=None):
    info = BrowserBackend().device_info()
    if robot is not None and info["robot"] != robot:
        raise ValueError(
            f"The service is running {info['robot']}; this application requires {robot}"
        )
    return frozenset(info["devices"])
