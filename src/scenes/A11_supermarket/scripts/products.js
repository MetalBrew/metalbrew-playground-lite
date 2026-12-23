import { msg } from './messages.js';
import { asset } from '@lite/assets';


export const productName = (sku) => msg.products[sku];
export const productImage = (sku) => asset(sku + '.webp');
export const productKeys = Object.keys(msg.products);
