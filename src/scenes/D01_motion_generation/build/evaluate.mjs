import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { withPreview } from '../../../../resources/previews/browser.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..');
const output = join(root, 'tmp/studio/evaluation');
mkdirSync(output, { recursive: true });
const args = process.argv.slice(2),
  configPath = args.find((arg) => !arg.startsWith('--'));
const config = configPath ? JSON.parse(readFileSync(resolve(configPath), 'utf8')) : null;
const prepare = args.includes('--prepare');
async function evaluate(call) {
  const start = await call('Runtime.evaluate', {
    expression: `(async()=>{const {evaluate}=await import('/src/scenes/D01_motion_generation/build/evaluate.js');window.studioEvaluation={events:[],done:false};evaluate(${JSON.stringify(config)},event=>window.studioEvaluation.events.push(event),${prepare}).then(result=>{window.studioEvaluation.result=result;window.studioEvaluation.done=true;});return true;})()`,
    awaitPromise: true,
    returnByValue: true,
  });
  if (start.exceptionDetails) throw new Error('无法启动浏览器评估');
  let count = 0;
  for (let i = 0; i < 1000; i++) {
    await new Promise((resolve) => setTimeout(resolve, 1000));
    const snapshot = await call('Runtime.evaluate', {
      expression: `({done:window.studioEvaluation.done,events:window.studioEvaluation.events.slice(${count})})`,
      returnByValue: true,
    });
    if (!snapshot.result.value) throw new Error('评估页面被中断');
    const { done, events } = snapshot.result.value;
    count += events.length;
    for (const event of events) console.log(JSON.stringify(event));
    if (!done) continue;
    const response = await call('Runtime.evaluate', {
      expression: 'window.studioEvaluation.result',
      returnByValue: true,
    });
    const result = response.result.value;
    if (prepare && result.passed) {
      const folder = join(root, 'src/scenes/D01_motion_generation/runtime/presets');
      mkdirSync(folder, { recursive: true });
      for (const [id, data] of Object.entries(result.presetFiles)) {
        writeFileSync(join(folder, `${id}.zip`), Buffer.from(data, 'base64'));
      }
    }
    for (const [i, action] of (result.actions || []).entries()) {
      writeFileSync(join(output, `motion-${i + 1}.json`), action.source);
      writeFileSync(join(output, `motion-${i + 1}.npz`), Buffer.from(action.npzBase64, 'base64'));
      delete action.npzBase64;
    }
    delete result.presetFiles;
    const json = JSON.stringify(result, null, 2);
    if (config?.apiKey && json.includes(config.apiKey)) throw new Error('评估输出意外包含凭据，拒绝保存');
    writeFileSync(join(output, 'results.json'), json);
    console.log(JSON.stringify({ passed: result.passed, checks: result.results.length, output }));
    if (!result.passed) process.exitCode = 1;
    return;
  }
  throw new Error('浏览器评估超过总时限');
}
try {
  await withPreview({ root, directory: output, port: 5195 }, evaluate);
} catch (error) {
  console.error(config?.apiKey ? error.message.replaceAll(config.apiKey, '[key]') : error.message);
  process.exitCode = 1;
}
