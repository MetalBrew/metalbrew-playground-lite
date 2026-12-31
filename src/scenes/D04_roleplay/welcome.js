import Robot from '@icon-park/svg/es/icons/Robot';
import WebPage from '@icon-park/svg/es/icons/WebPage';
import HandUp from '@icon-park/svg/es/icons/HandUp';
import Magic from '@icon-park/svg/es/icons/Magic';

const ideas = [
  ['设计一位会帮客人搭配甜点的咖啡师', 'Create a barista who pairs coffee with desserts'],
  ['做一个能控制灯光和窗帘的智能家居管家', 'Create a home assistant for lights and curtains'],
  ['让机器人在海洋馆带小朋友认识水母', 'Build an aquarium guide who teaches kids about jellyfish'],
  ['做一个能查余票、模拟选座的剧院售票员', 'Create a theater clerk with a seat selection screen'],
  ['设计一个用手势出题的猜谜主持人', 'Design a riddle host who acts out clues'],
  ['创作一个会展示失物清单的车站服务员', 'Build a station attendant with a lost and found desk'],
];
let first = 0;
export const welcome = {
  skill: 'roleplay',
  greetings: [
    ['今天让机器人扮演谁？', 'Who will your robot play?'],
    ['从哪位角色开始？', 'Which character shall we create?'],
  ],
  ideas() {
    const batch = ideas.slice(first, first + 3);
    first = (first + 3) % ideas.length;
    return batch;
  },
  recommendations: [
    [
      Robot,
      ['新角色', 'New character'],
      ['新建一个角色项目，角色是', 'Create a character project starring '],
    ],
    [
      Magic,
      ['人设设计', 'Persona'],
      ['为新角色设计性格、语气和服务边界。角色是', 'Design the personality, voice and boundaries of '],
    ],
    [
      HandUp,
      ['招牌动作', 'Gesture'],
      [
        '为当前角色编排一个能和点头组合的招牌动作。',
        'Create a signature gesture that layers with a nod for the active character.',
      ],
    ],
    [
      WebPage,
      ['业务终端', 'Kiosk'],
      [
        '为当前角色设计员工操作的 Kiosk，接入业务工具，显示办理记录。',
        'Design a staff kiosk for this character with service tools and transaction history.',
      ],
    ],
  ],
};
