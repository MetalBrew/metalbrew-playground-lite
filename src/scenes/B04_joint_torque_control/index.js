import { locale } from '../../language.js';
import zhIntro from './zh/intro.md?raw';
import zhNotebook from './zh/notebook.ipynb?raw';
import enIntro from './en/intro.md?raw';
import enNotebook from './en/notebook.ipynb?raw';

export const intro = { zh: zhIntro, en: enIntro }[locale];
export const notebook = JSON.parse({ zh: zhNotebook, en: enNotebook }[locale]);
