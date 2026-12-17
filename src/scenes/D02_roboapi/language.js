import { locale, msg } from '../../locales/index.js';
import { completion } from '../../authoring/api.js';
import { hasEnglishText } from './control.js';
import { projectedHalfSize, sceneRegions } from './geometry.js';
import { compileCondition, conditionLimits, restingSpeeds } from './tasks.js';

function describeScene(scene, initial) {
  const { basket } = scene.zones;
  const definitions = new Map(scene.objects.map(({ name, label, span }) => [name, { label, uprightSizeXYZ: span }]));
  const diameter = 2 * basket.outerRadius;
  definitions.set('basket', { label: basket.label, uprightSizeXYZ: [diameter, diameter, basket.height] });
  return {
    coordinates: {
      units: 'meters',
      frame: 'MuJoCo world XYZ. Direction words use the view from the Home wrist camera, even after the wrist moves.',
      directions: { left: '+Y', right: '-Y', front: '+X (farther across the table)', back: '-X (nearer across the table)', up: '+Z', down: '-Z' },
      objectOrigin: 'Body origin, normally the base center when upright. The basket origin is the center of its inner floor.',
      rotation: 'A row-major 3x3 rotation from body-local axes into world XYZ. The last column is the local up axis in world XYZ.',
    },
    regions: sceneRegions(scene, initial),
    entities: Object.entries(initial.entities).map(([id, { position, rotation, bounds, support, gripperContact, linearSpeed, angularSpeed }]) => {
      const extent = [0, 1, 2].map((axis) => projectedHalfSize(bounds, axis));
      return {
        id, ...definitions.get(id), initialPosition: position, initialRotation: rotation,
        initialOrientedBox: bounds,
        initialCollisionBounds: {
          min: bounds.center.map((value, axis) => value - extent[axis]),
          max: bounds.center.map((value, axis) => value + extent[axis]),
        },
        initialSupport: support, initialGripperContact: gripperContact, initialLinearSpeed: linearSpeed, initialAngularSpeed: angularSpeed,
      };
    }),
  };
}

export async function prepareInstruction(config, { text, translate, judge, scene, initial }, signal) {
  const directions = [
    'Process one tabletop robot instruction. Output ONLY a JSON object with keys english, condition and unsupportedReason.',
    translate ? 'For english, translate the task to clear English. Preserve object descriptions, destinations and ordering. Do not add objectives.' : 'Set english to null.',
    judge ? [
      `Write unsupportedReason in ${locale === 'en' ? 'English' : 'Simplified Chinese'}.`,
      'Use the scene data to resolve entities and choose a completion condition. Preserve only requirements implied by the instruction. If a requirement cannot be resolved or represented, return condition:null and a short unsupportedReason. Otherwise set unsupportedReason to null.',
      'The only leaf is {"at":[entityId,constraints]}. Specify one or more of the constraints below. Use exact IDs. A range is inclusive [min,max]. Use null at one end for an open range. The runtime uses your numbers unchanged. Choose tolerances from the instruction and actual scene scale.',
      'Position uses both "origin" (an anchor) and "offset" (one or more XYZ ranges such as {"z":[0.04,null]} in meters). Anchors are a world point [x,y,z], "world" (world origin), "$entityId" (live body frame), {"initial":"entityId"} (initial body frame), or a region ID. The default "frame":"world" uses world axes through the anchor. "frame":"local" follows the anchor axes.',
      'A named region uses "region":regionId and optional "margin":meters (nonnegative padding, default zero). Rectangles and circles describe tabletop footprints with unrestricted Z. Cylinders constrain both radius and a Z interval in their named frame. A live region follows the full frame pose. Use a small explicit margin if contact penetration or measurement tolerance is appropriate.',
      'For position or region choose "match":"origin" (default), "center" (collision box center), "intersects" (any part of oriented collision box), or "inside" (whole oriented box). Use inside for full containment and center for aligning to a mark where the object may overhang. With tabletop footprints, add vertical, support or release constraints only when the task calls for them. Basket containment is independent of which surface supports the object.',
      'Distance uses "distance":{"to":anchor,"axes":"xy" or "xyz" (default),"measure":"origin", "center" (default) or "bounds","meters":[min,max]}. Bounds measures the shortest gap between the two oriented XY footprints, including zero for touch or overlap, and requires axes:"xy" and a live entity anchor. XY is horizontal in world coordinates. Point distances can also express displacement from the initial state.',
      'Orientation uses "angle":{"axis":"+Z","toward":"world:+Z","degrees":[min,max]}. The subject axis is local. Axes are signed XYZ strings or nonzero 3D vectors. The target can be "world:+Z", "$entityId:+X", a world direction vector, or {"frame":anchor,"axis":axis}. Angles are 0–180 degrees. A near-horizontal local up axis uses an angle range around 90 degrees and leaves rotation around world up unconstrained.',
      `Optional "support" is a direct upward contact from "table" or an entity (for the basket this is its inner floor). "gripperContact":true or false checks finger contact, which alone does not establish grasp. "linearSpeed" and "angularSpeed" accept nonnegative ranges in m/s and rad/s. For a goal that requires release and rest, consider gripperContact:false, linearSpeed:${JSON.stringify(restingSpeeds.linearSpeed)}, angularSpeed:${JSON.stringify(restingSpeeds.angularSpeed)} and a short hold such as 0.2 simulated seconds.`,
      '{"all":[conditions]} checks every child in one sample, {"any":[conditions]} checks at least one, {"sequence":[conditions]} remembers stages reached in order, and {"hold":[seconds,condition]} requires its child to stay true across consecutive simulation samples for that duration. Add a final all stage if earlier constraints must still hold at completion.',
      'Check the rule against the initial scene. For a requested change, the initial state should not already satisfy the goal, even before any hold time elapses. Use an initial-relative position or angle when relevant. Avoid encoding a manipulation route or adding unrelated constraints.',
      `Groups contain 2–${conditionLimits.group} children, with at most ${conditionLimits.nodes} total nodes and maximum depth ${conditionLimits.depth} from root depth 0.`,
    ].join('\n') : 'Set condition and unsupportedReason to null.',
  ];
  const message = await completion(config, [{ role: 'system', content: directions.join('\n') }, { role: 'user', content: JSON.stringify({ instruction: text, ...(judge ? { scene: describeScene(scene, initial) } : {}) }) }], undefined, signal);
  if (typeof message.content !== 'string' || message.content.length > 8192) throw new Error(msg.roboapi.invalidTask);
  let data;
  try { data = JSON.parse(message.content.trim().replace(/^```(?:json)?\s*\n([\s\S]*?)\n```$/i, '$1')); }
  catch { throw new Error(msg.roboapi.invalidJson); }
  const translation = typeof data?.english === 'string' ? data.english.trim() : '';
  const english = translate && translation.length <= 4096 && hasEnglishText(translation) ? translation : text;
  if (english.length > 4096 || !hasEnglishText(english)) throw new Error(msg.roboapi.invalidInstruction);
  let condition, warning;
  if (judge && data?.condition != null) {
    try { condition = compileCondition(data.condition, scene, initial); }
    catch (error) { warning = error.message; }
  } else if (judge) {
    const reason = data?.condition === null && typeof data.unsupportedReason === 'string' ? data.unsupportedReason.trim().slice(0, 400) : '';
    warning = reason || msg.roboapi.noRule;
  }
  return { english, condition, warning };
}
