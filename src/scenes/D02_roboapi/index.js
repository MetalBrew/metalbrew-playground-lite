import { locale } from '../../language.js';
import zhIntro from './zh/intro.md?raw';
import enIntro from './en/intro.md?raw';

export const intro = { zh: zhIntro, en: enIntro }[locale];
export { createRoboPanel } from '../../roboapi/index.js';
