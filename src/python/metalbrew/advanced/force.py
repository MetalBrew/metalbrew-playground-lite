import numpy as np


def estimate_wrench(jacobian, joint_torque, damping=1e-6):
    return np.linalg.solve(
        jacobian @ jacobian.T + damping * np.eye(6), jacobian @ joint_torque
    )
