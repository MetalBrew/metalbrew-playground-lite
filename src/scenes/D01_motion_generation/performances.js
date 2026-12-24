import { msg } from '../../locales/index.js';
import heartbeat from './walzer/steel-heartbeat.json';
import heartbeatMotion from './walzer/steel-heartbeat.py?raw';
import piano from './walzer/electric-piano.music.js?raw';
import pianoMotion from './walzer/electric-piano.py?raw';
import drumGroove from './walzer/drum-groove.music.js?raw';
import drumGrooveMotion from './walzer/drum-groove.py?raw';
import guitar from './walzer/acoustic-guitar.music.js?raw';
import guitarMotion from './walzer/acoustic-guitar.py?raw';
import symphonyScore from './walzer/symphony-finale.music.js?raw';
import silentScore from './walzer/silent-movie-surprise.music.js?raw';
import robotScore from './walzer/robot-locking.music.js?raw';
import origamiScore from './walzer/origami-phoenix.music.js?raw';
import interstellarScore from './walzer/interstellar-dj.music.js?raw';

export const performances = [
  {
    id: 'demo-steel-heartbeat',
    get name() {
      return msg.motions.heartbeat;
    },
    ...heartbeat,
    scripts: [heartbeatMotion],
  },
  {
    id: 'demo-electric-piano',
    get name() {
      return msg.motions.piano;
    },
    music: { source: piano },
    scripts: [pianoMotion],
  },
  {
    id: 'demo-drum-groove',
    get name() {
      return msg.motions.drumGroove;
    },
    music: { source: drumGroove },
    scripts: [drumGrooveMotion],
  },
  {
    id: 'demo-acoustic-guitar',
    get name() {
      return msg.motions.guitar;
    },
    music: { source: guitar },
    scripts: [guitarMotion],
  },
  {
    id: 'demo-symphony-finale',
    get name() {
      return msg.motions.finale;
    },
    music: { source: symphonyScore },
  },
  {
    id: 'demo-origami-phoenix',
    get name() {
      return msg.motions.phoenix;
    },
    music: { source: origamiScore },
  },
  {
    id: 'demo-robot-locking',
    get name() {
      return msg.motions.locking;
    },
    music: { source: robotScore },
  },
  {
    id: 'demo-interstellar-dj',
    get name() {
      return msg.motions.dj;
    },
    music: { source: interstellarScore },
  },
  {
    id: 'demo-silent-movie-surprise',
    get name() {
      return msg.motions.magic;
    },
    music: { source: silentScore },
  },
];
