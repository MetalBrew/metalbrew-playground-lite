"""Simulation-only MIT control and compliance experiments."""

import os

import numpy as np
from metalbrew_sdk.robot import Runtime

from .geometry import rotation_error, rotation_vector
from .kinematics import solve_qp
from .simulation import Simulation


def _label(en, zh):
    return zh if os.getenv("PLAYGROUND_LANGUAGE", "zh") == "zh" else en


def _track(state, position, velocity=0.0, kp=40.0, kd=5.0):
    state.command[0] = kp
    state.command[1] = kd
    state.target[:] = position
    state.command[3] = velocity


def _manual_torque(state, q):
    _track(state, q, kp=0, kd=0)
    return state.comp.tau(state.feedback[0], mode="q", out=state.command[4])


def _pose_error(current, desired):
    return np.r_[
        desired.position - current.position,
        rotation_error(current.rotation, desired.rotation),
    ]


def estimate_wrench(J, joint_torque, damping=1e-6):
    return np.linalg.solve(J @ J.T + damping * np.eye(6), J @ joint_torque)


class Admittance:
    """Virtual state persists until the parameter cell creates a new system."""

    def __init__(self, size, mass, damping, stiffness):
        self.mass = mass
        self.damping = damping
        self.stiffness = stiffness
        self.velocity = np.zeros(size)
        self.offset = np.zeros(size)

    def integrate(self, load, dt):
        acceleration = (
            load - self.damping * self.velocity - self.stiffness * self.offset
        ) / self.mass
        self.velocity += dt * acceleration
        self.offset += dt * self.velocity
        return self.offset


class Dynamics(Simulation):
    def __init__(self, hz=100, *, mode="q"):
        self._runtime = Runtime(backend="sim", state_machine=False)
        super().__init__(self._runtime)
        self.control = self._runtime.prepare(
            control_hz=hz,
            position_control=False,
            mode="none" if mode is None else mode,
            compensation_source="command" if mode == "qd" else "feedback",
        )
        if mode is None:
            self.control.mode = None
        self.dt = self.control.dt
        self._gravity_prepared = False

    @property
    def elbow(self):
        return self.model.joints["right_elbow_joint"]

    def summary(self):
        state = self.snapshot()
        print(_label("Experiment ended at", "实验结束于"), f"{state.time:.2f} s")
        print(_label("Final joint positions [rad]", "最终关节位置 [rad]："), state.qpos.round(4))

    def _period(self, interval):
        return max(1, round(interval / self.dt))

    async def run(self, step, duration, *, home=True):
        runtime, control = self._runtime, self.control
        async with runtime.session(control):
            if home:
                initial = control.target.copy()
                displacement = self.model.home - initial

                def approach(state):
                    u = min(state.active_elapsed / 1.5, 1)
                    position = initial + (u * u * (3 - 2 * u)) * displacement
                    velocity = (4 * u * (1 - u)) * displacement
                    _track(state, position, velocity)
                    if state.mode is None:
                        state.comp.tau(state.feedback[0], mode="q", out=state.command[4])

                await runtime.run(control, approach, duration=1.5)
            await runtime.run(control, step, duration=duration)

    async def monitor(self, duration, interval):
        every = self._period(interval)
        elbow = self.elbow
        label = _label("Right elbow", "右肘")

        def step(state):
            if state.index % every == 0:
                print(f"t={state.active_elapsed:.2f} s  {label}={state.q[elbow]:.3f} rad")

        await self.run(step, duration, home=False)

    async def position(self, duration, reference, *, interval=0.5, home=False, kp=None, report=None):
        """Track elbow displacement from the starting pose or the model home."""
        every = self._period(interval)
        elbow = self.elbow
        origin = self.model.home if home else self.snapshot().qpos
        initial = origin[elbow]
        errors = []
        message = _label(
            "t={:.2f} s  Target={:.3f}  Measured={:.3f} rad",
            "t={:.2f} s  目标={:.3f}  实际={:.3f} rad",
        )

        def step(state):
            if home:
                _track(state, origin)
            if kp is not None:
                state.command[0, elbow] = kp
            t = state.active_elapsed
            target = initial + reference(t)
            state.target[elbow] = target
            if report is None:
                angle = state.q[elbow]
                errors.append(target - angle)
                if state.index % every == 0:
                    print(message.format(t, target, angle))
            elif state.index % every == 0:
                report(state)

        await self.run(step, duration, home=home)
        if report is None:
            return errors

    async def velocity(self, duration, reference, *, kp, kd, margin):
        model, elbow = self.model, self.elbow
        every = self._period(0.5)
        gains = np.full(model.n, kp, dtype=float)
        gains[elbow] = 0
        message = _label(
            "Target velocity={:.3f}  Measured={:.3f} rad/s",
            "目标速度={:.3f}  实际={:.3f} rad/s",
        )

        def step(state):
            q, dq, _ = state.read()
            speed = reference(state.active_elapsed)
            if q[elbow] > model.upper[elbow] - margin:
                speed = min(0, speed)
            if q[elbow] < model.lower[elbow] + margin:
                speed = max(0, speed)
            _track(state, model.home, kp=gains, kd=kd)
            state.command[3, elbow] = speed
            if state.index % every == 0:
                print(message.format(speed, dq[elbow]))

        await self.run(step, duration)

    async def torque(self, duration, amplitude, *, kp, kd, wrist_kd):
        model, elbow = self.model, self.elbow
        every = self._period(0.5)
        damping = np.full(model.n, kd, dtype=float)
        for arm in ("right_arm", "left_arm"):
            damping[model.groups[arm][-3:]] = wrist_kd
        message = _label(
            "Right elbow torque={:.3f} N·m  Angle={:.3f} rad",
            "右肘力矩指令={:.3f} N·m  角度={:.3f} rad",
        )

        def step(state):
            q, dq, _ = state.read()
            torque = _manual_torque(state, q)
            torque += kp * (model.home - q) - damping * dq
            torque[elbow] += amplitude * np.sin(state.active_elapsed)
            if state.index % every == 0:
                print(message.format(torque[elbow], q[elbow]))

        await self.run(step, duration)

    async def gravity(self, duration, compensation, velocity_damping):
        every = self._period(0.5)
        label = _label("Compensation torque [N·m]", "补偿力矩 [N·m]：")

        def step(state):
            q, dq, _ = state.read()
            torque = _manual_torque(state, q)
            torque *= compensation
            torque -= velocity_damping * dq
            if state.index % every == 0:
                print(label, torque.round(3))

        await self.run(step, duration, home=not self._gravity_prepared)
        self._gravity_prepared = True

    async def circle(
        self, duration, site, radius, angular_speed, max_velocity,
        *, weights, damping, posture_weight, gain,
    ):
        model = self.model
        every = self._period(0.5)
        weights = np.asarray(weights)
        regularization = (damping + posture_weight) * np.eye(model.n)
        message = _label("Tracking error {:.2f} mm", "末端跟踪误差：{:.2f} mm")

        def step(state):
            q = state.q
            phase = angular_speed * state.active_elapsed
            target = self.target(site)
            target.position[1] += radius * np.sin(phase)
            target.position[2] += radius * (1 - np.cos(phase))
            error = _pose_error(model.site_pose(site, q), target)
            J = weights[:, None] * model.site_jacobian(site, q)
            desired_velocity = weights * error * gain
            H = J.T @ J + regularization
            f = -J.T @ desired_velocity + posture_weight * (q - model.home)
            lower = np.maximum(-max_velocity, (model.lower - q) / state.dt)
            upper = np.minimum(max_velocity, (model.upper - q) / state.dt)
            velocity = solve_qp(model, H, f, lower, upper)
            _track(state, q + state.dt * velocity, velocity)
            if state.index % every == 0:
                print(message.format(1000 * np.linalg.norm(error[:3])))

        await self.run(step, duration)

    async def joint_impedance(self, duration, stiffness, damping, amplitude, *, admittance=None):
        model, elbow = self.model, self.elbow
        external = np.zeros(model.n)
        every = self._period(0.5)
        if admittance is None:
            message = _label(
                "External torque={:.3f} N·m  Offset={:.4f} rad",
                "外力矩={:.3f} N·m  偏移={:.4f} rad",
            )
        else:
            message = _label(
                "Admittance offset={:.4f} rad  Actual offset={:.4f} rad",
                "导纳偏移={:.4f} rad  实际偏移={:.4f} rad",
            )

        def step(state):
            external[elbow] = amplitude * np.sin(state.active_elapsed)
            self.apply_joint_torque(external)
            if admittance is None:
                _track(state, model.home, kp=stiffness, kd=damping)
                signal = external
            else:
                signal = admittance.integrate(self.external_torque(), state.dt)
                position = np.clip(model.home + signal, model.lower, model.upper)
                _track(state, position, admittance.velocity, stiffness, damping)
            if state.index % every == 0:
                print(message.format(signal[elbow], state.q[elbow] - model.home[elbow]))

        await self.run(step, duration)

    async def cartesian_impedance(
        self, duration, site, stiffness, damping, *, force, torque=0.0,
        admittance=None, wrench_damping=1e-6,
    ):
        every = self._period(0.5)
        message = _label(
            "Position error={:.2f} mm  Force={} N",
            "位置误差={:.2f} mm  末端作用力={} N",
        )

        def step(state):
            q, dq, _ = state.read()
            wave = np.sin(state.active_elapsed)
            desired = self.target(site)
            J = self.model.site_jacobian(site, q)
            if admittance is not None:
                self.apply_wrench(site, [0, 0, force * wave], [0, 0, torque * wave])
                load = estimate_wrench(J, self.external_torque(), wrench_damping)
                offset = admittance.integrate(load, state.dt)
                desired.position += offset[:3]
                desired.rotation = rotation_vector(offset[3:]) @ desired.rotation
            current = self.model.site_pose(site, q)
            error = _pose_error(current, desired)
            wrench = stiffness * error - damping * (J @ dq)
            command = _manual_torque(state, q)
            command += J.T @ wrench
            if admittance is None:
                self.apply_wrench(site, [0, 0, force * wave], [0, 0, torque * wave])
            if state.index % every == 0:
                if admittance is None:
                    print(message.format(1000 * np.linalg.norm(error[:3]), wrench[:3].round(2)))
                else:
                    print(_label("Admittance translation [mm]", "导纳平移 [mm]："), (1000 * offset[:3]).round(2))
                    print(_label("Actual end effector [m]", "实际末端 [m]："), current.position.round(3))

        await self.run(step, duration)