import { randomUUID } from '../../authoring/uuid.js';
import { openWorkspace } from '../../workspace/store.js';
import { decodeTrack, encodeTrack } from './track.js';
import { msg } from '../../locales/index.js';

const originals = new WeakMap();
const folder = (id) => 'videos/' + id + '/';
const path = (id) => folder(id) + 'metadata.json';
const motionPath = (id) => folder(id) + 'motion.npz';
const json = (value) => JSON.stringify(value, null, 2);

export function videoWorkspace(scene, presets, downloads, signal) {
  const project = openWorkspace(scene, new Map());
  const { files } = project;
  const requests = new Map();
  function metadata(id) {
    const config = JSON.parse(files.get(path(id)));
    if (
      typeof config?.title !== 'string' ||
      !Number.isFinite(config.duration) ||
      config.duration <= 0 ||
      !Number.isFinite(config.aspect) ||
      config.aspect <= 0 ||
      !/^source\.\w+$/.test(config.file)
    )
      throw Error(msg.video.invalidData);
    return {
      title: config.title,
      duration: config.duration,
      aspect: config.aspect,
      file: config.file,
      type: config.type,
      mirrored: !!config.mirrored,
      hasAudio: config.hasAudio,
    };
  }
  function load(id) {
    if (files.has(path(id))) return Promise.resolve(metadata(id));
    if (requests.has(id)) return requests.get(id);
    const film = presets.find((film) => film.id === id);
    if (!film) throw Error(msg.video.invalidData);
    const keys = ['webm', 'npz'].map((ext) => 'scenes/' + scene + '/' + id + '.' + ext);
    const task = downloads
      .load(keys)
      .then(([video, motion]) => {
        signal.throwIfAborted();
        const config = {
          title: film.title,
          duration: film.duration,
          aspect: film.aspect,
          file: 'source.webm',
          type: 'video/webm',
          mirrored: false,
          hasAudio: film.hasAudio,
        };
        if (!files.has(path(id)))
          project.apply(
            new Map([
              [path(id), json(config)],
              [folder(id) + config.file, video],
              [motionPath(id), motion],
            ]),
            'runtime',
          );
        return metadata(id);
      })
      .finally(() => {
        downloads.release(keys);
        requests.delete(id);
      });
    requests.set(id, task);
    return task;
  }
  async function save(source, film, track, robot, poster) {
    const id = randomUUID();
    const file = 'source.' + (source.name.match(/\.([a-z0-9]{1,8})$/i)?.[1].toLowerCase() || 'webm');
    const { title, duration, aspect, mirrored, hasAudio } = film;
    const config = { title, duration, aspect, mirrored, hasAudio, file, type: source.type };
    const [video, thumbnail] = await Promise.all([source.arrayBuffer(), poster?.arrayBuffer()]);
    signal.throwIfAborted();
    const changes = new Map([
      [path(id), json(config)],
      [motionPath(id), encodeTrack(track, robot)],
      [folder(id) + file, new Uint8Array(video)],
    ]);
    if (thumbnail) changes.set(folder(id) + 'poster.webp', new Uint8Array(thumbnail));
    project.apply(changes);
    return id;
  }
  function catalog() {
    const rows = presets.map((film) => {
      if (files.has(path(film.id))) {
        try {
          return { ...film, ...metadata(film.id), id: film.id, poster: film.poster };
        } catch {}
      }
      return film;
    });
    for (const key of files.keys()) {
      const id = /^videos\/([^/]+)\/metadata\.json$/.exec(key)?.[1];
      if (!id || presets.some((film) => film.id === id)) continue;
      try {
        const config = metadata(id);
        const poster = files.get(folder(id) + 'poster.webp');
        rows.push({
          ...config,
          id,
          imported: true,
          poster: poster && URL.createObjectURL(new Blob([poster])),
        });
      } catch {}
    }
    return rows;
  }
  async function read(id, robot) {
    const config = await load(id);
    const video = files.get(folder(id) + config.file);
    if (!(video instanceof Uint8Array)) throw Error(msg.video.invalidData);
    const path = motionPath(id);
    const bytes = files.get(path);
    const cached = originals.get(bytes);
    const source = cached && cached.tool !== robot.end_effector ? cached.source : bytes;
    let adapted = source;
    const track = decodeTrack(source, robot, (data) => {
      originals.set(data, { source, tool: robot.end_effector });
      adapted = data;
    });
    if (Math.abs(track.frames / track.rate - config.duration) > 1) throw Error(msg.video.invalidData);
    if (adapted !== bytes) project.write(path, adapted, 'runtime');
    return { config, video, track };
  }
  return {
    project,
    read,
    save,
    catalog,
    remove: (id) => project.move('videos/' + id),
    describe(film) {
      const id = film.id;
      return {
        id,
        name: film.title,
        duration: film.duration,
        downloaded: files.has(path(id)),
        path: motionPath(id),
      };
    },
  };
}
