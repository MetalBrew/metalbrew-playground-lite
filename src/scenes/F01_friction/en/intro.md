# Motor Friction Identification

The torque needed at low speed can differ greatly from that at high speed. Model friction to inform low-speed control, compensation and tuning. A Python motor bench takes you through **data collection, model selection, fitting and evaluation**.

## A numerical experiment

Integrate single-motor dynamics with inertia and friction. A PI controller maintains several forward and reverse speeds. Average actual velocity and drive torque over steady intervals and add measurement noise. This Python experiment leaves the full page for code, data and plots without loading a 3D model.

To apply the workflow to a motor, replace simulated data with steady-speed feedback and reuse the fitting and comparison steps.

## Compare models on the same data

**Coulomb plus viscous friction** is simple. **Tanh** is continuous around zero. **Stribeck** captures the transition to sliding friction at low speed. Fit each direction separately to reveal asymmetry.

Check residuals and condition numbers as well as curves. Without low-speed data, extra parameters may be poorly constrained. A fitted low-speed peak does not directly measure breakaway torque.

Remove the slowest samples and compare curves and parameters. Suggested values are for inspection only. For real measurements, account for temperature, gearbox direction, sensor bias and steady interval selection.
