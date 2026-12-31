# 视觉定位 / Visual localization

Use observe(position,target) for independent SIM views in world metres without moving the user's camera.
Keep images clean unless the user asks for markers. Use calibrated SDK frames for control.
For a resized Notebook preview, map pixel centres back to frame.rgb before sampling depth.
Use (x + 0.5) * W / w - 0.5 and the same formula for y, with the current frame size W×H and the received image size w×h.
B10_tags and C01_tag_pick show tag transforms.
Treat occlusion and reprojection errors as measurements, not automatic stops.

For the following APIs use `from metalbrew import RUA`, `robot=RUA(instance=robot_id)` and
`f=robot.look("left",grid=True)`. The grid uses source pixels. Use `robot.camera("left")` for silent capture.
Use robot.estimate(id, (f, mask)) with a calibrated instance mask, or pass robot.segment(f, at=xy)
as the pair. Add (g, other_mask) for the same static instance in another calibrated view. Inspect iou
and depth_error_m per view. Rotation about a declared symmetry axis can be ambiguous.
For small changes, initial=r["pose"] skips the orientation search. With a nearby base-frame model
origin (metres, wxyz), robot.pose can refine directly against grayscale edges.
Account for tag offsets, units and axes. robot.models() lists authorized shapes; regular chat and Notebook
also accept robot.model("scene/models/part.step").
Use masks, landmarks, triangulation or an independent contour when needed; low residual alone does not prove a
pose.
