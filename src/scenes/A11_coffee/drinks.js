export const drinks = {
  espresso: { label: '浓缩', mark: 'ESPRESSO', extract: 45, volume: 45, color: 0x643a24 },
  lungo: { label: '长萃', mark: 'LUNGO', extract: 95, volume: 95, color: 0x75462c },
  americano: { label: '美式', mark: 'AMERICANO', extract: 45, volume: 135, color: 0x573124 },
};

export const cupLimit = 3;

export const stages = {
  cup: '放入陶瓷杯',
  select: '选择饮品',
  filled: '请换空杯',
  heating: '预热中',
  extracting: '正在萃取',
  diluting: '正在注水',
  draining: '等待滴滤结束',
  paused: '已暂停',
  transfer: '移至出餐托盘',
  served: '已出餐',
  empty: '杯中已无饮品',
  limit: '本轮制作结束',
};

export function instruction(state) {
  switch (state.stage) {
    case 'cup': return state.misaligned ? '将杯口对准出液口，放稳杯子。' : '取一个杯子，放在出液口下方。';
    case 'filled': return '取走已有饮品的杯子，放入空杯。';
    case 'paused': return '将原来的杯子放回出液口下方。';
    case 'transfer': return '保持杯身直立，放稳后松开夹爪。';
    case 'served': return state.made === undefined ? '饮品已送达。' : state.made < state.limit ? '可以放入空杯，继续制作。' : '';
    case 'empty': return state.made < state.limit ? '放入空杯可继续制作。' : '';
    default: return '';
  }
}
