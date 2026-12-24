import { locale, msg } from '../locales/index.js';
import { describeEntry } from '../workspace/config.js';
import { manifests } from './manifests.js';

const labs = import.meta.glob('./D*/index.js');
const studios = import.meta.glob('./*/studio/index.js');

function groupItems(letter) {
  return [...manifests]
    .filter(([id]) => id.startsWith(letter))
    .map(([id, config], index) => {
      const number = String(index + 1).padStart(2, '0');
      const entry = describeEntry({ id, number, workspace: !config.lab, ...config.gallery }, config);
      if (!config.lab) return entry;
      entry.lab = config.lab;
      entry.load = labs['./' + id + '/index.js'];
      entry.setVariant = (variant) => {
        const scene = config.model + (variant ? '/' + variant : '');
        const root = 'scenes/' + scene + '/physics.';
        entry.studio = {
          mode: 'workcell',
          robot: 'semi_lv1',
          scene,
          variant,
          model: root + 'mjb',
          metadata: root + 'json',
          packages: ['numpy'],
          poseIK: false,
        };
      };
      entry.setVariant('');
      entry.loadStudio = studios['./' + id + '/studio/index.js'] ?? entry.load;
      return entry;
    });
}

export const catalog = [
  {
    letter: 'A',
    get title() {
      return msg.catalog.applications;
    },
    get summary() {
      return msg.catalog.applicationsHint;
    },
    items: groupItems('A'),
  },
  {
    letter: 'B',
    get title() {
      return msg.catalog.basics;
    },
    get summary() {
      return msg.catalog.basicsHint;
    },
    galleryCamera: 'simulation',
    items: groupItems('B'),
  },
  {
    letter: 'C',
    get title() {
      return msg.catalog.automation;
    },
    get summary() {
      return msg.catalog.automationHint;
    },
    items: groupItems('C'),
  },
  {
    letter: 'D',
    get title() {
      return msg.catalog.creative;
    },
    get summary() {
      return msg.catalog.creativeHint;
    },
    items: groupItems('D'),
  },
];
export const entries = catalog.flatMap((group) => group.items);
export const firstScene = entries[0].id;
export const highlightedScenes = entries
  .filter(({ highlight }) => highlight)
  .sort((a, b) => a.highlight - b.highlight);
export const workshop = {
  letter: 'W',
  get title() {
    return locale === 'zh' ? '创意工坊' : 'WorkShop';
  },
  items: [],
};
export const sceneEntry = (name) =>
  entries.find((item) => item.id === name) ?? workshop.items.find((item) => item.id === name);
export const sceneCategory = (name) =>
  [...catalog, workshop].findIndex((group) => group.items.some((item) => item.id === name));
