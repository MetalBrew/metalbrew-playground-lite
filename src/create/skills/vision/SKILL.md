# 视觉定位 / Visual localization

Use observe(position,target) for independent SIM views in world metres without moving the user's camera.
Keep images clean unless the user asks for markers. Use calibrated SDK frames for control.
B10_tags and C01_tag_pick show tag transforms.
Treat occlusion and reprojection errors as measurements, not automatic stops.

For CAD use RUA.pose with a nearby base-frame model origin (metres, wxyz).
Account for tag offsets, units and axes. robot.models() lists authorized shapes; regular chat and Notebook
also accept robot.model("scene/models/part.step").
Use masks, landmarks, triangulation or an independent contour when needed; low residual alone does not prove a
pose.
