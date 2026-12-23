import { sceneMessages } from '@lite/locales/index.js';

const zh = {
  printer: {
    door: '夹住竖把手，先朝机器人方向拉开玻璃门，再沿门的弧线向左带。夹住打印板的黑色握边，抬起前缘，连同打印件取出。将桌面立架上的空板后缘贴着热床推到两个挡块，再放平。',
    ready: '待换料',
    complete: '换料完成',
    standby: '待机',
    printed: '打印完成',
    waiting: '等待打印板',
    finished: '打印任务已结束',
    installed: '打印板已就位',
    missing: '热床未检测到打印板',
    open: '开',
    closed: '关',
    doorState: (state) => `门 ${state}`,
    lidState: (state) => `AMS ${state}`,
    slots: 'AMS 料仓',
    empty: '空卷',
    free: '空槽',
  },
};
const en = {
  printer: {
    door: 'Grip the vertical handle, pull the door toward the robot and swing it left. Lift the black front edge of the build plate and remove it with the print. Slide a fresh plate from the rack against both rear stops and lower it flat.',
    ready: 'Ready to swap',
    complete: 'Changeover complete',
    standby: 'Standby',
    printed: 'Print complete',
    waiting: 'Waiting for plate',
    finished: 'Print finished',
    installed: 'Plate installed',
    missing: 'No plate on bed',
    open: 'Open',
    closed: 'Closed',
    doorState: (state) => `Door ${state}`,
    lidState: (state) => `AMS ${state}`,
    slots: 'AMS slots',
    empty: 'Empty spool',
    free: 'Free slot',
  },
};
export const msg = sceneMessages(zh, en);
