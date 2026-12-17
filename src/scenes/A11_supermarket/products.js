import { msg } from '../../locales/index.js';
import { manifest } from '../resources.js';
import catalog from '../../../resources/scenes/A11_supermarket/catalog.json';

export const productName = (sku) => msg.products[sku];
export const productImage = (sku) => manifest[`scenes/A11_supermarket/${sku}.webp`].url;
export const productKeys = Object.keys(catalog);
