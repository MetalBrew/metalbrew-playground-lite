import { createFilesystem } from '../../../workspace/filesystem.js';
import { msg } from '../../../locales/index.js';
import { Downloads } from '../../downloads.js';
import { loadPython, registerPackages } from '../../../python/runtime.js';
import compiler from './motion.py?raw';
import { compressWave, renderAudio } from './audio-render.js';
import { checkSpeech, sampleRate, wave } from './speech-data.js';
import { adaptSource } from './direct.js';
import { packageVersion } from './package-format.js';

let py, robot, token, port, receiveModel, filesystem, globals;
const modelReady = new Promise((resolve) => {
  receiveModel = resolve;
});
const downloads = new Downloads((file) => send('download', file));
const send = (type, value = {}, transfer = []) => self.postMessage({ type, id: token, ...value }, transfer);
const progress = (step, status) => send('progress', { step, status });
async function pythonCall(name, value) {
  py.globals.set('studio_request', JSON.stringify(value));
  let result;
  try {
    result = await py.runPythonAsync(`${name}(**json.loads(studio_request))`);
    return result?.toJs ? result.toJs({ dict_converter: Object.fromEntries }) : result;
  } finally {
    result?.destroy?.();
    py.globals.delete('studio_request');
  }
}

const packageDirectory = '/tmp/studio-package';

function decode(bytes, rate) {
  return new Promise((resolve, reject) => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = ({ data }) => {
      port1.close();
      if (data.error) reject(new Error(data.error));
      else resolve(data);
    };
    send('decode', { port: port2, bytes, rate }, [port2, bytes.buffer]);
  });
}

async function musicTrack(composition) {
  const { renderMusic } = await import('./walzer.js');
  return renderMusic(composition, downloads, decode);
}

async function mixTrack({ audio, music, duration, effects }) {
  const speech = audio && (await decode(audio.slice(), sampleRate)).left;
  if (speech && speech.length !== new DataView(audio.buffer, audio.byteOffset).getUint32(22))
    throw new Error(msg.speech.timeline);
  return renderAudio({ music, duration, effects, speech });
}

async function motionPackage(method, value) {
  const { FS } = py;
  FS.mkdir(packageDirectory);
  const archive = `${packageDirectory}/motion.zip`;
  const audioFile = (index) => `${packageDirectory}/${index}.flac`;
  try {
    if (method === 'export') {
      const records = value.map(({ audio, npz, ...record }, index) => {
        checkSpeech(record.metadata.speech, audio, record.metadata.validation.metrics.duration);
        FS.writeFile(`${packageDirectory}/${index}.npz`, npz);
        if (audio) FS.writeFile(audioFile(index), audio);
        return record;
      });
      await pythonCall('export_package', { records, directory: packageDirectory });
      return FS.readFile(archive);
    }
    FS.writeFile(archive, value);
    const records = await pythonCall('import_package', { directory: packageDirectory });
    send('import-items', { names: records.map((record) => record.metadata.name) });
    const imported = [];
    for (const [index, record] of records.entries()) {
      const { scripts } = record.metadata;
      if (
        scripts !== undefined &&
        (!Array.isArray(scripts) || scripts.some((code) => typeof code !== 'string' || code.length > 100000))
      )
        throw new Error(msg.studio.mismatch);
      const { interfaceVersion: version, effects } = record.metadata;
      if (
        effects !== undefined &&
        (!Array.isArray(effects) ||
          !effects.length ||
          effects.length > 256 ||
          effects.some(
            (cue) =>
              !Array.isArray(cue) ||
              cue.length < 4 ||
              cue.length > 5 ||
              !cue.every(Number.isFinite) ||
              cue[0] < 0 ||
              cue[0] > 120 ||
              cue[3] <= 0 ||
              cue[3] > 2 ||
              cue[1] < 0 ||
              cue[1] > 12000 ||
              cue[2] < 0 ||
              cue[2] > 12000 ||
              cue[4] < 0 ||
              cue[4] > 1,
          ))
      )
        throw new Error(msg.studio.mismatch);
      if (
        record.robot !== robot.id ||
        record.metadata.robot !== robot.id ||
        record.metadata.modelVersion !== robot.version ||
        version !== packageVersion ||
        record.fps !== 100
      )
        throw new Error(msg.studio.mismatch);
      let original = robot;
      const same = (model) => JSON.stringify(record.names) === JSON.stringify(model.joint_names);
      if (!same(robot)) {
        const sides = ['left', 'right'].filter((side) => record.names.includes(`dm_${side}_gripper_drive_joint`));
        const variant = sides.length === 2 ? 'gripper/' : sides.length ? sides[0] + '-gripper/' : '';
        const key = 'scenes/D01_motion_generation/' + variant + 'physics.json';
        await downloads.load([key]);
        original = downloads.json(key).robot;
        downloads.release([key]);
        if (!same(original)) throw Error(msg.studio.mismatch);
      }
      let compiled = await pythonCall('compile_motion', { source: record.source, robot: original });
      const flat = record.positions,
        expected = compiled.positions;
      if (
        !compiled.report.passed ||
        compiled.loop !== record.loop ||
        flat.length !== expected.length ||
        flat.some((q, i) => !Number.isFinite(q) || Math.abs(q - expected[i]) > 1e-9)
      )
        throw new Error(msg.studio.inconsistent(record.metadata.name));
      const originalSource = original !== robot ? record.source : undefined;
      if (original !== robot) {
        record.source = adaptSource(record.source, robot);
        compiled = await pythonCall('compile_motion', { source: record.source, robot });
      }
      compiled = await validate(compiled);
      if (!compiled.report.passed) throw new Error(msg.studio.inconsistent(record.metadata.name));
      const duration = compiled.report.metrics.duration;
      let audio = record.metadata.speech ? FS.readFile(audioFile(index)) : null;
      if (audio && String.fromCharCode(...audio.subarray(0, 4)) === 'RIFF') {
        const view = new DataView(audio.buffer, audio.byteOffset, audio.byteLength);
        if (
          audio.length !== 44 + record.metadata.speech.sampleCount * 2 ||
          wave([], 0)
            .slice(8, 40)
            .some((v, i) => audio[i + 8] !== v) ||
          view.getUint32(4, true) !== audio.length - 8 ||
          view.getUint32(40, true) + 44 !== audio.length
        )
          throw new Error(msg.speech.timeline);
        audio = await compressWave(audio);
      }
      checkSpeech(record.metadata.speech, audio, duration);
      const music = record.metadata.music && (await musicTrack({ ...record.metadata.music, duration }));
      const mix = await mixTrack({ audio, music, duration, effects });
      if (music) delete music.samples;
      imported.push({ music, originalSource, metadata: record.metadata, source: record.source, ...compiled, audio, mix });
    }
    return imported;
  } finally {
    for (const name of FS.readdir(packageDirectory).slice(2)) FS.unlink(`${packageDirectory}/${name}`);
    FS.rmdir(packageDirectory);
  }
}

async function validate(result) {
  result.report.checks = {
    numeric: result.report.passed ? 'passed' : 'failed',
    reference_collision: 'skipped',
    simulation_collision: 'skipped',
    tracking: 'skipped',
  };
  if (!result.report.passed) return result;
  const { positions, report } = result;
  const validated = await new Promise((resolve, reject) => {
    port.onmessage = ({ data }) => (data.error ? reject(new Error(data.error)) : resolve(data));
    port.postMessage({ positions, report }, [positions.buffer]);
  });
  return Object.assign(result, validated);
}

let refreshPackages;
async function request(message) {
  if (message.type === 'model') {
    robot = message.robot;
    port = message.port;
    receiveModel();
    return;
  }
  if (message.type === 'load') {
    token = message.id;
    const { environment } = message;
    progress('worker', 'done');
    [py] = await Promise.all([loadPython(environment, downloads, progress), modelReady]);
    refreshPackages = registerPackages(py, send, true);
    py.FS.writeFile('/home/pyodide/studio_motion.py', compiler);
    await py.runPythonAsync(
      'import json, metalbrew_packages\nfrom studio_motion import compile_motion, export_package, import_package',
    );
    if (message.interrupt) py.setInterruptBuffer(new Uint8Array(message.interrupt));
    let output = '';
    py.setStdout({
      batched: (value) => {
        output = (output + value + '\n').slice(-16000);
      },
    });
    py.setStderr({
      batched: (value) => {
        output = (output + value + '\n').slice(-16000);
      },
    });
    py.setStdin({ error: true });
    request.output = () => {
      const value = output;
      output = '';
      return value;
    };
    send('loaded');
    return;
  }
  if (message.id !== token) return;
  if (message.type !== 'call') return;
  try {
    let value;
    if (message.method === 'compile') {
      value = await validate(await pythonCall('compile_motion', { source: message.value.source, robot }));
      value.output = request.output();
    } else if (message.method === 'python') {
      const { files, source } = message.value;
      if (!filesystem) {
        filesystem = createFilesystem(py);
        filesystem.mount(files);
        globals = py.runPython("dict(__name__='__main__', __SIM__=True, __REAL__=False)");
        py.globals.set('motion_robot', JSON.stringify(robot));
        globals.set('robot', py.runPython('json.loads(motion_robot)'));
        py.globals.delete('motion_robot');
      } else filesystem.sync(message.value.changes);
      py.FS.chdir('/workspace');
      if (message.value.path) globals.set('__file__', '/workspace/' + message.value.path);
      else if (globals.has('__file__')) globals.delete('__file__');
      try {
        const packages = py.pyimport('metalbrew_packages');
        let code;
        try {
          code = await packages.prepare(source);
          await packages.load_imports(code);
        } finally {
          packages.destroy();
        }
        const output = await py.runPythonAsync(code, { globals });
        output?.destroy?.();
        value = { success: true, output: request.output() };
      } catch (error) {
        value = { success: false, output: request.output() + error.message };
      }
      refreshPackages();
      value.changes = filesystem.collect();
    } else if (message.method === 'mix') {
      value = await mixTrack(message.value);
    } else if (message.method === 'music') {
      value = await musicTrack(message.value);
    } else if (message.method === 'export' || message.method === 'import') {
      value = await motionPackage(message.method, message.value);
    } else throw new Error(msg.studio.unknownTool);
    const transfer =
      value instanceof Uint8Array
        ? [value.buffer]
        : Array.isArray(value)
          ? value.flatMap(({ positions, npz, audio, mix }) =>
              [positions.buffer, npz.buffer, audio?.buffer, mix?.buffer].filter(Boolean),
            )
          : value.samples
            ? [value.samples.buffer]
            : value.positions
              ? [value.positions.buffer, value.npz.buffer]
              : [];
    send('result', { request: message.request, value }, transfer);
  } catch (error) {
    send('result', {
      request: message.request,
      error: error.stack || error.message,
      output: request.output(),
    });
  }
}

self.onmessage = ({ data }) => {
  request(data).catch((error) => send('error', { message: error.stack || error.message }));
};
