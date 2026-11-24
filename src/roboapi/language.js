import { completion } from '../studio/api.js';
import { hasEnglishText } from './control.js';
import { compileCondition } from './tasks.js';

function describeScene(scene, initial) {
  return {
    coordinates: {
      units: 'meters',
      frame: 'MuJoCo world XYZ. Direction words use the right wrist camera at its Home pose, projected onto the table. This reference stays fixed as the wrist moves.',
      directions: { left: '+Y', right: '-Y', front: '+X (towards the top of the Home wrist image, farther across the table)', back: '-X (towards the bottom of that image, nearer across the table)', up: '+Z (above the table)', down: '-Z (towards the table)' },
      objectPosition: 'The simulated body origin, at the center of the base of an upright object. Initial positions are context only. A $ label resolves to the current position at each sample.',
    },
    table: { ...scene.table, surfaceZ: scene.surface },
    objects: scene.objects.map(({ name, label, span }, index) => ({
      id: name, label, live: `$${name}`, initialPosition: initial.objects[index],
      uprightFootprintXY: span.slice(0, 2), height: span[2],
      initialProjectedFootprintXY: initial.footprints[index].map((half) => 2 * half),
      initiallyHeld: initial.held[index], initiallySettled: initial.settled[index],
    })),
    zones: Object.entries(scene.zones).map(([id, { label, center, half, radius, markerRadius, outerRadius, height }]) => {
      if (id === 'basket') return {
        id, label, live: '$basket', initialFloorCenter: initial.basket?.center, initiallyUpright: initial.basket?.upright,
        initiallyHeld: initial.basket?.held, initiallySettled: initial.basket?.settled,
        footprintRadius: outerRadius, usableRadius: radius, height,
      };
      return {
        id, label, center: [...center, scene.surface],
        ...(half ? { footprintXY: half.map((value) => 2 * value) } : { markerRadius, baseCenterTolerance: radius }),
      };
    }),
  };
}

export async function prepareInstruction(config, { text, translate, judge, scene, initial }, signal) {
  const directions = [
    'Process one tabletop robot instruction. Output ONLY a JSON object, without Markdown, with keys english, condition and unsupportedReason.',
    translate ? 'For english, translate the task to clear English. Preserve object descriptions, destinations and ordering. Do not add objectives.' : 'Set english to null.',
    judge ? [
      'Write a completion condition in the JSON format below. For an ambiguous or unsupported requirement, return condition:null and a short unsupportedReason explaining the limitation. Set unsupportedReason to null when a condition is provided. Preserve every required constraint and never guess an unspecified object. There is no exact orientation, force, contact history, or action counting predicate.',
      '{"placed":[objectId,zoneId]}: a tabletop object (excluding the basket itself) released and settled at support height, inside the named area/basket or centered near Position 3.',
      '{"at":[objectId,{"origin":[x,y,z],"offset":{"x":[min,max],"y":[min,max],"z":[min,max]},"state":"settled"}]}: object base is within the given inclusive world-axis ranges measured from a fixed coordinate. Supply at least one axis; omitted axes are unrestricted. Use a small nonzero tolerance for a point target. For placement use the table/support height and account for object footprints and tabletop boundaries.',
      'For a moving reference, set origin to its exact $ label, e.g. "$green_cube" or "$basket" (center of its inner floor). Each offset is object position minus current reference position, in world axes. For example, a released red cube 4–7 cm to the right of the green cube at about the same X and height can use {"at":["red_cube",{"origin":"$green_cube","offset":{"x":[-0.02,0.02],"y":[-0.07,-0.04],"z":[-0.01,0.01]},"state":"settled"}]}. Never substitute a dynamic reference with its initial coordinates.',
      'For at, state "settled" requires release and low velocity, "held" requires gripper contact, and "any" permits either. Restrict all relevant axes. Use the annotated dimensions when choosing tolerances and offsets for qualitative spatial relationships.',
      '{"lifted":[objectId,meters]}: object in gripper contact and at least this high above its initial Z.',
      '{"moved":[objectId,meters]}: object released and settled at least this far horizontally from its initial position.',
      '{"all":[condition,condition,...]} requires every condition in the same snapshot; {"any":[condition,condition,...]} requires at least one. {"sequence":[condition,condition,...]} remembers stages met in order, one stage per snapshot. Add a final all stage if earlier placements must still hold at completion.',
      'Use exact scene IDs. Lifted and moved distances must be 0.01–0.30 meters. Groups contain 2–6 conditions, maximum depth 4 from root depth 0, and 24 nodes total. Conditions are evaluated on snapshots during action execution.',
    ].join('\n') : 'Set condition and unsupportedReason to null.',
  ];
  const message = await completion(config, [{ role: 'system', content: directions.join('\n') }, { role: 'user', content: JSON.stringify({ instruction: text, ...(judge ? { scene: describeScene(scene, initial) } : {}) }) }], undefined, signal);
  if (typeof message.content !== 'string' || message.content.length > 8192) throw new Error('LLM 未返回有效的任务准备结果');
  let data;
  try { data = JSON.parse(message.content.trim().replace(/^```(?:json)?\s*\n([\s\S]*?)\n```$/i, '$1')); }
  catch { throw new Error('LLM 未返回有效的 JSON'); }
  const translation = typeof data?.english === 'string' ? data.english.trim() : '';
  const english = translate && translation.length <= 4096 && hasEnglishText(translation) ? translation : text;
  if (english.length > 4096 || !hasEnglishText(english)) throw new Error('LLM 未提供有效的英文指令，未调用 RoboAPI');
  let condition, warning;
  if (judge && data?.condition != null) {
    try { condition = compileCondition(data.condition, scene, initial); }
    catch (error) { warning = error.message; }
  } else if (judge) {
    const reason = data?.condition === null && typeof data.unsupportedReason === 'string' ? data.unsupportedReason.trim().slice(0, 400) : '';
    warning = reason || 'LLM 未生成可验证的完成判定条件。';
  }
  return { english, condition, warning };
}
