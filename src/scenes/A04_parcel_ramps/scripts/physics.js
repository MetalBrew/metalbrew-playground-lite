import { Quaternion } from 'three';
import { parcelCenter, randomParcelOrientation, setParcelPose } from '@lite/shared/parcel-pose.js';

const rotation = new Quaternion();
const center = [0, 0, 0];
const randomItem = (items) => items[Math.floor(Math.random() * items.length)];

export function initialize(runtime) {
  const { meta, model } = runtime;
  const gripperGeoms = new Set();
  for (let geom = 0; geom < model.ngeom; geom++) {
    if (!model.geom_contype[geom] && !model.geom_conaffinity[geom]) continue;
    let body = model.geom_bodyid[geom];
    while (body && !meta.wrists.includes(body)) body = model.body_parentid[body];
    if (body) gripperGeoms.add(geom);
  }
  runtime.parcelFeed = {
    gripperGeoms,
    items: meta.objects.map((body, index) => {
      const skin = runtime.skin.findIndex(({ bones }) => meta.parcel_bodies[index].includes(bones[0].body));
      return {
        index,
        sequence: 0,
        radius: Math.hypot(...meta.dimensions[index]) / 2,
        parking: meta.parcel_rest[index][0].map((value, axis) => value - meta.parcel_local[index][0][axis]),
        node:
          skin < 0 ? `body_${meta.visualBodies ? meta.visualBodies.indexOf(body) : body}` : `skin_${skin}`,
      };
    }),
  };
}

function parcelsInContact({ model, data, meta, parcelFeed }) {
  const touching = new Set();
  const contacts = data.contact;
  for (let i = 0; i < data.ncon; i++) {
    const contact = contacts.get(i);
    for (let side = 0; side < 2; side++) {
      if (!parcelFeed.gripperGeoms.has(contact.geom[1 - side])) continue;
      const geom = contact.geom[side];
      if (geom >= 0) touching.add(meta.objects.indexOf(model.geom_bodyid[geom]));
      else {
        const start = model.flex_vertadr[contact.flex[side]];
        touching.add(meta.parcel_vertices.findIndex(([first, count]) => count && first === start));
      }
    }
    contact.delete();
  }
  contacts.delete();
  return touching;
}

function chooseParcel(runtime) {
  const { data, model, meta, parcelFeed: feed } = runtime;
  const unused = feed.items.filter((item) => !item.sequence);
  if (unused.length) return randomItem(unused);

  const touching = parcelsInContact(runtime);
  const available = [];
  const geomPositions = data.geom_xpos,
    geomRadii = model.geom_rbound;
  for (const item of feed.items) {
    if (touching.has(item.index)) continue;
    parcelCenter(runtime, item.index, center);
    let clearance = Infinity;
    for (const geom of feed.gripperGeoms) {
      const offset = geom * 3;
      const distance = Math.hypot(
        center[0] - geomPositions[offset],
        center[1] - geomPositions[offset + 1],
        center[2] - geomPositions[offset + 2],
      );
      clearance = Math.min(clearance, distance - item.radius - geomRadii[geom]);
    }
    available.push({ item, clearance, returned: center[2] < meta.parcel_feed.returnHeight });
  }
  if (!available.length) return null;
  const returned = available.filter(({ returned }) => returned);
  const candidates = returned.length ? returned : available;
  const batch = ({ item }) => Math.floor((item.sequence - 1) / feed.items.length);
  const oldest = Math.min(...candidates.map(batch));
  const firstBatch = candidates.filter((candidate) => batch(candidate) === oldest);
  const distant = firstBatch.filter(({ clearance }) => clearance > 0.02);
  if (distant.length) return randomItem(distant).item;
  return firstBatch.reduce((a, b) => (a.clearance > b.clearance ? a : b)).item;
}

function release(runtime, item) {
  const { meta, parcelFeed: feed } = runtime;
  randomParcelOrientation(meta.soft[item.index], rotation);
  setParcelPose(runtime, item.index, ...meta.parcel_feed.position, rotation);
  item.sequence = ++feed.count;
  feed.hidden = feed.items.filter((parcel) => !parcel.sequence).map((parcel) => parcel.node);
}

export function reset(runtime) {
  const { parcelFeed: feed, meta, data } = runtime;
  feed.count = 0;
  rotation.identity();
  for (const item of feed.items) {
    setParcelPose(runtime, item.index, ...item.parking, rotation);
    item.sequence = 0;
  }
  release(runtime, randomItem(feed.items));
  feed.next = data.time + meta.parcel_feed.interval;
}

export function beforeStep(runtime) {
  const { parcelFeed: feed, data, meta } = runtime;
  if (data.time + meta.dt / 2 < feed.next) return;
  const item = chooseParcel(runtime);
  if (item) release(runtime, item);
  feed.next += item ? meta.parcel_feed.interval : 0.1;
}

export function status({ parcelFeed }, snapshot) {
  snapshot.parcelsFed = parcelFeed.count;
  snapshot.parkedParcels = parcelFeed.hidden;
}

export function transfer({ parcelFeed: before }, { parcelFeed: after }) {
  after.count = before.count;
  after.next = before.next;
  after.items.forEach((item, i) => {
    item.sequence = before.items[i].sequence;
  });
  after.hidden = after.items.filter((item) => !item.sequence).map((item) => item.node);
}

export function bind(meta, { body, q, v, geom }) {
  const remap = (rows, ids) => rows.map((row) => row.map((i) => ids[i]));
  meta.parcel_bodies = remap(meta.parcel_bodies, body);
  meta.parcel_q = remap(meta.parcel_q, q);
  meta.parcel_v = remap(meta.parcel_v, v);
}
