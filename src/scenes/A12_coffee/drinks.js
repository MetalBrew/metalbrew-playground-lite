import { msg } from '../../locales/index.js';
export const drinks = {
  espresso: { label: msg.coffee.espresso, mark: 'ESPRESSO', extract: 45, volume: 45, color: 0x643a24 },
  lungo: { label: msg.coffee.lungo, mark: 'LUNGO', extract: 95, volume: 95, color: 0x75462c },
  americano: { label: msg.coffee.americano, mark: 'AMERICANO', extract: 45, volume: 135, color: 0x573124 },
};

export const cupLimit = 3;

export const stages = {
  cup: msg.coffee.placeCup,
  select: msg.coffee.select,
  filled: msg.coffee.emptyCup,
  heating: msg.coffee.preheating,
  extracting: msg.coffee.brewing,
  diluting: msg.coffee.water,
  draining: msg.coffee.dripping,
  paused: msg.coffee.paused,
  transfer: msg.coffee.move,
  served: msg.coffee.served,
  empty: msg.coffee.empty,
  limit: msg.coffee.complete,
};

export function instruction(state) {
  switch (state.stage) {
    case 'cup': return state.misaligned ? msg.coffee.center : msg.coffee.place;
    case 'filled': return msg.coffee.replace;
    case 'paused': return msg.coffee.return;
    case 'transfer': return msg.coffee.upright;
    case 'served': return state.made === undefined ? msg.coffee.delivered : state.made < state.limit ? msg.coffee.another : '';
    case 'empty': return state.made < state.limit ? msg.coffee.continue : '';
    default: return '';
  }
}
