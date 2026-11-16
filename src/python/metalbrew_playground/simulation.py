import numpy as np

from ._session import Session


class Simulation(Session):
    def apply_joint_torque(self, torque):
        self.transport.externalJoint(np.asarray(torque, dtype=float).tolist())

    def apply_wrench(self, site, force, torque=(0, 0, 0)):
        self.transport.externalWrench(site, list(force), list(torque))

    def external_torque(self):
        return np.array(self.transport.externalTorque().to_py())

    def constraint_reaction(self):
        return np.array(self.transport.constraintReaction().to_py())

    def contacts(self):
        return self.transport.contacts().to_py()
