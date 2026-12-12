# Joint Position Control

Give the right elbow a moving target. Python generates the reference and the SDK turns position and velocity errors into torque.

## From target to motion

Higher stiffness drives stronger tracking. Higher damping reduces oscillation. Inertia, gravity and torque limits leave some error between the reference and the actual angle.
