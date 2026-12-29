export const defaultIK = 'keyik';
export const ikSolvers = { keyik: 'KeyIK', policyik: 'PolicyIK' };

export function availableIK(mode) {
  return typeof mode === 'string' && Object.hasOwn(ikSolvers, mode);
}

export function requireIK(mode) {
  if (!availableIK(mode)) throw Error('Unavailable IK solver: ' + mode);
  return mode;
}
