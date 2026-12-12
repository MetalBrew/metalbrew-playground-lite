# QP End-Effector Tracking

Draw a small circle in the YZ plane with the right arm while keeping its orientation fixed. Python sets targets, QP inverse kinematics computes joint positions and the SDK drives the dynamics.

## Compare the solution with execution

The actual end effector may lag behind the IK target. Use the 3D gizmo to move or rotate the circle’s reference pose and watch the arm respond.
