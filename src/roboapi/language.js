import { completion } from '../studio/api.js';
import { hasEnglishText } from './control.js';
import { projectedHalfSize } from './geometry.js';
import { compileCondition, conditionLimits, poseToleranceDegrees, positionTolerance } from './tasks.js';

function describeScene(scene, initial) {
  const { basket, ...markers } = scene.zones;
  const definitions = new Map(scene.objects.map(({ name, label, span }) => [name, { label, uprightSizeXYZ: span }]));
  const diameter = 2 * basket.outerRadius;
  definitions.set('basket', { label: basket.label, uprightSizeXYZ: [diameter, diameter, basket.height], usableRadius: basket.radius });
  return {
    coordinates: {
      units: 'meters',
      frame: 'MuJoCo world XYZ. Direction words use the view from the Home wrist camera, even after the wrist moves.',
      directions: { left: '+Y', right: '-Y', front: '+X (farther across the table)', back: '-X (nearer across the table)', up: '+Z', down: '-Z' },
      objectOrigin: 'Body origin, normally the base center when upright. The basket origin is the center of its inner floor.',
      rotation: 'A row-major 3x3 rotation from body-local axes into world XYZ. The last column is the local up axis in world XYZ.',
    },
    table: { ...scene.table, surfaceZ: scene.surface },
    entities: Object.entries(initial.entities).map(([id, { position, rotation, bounds, support, held, settled }]) => {
      const extent = [0, 1, 2].map((axis) => projectedHalfSize(bounds, axis));
      return {
        id, ...definitions.get(id), initialPosition: position, initialRotation: rotation,
        initialCollisionBounds: {
          min: bounds.center.map((value, axis) => value - extent[axis]),
          max: bounds.center.map((value, axis) => value + extent[axis]),
        },
        initialSupport: support, initiallyHeld: held, initiallySettled: settled,
      };
    }),
    markers: Object.entries(markers).map(([id, { label, center, half, radius, markerRadius }]) => ({
      id, label, center: [...center, scene.surface],
      halfSizeXY: half ?? [markerRadius ?? radius, markerRadius ?? radius],
    })),
  };
}

export async function prepareInstruction(config, { text, translate, judge, scene, initial }, signal) {
  const directions = [
    'Process one tabletop robot instruction. Output ONLY a JSON object with keys english, condition and unsupportedReason.',
    translate ? 'For english, translate the task to clear English. Preserve object descriptions, destinations and ordering. Do not add objectives.' : 'Set english to null.',
    judge ? [
      'Use the scene data to resolve entities and choose a completion condition. Preserve only requirements implied by the instruction. If a requirement cannot be resolved or represented, return condition:null and a short unsupportedReason. Otherwise set unsupportedReason to null.',
      'The only leaf is {"at":[entityId,{"origin":anchor,"offset":{"x":[min,max],"y":[min,max],"z":[min,max]},"pose":pose,"support":supportId,"state":state}]}. All fields are optional but at least one constraint is required. Use exact entity IDs and world axes.',
      'For a position constraint, include both origin and offset. An origin is a world-space [x,y,z] point, "$entityId" for another entity’s current position, or {"initial":"entityId"} for an entity’s start position. Offsets are ranges from that origin in world-axis meters. The condition matches when any part of the object’s oriented collision bounds intersects the region across all specified axes.',
      `Use approximate ranges sized for the scene and object footprints. For a point target use at least ±${positionTolerance.x} m on X/Y and ±${positionTolerance.z} m on Z. Omit unspecified axes. Use null at one end for an open range. For an intended change from the initial state, use the initial collision bounds to choose a region the starting object cannot already overlap.`,
      'For a relation with multiple valid directions, use any with coordinate regions sized from the actual scene and the intended relation. Account for both object footprints, since the tested object can match before its origin enters the region. Relative regions move with a live origin. For a named tabletop marker, use its coordinates and dimensions from the scene.',
      `Optional pose tags are upright, on_side and upside_down, with ${poseToleranceDegrees}° tolerance from the corresponding up-axis alignment. Optional support is "table" or the ID of an entity directly supporting the subject from below. For the basket this means its inner floor. Optional state is "settled" (released and stable), "held" (in gripper contact) or "any" (default).`,
      'Leave position, orientation, support and state unconstrained unless requested or implied by the goal. Omit both origin and offset for a goal that applies anywhere. Use additional at conditions for requirements on other entities.',
      '{"all":[conditions]} checks every child in one snapshot, {"any":[conditions]} checks at least one, and {"sequence":[conditions]} remembers stages reached in order. Add a final all stage if earlier requirements must still hold at completion.',
      `Groups contain 2–${conditionLimits.group} children, with at most ${conditionLimits.nodes} total nodes and maximum depth ${conditionLimits.depth} from root depth 0.`,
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
    try { condition = compileCondition(data.condition, initial); }
    catch (error) { warning = error.message; }
  } else if (judge) {
    const reason = data?.condition === null && typeof data.unsupportedReason === 'string' ? data.unsupportedReason.trim().slice(0, 400) : '';
    warning = reason || 'LLM 未生成可验证的完成判定条件。';
  }
  return { english, condition, warning };
}
