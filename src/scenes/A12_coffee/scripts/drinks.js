import { msg } from './messages.js';
export const drinks = {
  espresso: {
    get label() {
      return msg.coffee.espresso;
    },
    mark: 'ESPRESSO',
    extract: 45,
    volume: 45,
    color: 0x643a24,
  },
  lungo: {
    get label() {
      return msg.coffee.lungo;
    },
    mark: 'LUNGO',
    extract: 95,
    volume: 95,
    color: 0x75462c,
  },
  americano: {
    get label() {
      return msg.coffee.americano;
    },
    mark: 'AMERICANO',
    extract: 45,
    volume: 135,
    color: 0x573124,
  },
};

export const cupLimit = 3;

export const stages = {
  get cup() {
    return msg.coffee.placeCup;
  },
  get select() {
    return msg.coffee.select;
  },
  get filled() {
    return msg.coffee.emptyCup;
  },
  get heating() {
    return msg.coffee.preheating;
  },
  get extracting() {
    return msg.coffee.brewing;
  },
  get diluting() {
    return msg.coffee.water;
  },
  get draining() {
    return msg.coffee.dripping;
  },
  get paused() {
    return msg.coffee.paused;
  },
  get transfer() {
    return msg.coffee.move;
  },
  get served() {
    return msg.coffee.served;
  },
  get empty() {
    return msg.coffee.empty;
  },
  get limit() {
    return msg.coffee.complete;
  },
};

export function instruction(state) {
  switch (state.stage) {
    case 'cup':
      return state.misaligned ? msg.coffee.center : msg.coffee.place;
    case 'filled':
      return msg.coffee.replace;
    case 'paused':
      return msg.coffee.return;
    case 'transfer':
      return msg.coffee.upright;
    case 'served':
      return state.made === undefined
        ? msg.coffee.delivered
        : state.made < state.limit
          ? msg.coffee.another
          : '';
    case 'empty':
      return state.made < state.limit ? msg.coffee.continue : '';
    default:
      return '';
  }
}
