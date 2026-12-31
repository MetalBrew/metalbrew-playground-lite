"""Synchronous RUA for the general Agent and Notebook Python kernel."""

import json

from metalbrew_output import preview
from metalbrew_sdk.rua import Result

from .views import (
    RobotViews,
    as_image,
    brief,
    channel_name,
    encode_image,
    hand_feedback,
    model_size,
)


class Observation(Result):
    def __repr__(self):
        return f"Observation({self.instance}, t={self.time})"


class RUA(RobotViews):
    def __init__(self, *, instance=None, ik="keyik", call=None, display=None):
        """Bind one existing robot by ID, defaulting to the current selection."""

        def show(image, *, instance=None, resized=None, **metadata):
            if display is not None:
                return display(image)
            picture = as_image(image)
            metadata.update(
                instance=instance or getattr(self, "instance", None),
                resized=model_size(resized),
            )
            preview(
                encode_image(picture),
                picture.width,
                picture.height,
                json.dumps(metadata, default=lambda v: v.tolist()),
            )

        super().__init__(instance=instance, call=call, display=show)
        self.ik = ik
        dispatch = self.request

        def request(op, **args):
            if op in ("goto", "arc") and call is None:
                args["ik"] = self.ik
            if "cam" in args:
                args["cam"] = channel_name(args["cam"])
            return dispatch(op, **args)

        self.request = request

    def observe(self, cam=None, *, crop=None, resized=None):
        """Print concise feedback, optionally show a view and return the full state."""
        state = Observation(self.state(hands=True))
        hand_feedback(state)
        print(
            state.instance,
            state.backend,
            "t_s",
            brief(state.time),
            "cameras",
            list(state.cameras),
        )
        if "lift" in state:
            print("lift m", brief(state.lift["height"]))
        for side, arm in state.arms.items():
            row = dict(arm)
            hand = state.hands.get(side)
            if hand is not None:
                if hand.angles is None:
                    row["error"] = hand.error
                elif hand.gaps is not None:
                    row["thumb_gaps_m"] = hand.gaps
            print(side, brief(row))
        if cam is not None:
            self.look(cam, crop=crop, tile=cam == "all", resized=resized)
        return state
