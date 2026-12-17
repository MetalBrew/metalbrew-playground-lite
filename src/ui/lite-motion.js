let reducedMotion;

export const motion = {
  scene: { duration: 200 },
  loadingExit: { duration: 220, easing: 'cubic-bezier(.2,.8,.2,1)' },
  workspaceSidebar: { duration: 560, delay: 95, easing: 'cubic-bezier(.22,.68,.24,1)' },
  loadingDelay: 500,
  resize: { duration: 280, easing: 'cubic-bezier(.25,.1,.35,1)' },
  panel: { duration: 280, easing: 'cubic-bezier(.2,.8,.2,1)' },
  layout: { duration: 420, easing: 'cubic-bezier(.2,.8,.2,1)' },
  reduced: () => (reducedMotion ??= matchMedia('(prefers-reduced-motion: reduce)')).matches,
};
