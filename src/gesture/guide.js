import { motion } from '../ui/lite-motion.js';
import { msg } from '../locales/index.js';
import Brightness from '@icon-park/svg/es/icons/Brightness';
import Camera from '@icon-park/svg/es/icons/Camera';
import SurveillanceCamerasOne from '@icon-park/svg/es/icons/SurveillanceCamerasOne';
import DirectionAdjustmentThree from '@icon-park/svg/es/icons/DirectionAdjustmentThree';
import Move from '@icon-park/svg/es/icons/Move';
import Five from '@icon-park/svg/es/icons/Five';
import FiveFive from '@icon-park/svg/es/icons/FiveFive';
import Rectangle from '@icon-park/svg/es/icons/Rectangle';
import Close from '@icon-park/svg/es/icons/Close';
import { icon } from '../ui/lite-icons.js';
import { gestureGlyph } from './graphics.js';
import illustration from './gathered-fingers.svg?raw';

const glyph = gestureGlyph;
const row = (art, ...lines) =>
  `<div class="gesture-guide-row"><div class="gesture-guide-art" aria-hidden="true">${art}</div><div class="gesture-guide-copy">${lines.join('<br>')}</div></div>`;
const steps = [
  row(
    `<div class="gesture-guide-light">${glyph(Brightness, 47, 3.4)}${glyph(Camera, 34, 3.5)}</div>`,
    msg.gestures.lighting,
    msg.gestures.lightingEmphasis,
  ),
  row(
    `<div class="gesture-guide-one-hand">${glyph(Five, 39, 3.5)}${glyph(Five, 39, 3.5)}${glyph(Close, 18, 5)}</div>`,
    msg.gestures.oneHand,
    msg.gestures.handEmphasis,
  ) +
    row(
      `<div class="gesture-guide-distance">${glyph(SurveillanceCamerasOne, 36, 3.5)}<span>30cm</span></div>`,
      msg.gestures.distance,
    ),
  row(
    `<div class="gesture-guide-pose">${illustration}${glyph(DirectionAdjustmentThree, 29, 4)}</div>`,
    msg.gestures.faceCamera,
    msg.gestures.pinch,
    msg.gestures.start,
  ),
  row(
    `<div class="gesture-guide-frame">${glyph(Rectangle, 44, 2.7)}${glyph(FiveFive, 27, 3.5)}</div>`,
    msg.gestures.center,
    msg.gestures.centerEmphasis,
  ) + row(glyph(Move, 38, 3.4), msg.gestures.smallSteps),
];

export function createGestureGuide() {
  const guide = document.createElement('aside');
  guide.className = 'gesture-guide';
  guide.id = 'gesture-guide';
  guide.setAttribute('aria-label', msg.gestures.guideTitle);
  guide.innerHTML = `<div class="gesture-guide-top"><strong>${msg.gestures.guide} <span data-guide-index></span></strong><button type="button" class="panel-close" data-guide-close aria-label="${msg.gestures.close}">${icon('close', 17)}</button></div>
    <div class="gesture-guide-content" aria-live="polite"></div>
    <div class="gesture-guide-actions"><button type="button" data-guide-prev>${msg.gestures.previous}</button><button type="button" class="primary" data-guide-next></button></div>`;

  const content = guide.querySelector('.gesture-guide-content');
  const index = guide.querySelector('[data-guide-index]');
  const prev = guide.querySelector('[data-guide-prev]');
  const next = guide.querySelector('[data-guide-next]');
  const transition = { duration: 245, easing: 'cubic-bezier(.2,.8,.2,1)' };
  let step = 0,
    slot,
    trigger,
    resize,
    enter;

  function render(direction = 0) {
    const before = guide.getBoundingClientRect().height;
    resize?.cancel();
    const outgoing = content.lastElementChild;
    const incoming = document.createElement('div');
    incoming.className = 'gesture-guide-page';
    incoming.innerHTML = steps[step];
    index.textContent = `${step + 1}/${steps.length}`;
    prev.disabled = step === 0;
    prev.setAttribute('aria-hidden', String(prev.disabled));
    prev.parentElement.classList.toggle('is-first', prev.disabled);
    next.textContent = step === steps.length - 1 ? msg.gestures.finish : msg.gestures.next;

    if (motion.reduced() || !direction || !outgoing) {
      enter?.cancel();
      content.replaceChildren(incoming);
      return;
    }
    const { opacity, translate } = getComputedStyle(outgoing);
    enter?.cancel();
    outgoing.inert = true;
    outgoing.classList.add('gesture-guide-out');
    content.append(incoming);
    const after = guide.getBoundingClientRect().height;
    if (before !== after)
      resize = guide.animate([{ height: `${before}px` }, { height: `${after}px` }], transition);
    enter = incoming.animate(
      [
        { opacity: 0, translate: `${direction * 26}px 0` },
        { opacity: 1, translate: '0 0' },
      ],
      transition,
    );
    outgoing
      .animate(
        [
          { opacity, translate },
          { opacity: 0, translate: `${-direction * 22}px 0` },
        ],
        transition,
      )
      .finished.then(
        () => outgoing.remove(),
        () => outgoing.remove(),
      );
  }

  function setOpen(value) {
    slot.dataset.visible = String(value);
    slot.inert = !value;
    trigger.disabled = value;
    trigger.setAttribute('aria-expanded', String(value));
  }

  function close(restore) {
    resize?.cancel();
    enter?.cancel();
    setOpen(false);
    if (restore) trigger.focus({ preventScroll: true });
  }

  function open(focus) {
    step = 0;
    render();
    setOpen(true);
    if (focus) {
      guide.scrollIntoView({ block: 'nearest' });
      next.focus({ preventScroll: true });
    }
  }

  guide.querySelector('[data-guide-close]').onclick = () => close(true);
  guide.onkeydown = (event) => {
    if (event.key === 'Escape') close(true);
  };
  next.onclick = () => {
    if (step === steps.length - 1) close(true);
    else {
      step++;
      render(1);
    }
  };
  prev.onclick = () => {
    step--;
    render(-1);
    if (!step) next.focus({ preventScroll: true });
  };

  return {
    mount(container, button) {
      slot = container;
      trigger = button;
      slot.firstElementChild.firstElementChild.append(guide);
      button.setAttribute('aria-controls', guide.id);
      setOpen(false);
      button.onclick = () => open(true);
    },
    open,
    dispose() {
      close(false);
      trigger.onclick = null;
      guide.remove();
      slot = trigger = null;
    },
  };
}
