import { msg } from './messages.js';
import { panelCommands } from '@lite/shared/scene-command.js';
export const demoIntro = msg.tabletop.demo;

export const sceneCommand = panelCommands({
  objects: 'Reset objects (重置物体) without resetting the robot',
  'open-hands': 'Open both hands or grippers (张开双手) on the selected robot',
});
