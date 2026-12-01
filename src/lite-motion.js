export const motion = {
  resize: { duration: 280, easing: 'cubic-bezier(.25,.1,.35,1)' },
  panel: { duration: 280, easing: 'cubic-bezier(.2,.8,.2,1)' },
  layout: { duration: 420, easing: 'cubic-bezier(.2,.8,.2,1)' },
  reduced: () => matchMedia('(prefers-reduced-motion: reduce)').matches,
};
