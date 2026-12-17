import { msg } from '../../locales/index.js';

export default [{ label: () => msg.demo.beltSpeed, value: ({ beltSpeed }) => `${(beltSpeed || 0).toFixed(2)} m/s` }];
