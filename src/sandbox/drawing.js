// The only drawing values leaving a shared example are plain data.
export function drawing() {
  let batch = [];
  const visual = {
    draw(id, spec) {
      if (spec.map?.getContext) {
        const canvas = spec.map;
        spec = { ...spec, map: canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height) };
      }
      batch.push(['draw', id, spec]);
    },
    remove: (id) => batch.push(['remove', id]),
    visible: (name, value) => batch.push(['visible', name, value]),
    material: (name, spec) => batch.push(['material', name, spec]),
    indicator: (geom, on) => batch.push(['indicator', geom, on]),
  };
  return {
    visual,
    flush() {
      const values = batch;
      batch = [];
      return values;
    },
  };
}
