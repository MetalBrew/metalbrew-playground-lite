# Joint Torque Control

Command torque directly and watch the dynamics determine angle and speed. A sinusoidal torque acts on the right elbow in addition to the holding torque.

## What determines the motion?

Python computes desired torque and the actuator applies it within the model limits. Gravity, damping and external disturbances all affect the next state.
