import { icon } from './runtime.js';
import './loading-step.css';

export const stepIndicator = () => `<span class="step-indicator" aria-hidden="true">${icon('loading', 17)}${icon('check', 17)}</span>`;
