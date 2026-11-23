import { completion } from '../studio/api.js';
import { hasEnglishText } from './control.js';
import { compileCondition } from './tasks.js';

export async function prepareInstruction(config, { text, translate, judge, scene, initial }, signal) {
  const sceneData = judge && {
    coordinateSystem: 'MuJoCo world XYZ, Z up, meters',
    tableSurfaceZ: scene.surface,
    zones: initial.basket ? { ...scene.zones, basket: { ...scene.zones.basket, center: initial.basket.center.slice(0, 2), floorZ: initial.basket.center[2], upright: initial.basket.upright } } : scene.zones,
    zoneLabels: { area1: 'Green Area 1', area2: 'Red Area 2', position3: 'Blue cross Position 3', basket: 'Teal basket' },
    objects: scene.objects.map(({ name, span }, index) => ({ name, span, position: initial.objects[index], held: initial.held[index], settled: initial.settled[index] })),
  };
  const directions = [
    'Process one tabletop robot instruction. Output ONLY a JSON object, without Markdown, with keys english and condition.',
    translate ? 'For english, translate the task to clear English. Preserve object descriptions, destinations and ordering. Do not add objectives.' : 'Set english to null.',
    judge ? [
      'For condition, write a completion program using only the JSON operators below. Return null if the intended outcome is ambiguous or cannot be verified using this scene and these operators. Never guess a target or replace an unsupported requirement with a weaker condition.',
      '{"placed":[objectId,zoneId]}: object released, settled and within the named zone, at its support height.',
      '{"lifted":[objectId,meters]}: object in gripper contact and at least this high above its initial Z.',
      '{"moved":[objectId,meters]}: object released and settled at least this far horizontally from its initial position.',
      '{"all":[condition,condition,...]}: all true in the same snapshot. {"sequence":[condition,condition,...]}: true in order across successive snapshots. Use all at the end of a sequence only if the task requires placements to remain true.',
      'Use exact IDs from scene. Distances must be 0.01–0.30 meters. Groups contain 2–6 conditions, maximum 4 levels of nesting and 24 nodes total. Conditions are evaluated only after an action block finishes.',
    ].join('\n') : 'Set condition to null.',
  ];
  const message = await completion(config, [{ role: 'system', content: directions.join('\n') }, { role: 'user', content: JSON.stringify({ instruction: text, ...(judge ? { scene: sceneData } : {}) }) }], undefined, signal);
  if (typeof message.content !== 'string' || message.content.length > 8192) throw new Error('LLM 未返回有效的任务准备结果');
  let data;
  try { data = JSON.parse(message.content.trim().replace(/^```(?:json)?\s*\n([\s\S]*?)\n```$/i, '$1')); }
  catch { throw new Error('LLM 未返回有效的 JSON'); }
  const english = translate ? (typeof data?.english === 'string' ? data.english.trim() : '') : text;
  if (english.length > 4096 || !hasEnglishText(english)) throw new Error('LLM 未提供有效的英文指令，未调用 RoboAPI');
  let condition, warning;
  if (judge && data?.condition != null) {
    try { condition = compileCondition(data.condition, scene, initial); }
    catch (error) { warning = error.message; }
  } else if (judge) warning = 'LLM 未生成可验证的完成判定条件。';
  return { english, condition, warning };
}
