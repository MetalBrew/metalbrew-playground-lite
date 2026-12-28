let preference;
export const motionPreference = () => (preference ??= matchMedia('(prefers-reduced-motion: reduce)'));

export const motion = {
  scene: { duration: 200 },
  loadingExit: { duration: 220, easing: 'cubic-bezier(.2,.8,.2,1)' },
  loadingDelay: 500,
  loadingThreshold: 180,
  loadingFinish: 210,
  loadingFade: 260,
  homeReveal: { duration: 340, easing: 'cubic-bezier(.32,.08,.28,1)' },
  resize: { duration: 280, easing: 'cubic-bezier(.25,.1,.35,1)' },
  panel: { duration: 280, easing: 'cubic-bezier(.2,.8,.2,1)' },
  layout: { duration: 420, easing: 'cubic-bezier(.2,.8,.2,1)' },
  reduced: () => motionPreference().matches,
};
