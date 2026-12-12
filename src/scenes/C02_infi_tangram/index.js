import source from './notebook.ipynb?raw';
import intro from './intro.md?raw';
import layout from './layout.py?raw';
import motion from './motion.py?raw';
import vision from './vision.py?raw';

export const notebook = JSON.parse(source);
export { intro };
export const pythonModules = {
  'metalbrew_playground.scenes.C02_infi_tangram.layout': layout,
  'metalbrew_playground.scenes.C02_infi_tangram.motion': motion,
  'metalbrew_playground.scenes.C02_infi_tangram.vision': vision,
};
