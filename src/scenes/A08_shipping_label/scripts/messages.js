import { sceneMessages } from '@lite/locales/index.js';

const zh = {
  labels: {
    scan: '从一边开始把标签贴平，让扫码枪的红线横穿整枚条码，在场景面板核对运单号。',
    demo: '一只夹爪稳住面单，另一只拿剪刀剪下留档联。留意操作者怎样分开薄薄的贴纸和背纸，再把标签压在箱面上，拿起扫码枪核对运单号。',
    ready: '待拿起',
    scanning: '扫描中',
  },
};
const en = {
  labels: {
    scan: 'Smooth the label from one edge. Guide the red beam across the entire barcode and check the tracking number in the panel.',
    demo: 'Watch one gripper steady the sheet as the other cuts off the receipt. Notice how the operator separates the layers, presses the label onto the box and scans it.',
    ready: 'Ready to pick up',
    scanning: 'Scanning',
  },
};
export const msg = sceneMessages(zh, en);
