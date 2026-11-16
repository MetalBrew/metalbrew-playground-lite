from ._session import Session


def reset():
    Session().transport.reset()
