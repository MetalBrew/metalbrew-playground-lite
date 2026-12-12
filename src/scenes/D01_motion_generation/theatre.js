import { msg } from '../../language.js';
import productLaunch from './theatre_product_launch.py?raw';
import lotteryWin from './theatre_lottery_win.py?raw';
import roadRage from './theatre_road_rage.py?raw';

export const theatre = [
  {
    id: 'demo-product-launch', name: msg.motions.launch, source: productLaunch,
    speech: [
      { start: 0.45, text: "Today, we <emph>change</emph> everything.", voice: "EN_M1", style: "neutral", speed: 1.15 },
      { start: 3.35, text: "Introducing... the <emph>self-folding</emph> napkin.", voice: "EN_M1", style: "excited", speed: 1.2 },
      { start: 6.7, text: "It folds <emph>once</emph>. Then it retires.", voice: "EN_M1", style: "neutral", speed: 1.18 },
      { start: 10, text: "We call that <emph><glide -3st>innovation</glide></emph>.", voice: "EN_M1", style: "neutral", speed: 1.15 },
    ],
  },
  {
    id: 'demo-lottery-win', name: msg.motions.lottery, source: lotteryWin,
    speech: [
      { text: "Wait... is that my number?", start: 0.8, voice: "EN_M1", style: { soft: 0.4, neutral: 0.2 }, speed: 1.2, pitchRange: 1.3 },
      { text: "I won <emph>five hundred dollars!</emph>", start: 3.6, voice: "EN_M1", style: { excited: 0.7 }, speed: 1.2, pitchRange: 1.4 },
      { text: "<emph>Yes!</emph> I'm rich!", start: 6.5, voice: "EN_M1", style: { excited: 0.7, loud: 0.2 }, speed: 1.2 },
      { text: "Well... <pitch -2st>grocery rich.</pitch>", start: 9.2, voice: "EN_M1", style: { neutral: 0.5, happy: 0.2 }, speed: 1.15, pitchRange: 0.8 },
    ],
  },
  {
    id: 'demo-road-rage', name: msg.motions.rage, source: roadRage,
    speech: [
      { text: "<pitch +1st +5st>Whoa!</pitch> <pause 170ms/> Where did <emph>you</emph> come from?", start: 1.55, voice: "EN_M1", style: { excited: 0.53 } },
      { text: "Oh, <long 1.5>sure</long>, <pause 150ms/> it's <emph>your</emph> road. We're just <pitch +1st -3st>visiting</pitch>!", start: 4.05, voice: "EN_M1", style: { angry: 0.5, loud: 0.32 }, pitchRange: 1.25 },
      { text: "<rate 0.86>Okay. <pause 400ms/> <breathy 0.35><long 1.55>Breathe.</long></breathy></rate>", start: 7.88, voice: "EN_M1", style: { soft: 0.63, tender: 0.23 } },
      { text: "<pitch -1st +2st>Wait.</pitch> <pause 440ms/> I'm in a <emph><pitch +2st -3st>shopping cart</pitch></emph>.", start: 10.55, voice: "EN_M1", style: { neutral: 0.7, happy: 0.19 }, pitchRange: 1.1 },
    ],
  },
];
