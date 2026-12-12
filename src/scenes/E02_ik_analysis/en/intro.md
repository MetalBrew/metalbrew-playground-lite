# Neural IK Frequency and Error

Teleoperation targets change continuously. Occasional slow solves can interrupt control even with a fast average. Examine **solve time, tail latency and pose error** in your browser.

## Measure wrist IK

`Runtime.ik()` uses Locus for wrist targets. Trace a circle of radius 30 mm with the right wrist at fixed orientation. Warm up with one solve before timing successive targets.

Time each complete SDK call. Apply the solved angles to a matching MuJoCo model to independently measure position and rotation error. This experiment only queries models and computes angles.

## Beyond the average

Inspect mean and P99 latency, missed deadlines and mean and maximum position error. A histogram highlights slow solves. Error curves reveal difficult targets. The 30 Hz setting defines a **time budget** for comparison without pacing execution.

Results depend on browser, hardware, model, warm-up and other page activity. Physical robot control frequency requires separate measurement.

Increase the radius to explore errors near workspace boundaries. Repeat to compare warmed-up latency distributions.
