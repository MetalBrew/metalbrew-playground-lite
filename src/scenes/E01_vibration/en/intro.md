# Fixed-Frequency Vibration

A joint following a small sinusoidal command may move less, lag or oscillate as frequency increases. Measure the dynamic response to understand bandwidth, phase lag and mechanical behavior.

## From commands to motion

Use the **MetalBrew SDK dynamics interface** to move the right elbow of a dual-arm model. Ease into the working pose, then add a sinusoidal position reference and its velocity. Joint control and gravity feedforward produce motor torque. MuJoCo advances the simulation and provides actual feedback.

Log reference position, measured position, velocity and torque on the simulation clock. Frequency and time follow physics time even if browser load slows the simulation.

## Reading the curves

Record eight cycles, discard the first four for startup and fit sine, cosine and constant terms by least squares. **Measured amplitude divided by reference amplitude** shows tracking gain. **Phase difference** measures lag. The ratio of velocity to torque amplitude estimates mechanical admittance at this operating point.

Control gains, inertia, damping and gravity compensation all affect the result. A single curve cannot isolate the mechanical contribution.

## Explore further

Keep amplitude small and compare 0.5, 1 and 2 Hz. Then adjust gains and compare tracking. Joint limits or collisions distort a periodic response. Extend the same method to a frequency sweep.
