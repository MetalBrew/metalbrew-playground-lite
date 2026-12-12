import source from './notebook.ipynb?raw';
import intro from './intro.md?raw';

export const notebook = JSON.parse(source);
export { intro };
