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
      const root = 'scenes/' + config.model + '/physics.';
      entry.studio = {
        mode: 'workcell',
        robot: 'semi_lv1',
        scene: config.model,
        model: root + 'mjb',
        metadata: root + 'json',
        packages: ['numpy'],
      };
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
    letter: 'E',
    get title() {
      return msg.catalog.calibration;
    },
    get summary() {
      return msg.catalog.calibrationHint;
    },
    items: groupItems('E'),
  },
];
export const creativeStudios = {
  letter: 'studios',
  get title() {
    return msg.catalog.creative;
  },
  items: groupItems('D'),
};
const collections = [...catalog, creativeStudios];
export const entries = collections.flatMap((group) => group.items).sort((a, b) => a.id.localeCompare(b.id));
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
  collections.find((group) => group.items.some((item) => item.id === name)) ?? workshop;

export function routeScene(params) {
  if (params.has('studio'))
    return creativeStudios.items.find((item) => item.lab === params.get('studio'))?.id;
  const entry = sceneEntry(params.get('scene'));
  return entry?.studio ? undefined : entry?.id;
}

export function setSceneRoute(params, id) {
  params.delete('scene');
  params.delete('studio');
  if (!id) return;
  const studio = sceneEntry(id)?.lab;
  params.set(studio ? 'studio' : 'scene', studio || id);
}
