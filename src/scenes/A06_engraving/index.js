import source from './notebook.ipynb?raw';
import intro from './intro.md?raw';
import io from './io.py?raw';
import geometry from './geometry.py?raw';
export const notebook = JSON.parse(source);
export { intro };
export const pythonModules = {
  'metalbrew_playground.scenes.A06_engraving.io': io,
  'metalbrew_playground.scenes.A06_engraving.geometry': geometry,
};
