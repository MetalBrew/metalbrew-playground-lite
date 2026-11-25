import { icon } from './runtime.js';

export const stepIndicator = () => `<span class="step-indicator" aria-hidden="true">${icon('loading', 17)}${icon('check', 17)}</span>`;
