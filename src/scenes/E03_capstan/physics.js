// Resolve the prefixed MJCF names once, without retaining WASM accessor handles.
export function initialize(runtime) {
  const { model } = runtime;
  const drive = model.actuator('objects/drive');
  runtime.drive = drive.id;
  drive.delete();
  runtime.channels = ['angle', 'blue_position', 'orange_position', 'blue_force', 'orange_force'].map(name => {
    const sensor = model.sensor(`objects/${name}`);
    const address = model.sensor_adr[sensor.id];
    sensor.delete();
    // Force sites are aligned with the world; both straight runs follow Y.
    return address + (name.endsWith('_force') ? 1 : 0);
  });
}

export const notebook = {
  turn({ data, drive }, angle) {
    if (!Number.isFinite(angle)) throw new TypeError('Expected a finite shaft angle in radians');
    data.ctrl[drive] = angle;
  },
  read({ data, channels }) {
    const values = data.sensordata;
    return channels.map(i => values[i]);
  },
};
