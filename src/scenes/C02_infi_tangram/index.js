import { locale } from '../../language.js';
import zhIntro from './zh/intro.md?raw';
import zhNotebook from './zh/notebook.ipynb?raw';
import enIntro from './en/intro.md?raw';
import enNotebook from './en/notebook.ipynb?raw';
import layout from './layout.py?raw';
import motion from './motion.py?raw';
import vision from './vision.py?raw';

export const intro = { zh: zhIntro, en: enIntro }[locale];
export const notebook = JSON.parse({ zh: zhNotebook, en: enNotebook }[locale]);
export const pythonModules = {
  'metalbrew_playground.scenes.C02_infi_tangram.layout': layout,
  'metalbrew_playground.scenes.C02_infi_tangram.motion': motion,
  'metalbrew_playground.scenes.C02_infi_tangram.vision': vision,
};
