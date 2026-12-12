# 3D Workspace Estimation

How far away should a table be? Can the robot reach a tool at its side? Sample joint positions within limits and use forward kinematics to build a 3D point cloud of end-effector reach.

## Explore by sampling joints

Read joint ranges through the SDK, generate poses using SciPy’s **low-discrepancy Halton sequence**, then compute end-effector positions with MuJoCo. Start with 4,096 samples while other joints stay at home. Change `group` to compare arms.

Independent model queries keep the visible robot still. Python, NumPy and SciPy compute the point cloud and convex hull in your browser.

## Interpreting the cloud and hull

The point cloud shows sampled reachable positions and their coordinate ranges. The hull gives an envelope and volume estimate. More samples refine the boundary, but **the convex hull fills concavities and holes**, so some enclosed points may be unreachable.

This position-only estimate includes self-collisions and allows any orientation. For a task, check tool orientation, collisions, joint margins and path continuity.

Try 8,192 samples. Compare the cloud, hull volume and computation time, then switch arms. Use these results as a first pass at task layout.
