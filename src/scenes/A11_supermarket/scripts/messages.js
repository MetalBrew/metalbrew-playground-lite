import { sceneMessages } from '@lite/locales/index.js';

const zh = {
  market: {
    scan: '用另一只夹爪把商品提离货架，让激光照到条码标签，确认右侧面板已登记扫码。',
    order: '订单',
    pickScanner: '扫码枪待拿起',
    picking: '配货中',
    complete: '配货完成',
    failed: '配货失败',
    orderNumber: (number) => `订单 No.${number}`,
    progress: (scanned, packed) => `已扫码 ${scanned} · 已入篮 ${packed}`,
    wrong: '不在当前订单中',
    excess: '的扫码数量已超出订单',
    reason: (product, reason) => `${product}${reason}。重置场景可领取新订单。`,
    filled: '订单商品已全部入篮。',
    unscanned: (count) => `篮中有 ${count} 件未扫码商品，请取出后扫码。`,
    scannerOn: '扫码枪已开启',
    lastScan: (serial) => `最近读码 ${serial}`,
    store: 'MetalBrew 无人超市',
  },
  products: {
    candy: '巧克力棒',
    tape: '绝缘胶带',
    crayons: '彩色蜡笔',
    coffee: '速溶咖啡',
    sprinkles: '金色糖珠',
  },
};
const en = {
  market: {
    scan: 'Use the other gripper to lift an item and aim the laser at its barcode. Check that the scan appears on the right.',
    order: 'Order',
    pickScanner: 'Pick up scanner',
    picking: 'Picking',
    complete: 'Order complete',
    failed: 'Order failed',
    orderNumber: (number) => `Order No. ${number}`,
    progress: (scanned, packed) => `Scanned ${scanned} · In basket ${packed}`,
    wrong: ' is not on this order',
    excess: ' exceeds the ordered quantity',
    reason: (product, reason) => `${product}${reason}. Reset the scene to get a new order.`,
    filled: 'All items are in the basket.',
    unscanned: (count) => `Remove and scan the unscanned items in the basket (${count}).`,
    scannerOn: 'Scanner on',
    lastScan: (serial) => `Last scan ${serial}`,
    store: 'MetalBrew Market',
  },
  products: {
    candy: 'Chocolate bar',
    tape: 'Electrical tape',
    crayons: 'Crayons',
    coffee: 'Instant coffee',
    sprinkles: 'Gold sprinkles',
  },
};
export const msg = sceneMessages(zh, en);
