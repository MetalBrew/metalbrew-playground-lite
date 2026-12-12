import { manifest } from '../../runtime.js';
import catalog from '../../../scenarios/application_scenarios/supermarket/catalog.json';

export const productName = (sku) => catalog[sku].name;
export const productImage = (sku) => manifest[`scenes/A11_supermarket/${sku}.webp`].url;
export const productKeys = Object.keys(catalog);
