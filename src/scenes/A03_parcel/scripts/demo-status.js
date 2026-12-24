import { msg } from './messages.js';

export default [
  { label: () => msg.parcels.status, value: ({ beltSpeed }) => `${(beltSpeed || 0).toFixed(2)} m/s` },
];
