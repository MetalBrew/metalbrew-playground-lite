import { Liquid } from '@lite/shared/liquid/physics.js';
import { sectionVolume } from '@lite/shared/liquid/surface.js';
import { cupLimit, drinks } from './drinks.js';

const activeStages = new Set(['heating', 'extracting', 'diluting']);
const brewRate = 40;
const dose = 0.25;
const settlingTime = 0.24;

class CoffeeMachine {
  constructor({ data, meta, model }) {
    this.data = data;
    this.model = model;
    this.robotGeoms = meta.collision_meta.robot;
    this.config = meta.coffee;
    const { cup, cups, nozzle, desk, drip, serve } = this.config;
    this.capacity = Math.floor(sectionVolume(cup.profile, cup.mouth) * 1e6);
    this.cups = [];
    cups.forEach(({ body, dof, base }) => {
      const liquid = new Liquid(
        {
          bodies: { nozzle, flask: body },
          flask: { ...cup, capacity: this.capacity },
          shell: cup.shell,
          outlet: 0,
          desk,
          floor: 0,
          surfaces: [drip, serve],
          freeSurface: true,
          maxFlow: brewRate,
          packetMl: dose,
        },
        this.cups[0]?.liquid,
      );
      liquid.setVessel(body, dof);
      this.cups.push({ body, dof, base, liquid });
    });
    this.buttonsPressed = new Uint8Array(this.config.buttons.length);
    this.support = new Map();
    this.robotContacts = new Set();
    this.reset();
  }

  reset() {
    this.cycle = 'cup';
    for (const cup of this.cups) {
      cup.liquid.reset(this.data.time);
      cup.drink = cup.delivery = null;
      cup.serveTime = Infinity;
    }
    this.cup = this.candidate = this.latest = null;
    this.candidateTime = Infinity;
    this.made = this.served = 0;
    this.warmup = 0;
    this.aligned = this.misaligned = false;
    this.buttonsPressed.fill(0);
  }

  baseReady(cup, height) {
    const { qvel, xpos, xquat } = this.data;
    const q = cup.body * 4;
    const d = cup.dof;
    return (
      Math.abs(xpos[cup.body * 3 + 2] - height) < 0.009 &&
      1 - 2 * (xquat[q + 1] ** 2 + xquat[q + 2] ** 2) > 0.973 &&
      Math.hypot(qvel[d], qvel[d + 1], qvel[d + 2]) < 0.1 &&
      Math.hypot(qvel[d + 3], qvel[d + 4], qvel[d + 5]) < 0.9
    );
  }

  updateSupport() {
    this.support.clear();
    this.robotContacts.clear();
    const { ncon } = this.data;
    if (!ncon) return;
    const contacts = this.data.contact;
    const geomBodies = this.model.geom_bodyid;
    const { drip, serve } = this.config;
    try {
      for (let i = 0; i < ncon; i++) {
        const contact = contacts.get(i);
        try {
          if (contact.dist > 0.002) continue;
          const a = contact.geom1,
            b = contact.geom2;
          if (this.robotGeoms[a]) this.robotContacts.add(geomBodies[b]);
          if (this.robotGeoms[b]) this.robotContacts.add(geomBodies[a]);
          const surface = a === drip.geom || a === serve.geom ? a : b;
          if (surface === drip.geom || surface === serve.geom)
            this.support.set(surface === a ? b : a, surface);
        } finally {
          contact.delete();
        }
      }
    } finally {
      contacts.delete();
    }
  }

  atNozzle(cup) {
    const { xpos, xmat } = this.data;
    const i = cup.body * 3,
      r = cup.body * 9;
    const { outlet, drip } = this.config;
    if (this.support.get(cup.base) !== drip.geom || !this.baseReady(cup, drip.z)) return false;
    const mouth = this.config.cup.mouth;
    const x = xpos[i] + mouth * xmat[r + 2];
    const y = xpos[i + 1] + mouth * xmat[r + 5];
    return Math.hypot(outlet[0] - x, outlet[1] - y) < 0.022;
  }

  onTray(cup) {
    const { x, y, z } = this.config.serve;
    const { xpos } = this.data;
    const i = cup.body * 3;
    const margin = this.config.cup.outerRadius;
    return (
      !this.robotContacts.has(cup.body) &&
      this.support.get(cup.base) === this.config.serve.geom &&
      this.baseReady(cup, z) &&
      xpos[i] >= x[0] + margin &&
      xpos[i] <= x[1] - margin &&
      xpos[i + 1] >= y[0] + margin &&
      xpos[i + 1] <= y[1] - margin
    );
  }

  pressedButton() {
    let chosen;
    this.config.buttons.forEach(({ qpos, drink }, i) => {
      const travel = this.data.qpos[qpos];
      if (travel < this.config.buttonTravel * 0.22) this.buttonsPressed[i] = 0;
      if (travel < this.config.buttonTravel * 0.65 || this.buttonsPressed[i]) return;
      this.buttonsPressed[i] = 1;
      chosen ??= drink;
    });
    return chosen;
  }

  applyWeight() {
    const { xfrc_applied, xmat, xpos, xipos } = this.data;
    for (const { body, drink, liquid } of this.cups) {
      if (!drink) continue;
      const i = body * 6,
        p = body * 3,
        r = body * 9;
      const force = -9.81 * liquid.stored * 0.001;
      const height = (this.config.cup.base + liquid.level()) / 2;
      const x = xpos[p] + height * xmat[r + 2] - xipos[p];
      const y = xpos[p + 1] + height * xmat[r + 5] - xipos[p + 1];
      xfrc_applied[i + 2] = force;
      xfrc_applied[i + 3] = y * force;
      xfrc_applied[i + 4] = -x * force;
    }
  }

  selectCup(chosen) {
    const { data, cups } = this;
    if (this.made >= cupLimit) {
      this.cycle = 'limit';
      this.misaligned = false;
      return;
    }
    const candidate = cups.find((cup) => this.atNozzle(cup));
    if (candidate !== this.candidate) {
      this.candidate = candidate;
      this.candidateTime = data.time;
    }
    const { xpos } = data;
    const { outlet, drip } = this.config;
    this.misaligned =
      !candidate &&
      cups.some(({ body }) => {
        const i = body * 3;
        return (
          Math.abs(xpos[i] - outlet[0]) < 0.082 &&
          Math.abs(xpos[i + 1] - outlet[1]) < 0.105 &&
          Math.abs(xpos[i + 2] - drip.z) < 0.08
        );
      });
    this.cycle = 'cup';
    if (!candidate || data.time - this.candidateTime < 0.18) return;
    if (candidate.liquid.stored >= dose || candidate.liquid.live) {
      this.cycle = 'filled';
      return;
    }
    this.cycle = 'select';
    if (!chosen) return;
    this.cup = this.latest = candidate;
    candidate.drink = chosen;
    candidate.delivery = null;
    candidate.serveTime = Infinity;
    candidate.liquid.resetDispensing();
    this.warmup = 0.95;
    this.cycle = 'heating';
  }

  step(dt) {
    const { data } = this;
    this.updateSupport();
    const chosen = this.pressedButton();
    if (!this.cup) this.selectCup(chosen);
    const cup = this.cup;
    const recipe = drinks[cup?.drink];
    this.aligned = Boolean(this.cup && this.atNozzle(this.cup));
    if (this.aligned && this.cycle === 'heating') {
      this.warmup -= dt;
      if (this.warmup <= 0) this.cycle = 'extracting';
    }
    let flow = 0,
      limit;
    if (this.aligned && this.cycle === 'extracting') {
      flow = 0.74;
      limit = recipe.extract;
    } else if (this.aligned && this.cycle === 'diluting') {
      flow = 1;
      limit = recipe.volume;
    }
    for (const vessel of this.cups) {
      if (vessel === cup) vessel.liquid.update(data, flow, false, false, limit);
      else vessel.liquid.update(data, 0, false, false);
    }
    if (cup) this.finishCycle(cup, recipe);
    for (const vessel of this.cups) this.updateDelivery(vessel);
  }

  finishCycle(cup, recipe) {
    const { data } = this;
    const { liquid } = cup;
    if (this.cycle === 'extracting' && liquid.emitted >= recipe.extract && recipe.extract < recipe.volume) {
      this.cycle = 'diluting';
    }
    if ((this.cycle === 'extracting' || this.cycle === 'diluting') && liquid.emitted >= recipe.volume) {
      this.cycle = 'draining';
      this.dripUntil = data.time + settlingTime;
    }
    if (this.cycle === 'draining' && data.time >= this.dripUntil) {
      this.cycle = 'ready';
      cup.delivery = 'transfer';
      this.made++;
    }
    if (this.cycle !== 'ready') return;
    const { xpos } = data;
    const i = cup.body * 3;
    const { outlet, drip } = this.config;
    if (
      Math.hypot(xpos[i] - outlet[0], xpos[i + 1] - outlet[1]) <= 0.057 &&
      Math.abs(xpos[i + 2] - drip.z) <= 0.047
    )
      return;
    this.cup = this.candidate = null;
    this.selectCup();
  }

  updateDelivery(cup) {
    if (cup.delivery !== 'transfer') return;
    const { liquid } = cup;
    if (liquid.stored < dose) {
      if (!liquid.live) cup.delivery = 'empty';
    } else if (this.onTray(cup)) {
      cup.serveTime = Math.min(cup.serveTime, this.data.time);
      if (this.data.time - cup.serveTime >= 0.42) {
        cup.delivery = 'served';
        this.served++;
      }
    } else {
      cup.serveTime = Infinity;
    }
  }

  status() {
    const { cycle, cup, cups, config, made, served } = this;
    const machineStage = activeStages.has(cycle) && !this.aligned ? 'paused' : cycle;
    const showDelivery = ['cup', 'ready', 'limit'].includes(machineStage) && !this.misaligned;
    const focused =
      cup ?? (showDelivery ? (cups.find((vessel) => vessel.delivery === 'transfer') ?? this.latest) : null);
    const drink = focused?.drink ?? null;
    const dose = drink ? drinks[drink].volume : 0;
    const progress = dose ? focused.liquid.emitted / dose : 0;
    const spillFields = cups[0].liquid;
    return {
      stage: showDelivery ? (focused?.delivery ?? machineStage) : machineStage,
      progress,
      misaligned: this.misaligned,
      machine: {
        stage: machineStage,
        drink: cup?.drink ?? null,
        progress: cup ? progress : 0,
        misaligned: this.misaligned,
        dispensed: cup?.liquid.emitted ?? 0,
      },
      drink,
      dose,
      capacity: this.capacity,
      volume: focused?.liquid.stored ?? 0,
      spilled: cups.reduce((total, { liquid }) => total + liquid.spilled, 0),
      made,
      served,
      limit: cupLimit,
      cups: cups.map(({ body, drink, liquid }) => ({
        body,
        drink,
        volume: liquid.stored,
        liquidPlane: [...liquid.freeSurface.up, liquid.freeSurface.offset],
        ...liquid.flowSnapshot(),
      })),
      cupProfile: config.cup.profile,
      desk: config.desk,
      puddle: spillFields.puddle.snapshot(),
      spills: spillFields.surfaces.map(({ puddle, ...surface }) => ({ ...surface, ...puddle.snapshot() })),
      display: config.display,
      buttons: config.buttons,
      buttonSize: config.buttonSize,
    };
  }
}

export function initialize(runtime) {
  runtime.coffee = new CoffeeMachine(runtime);
}
export function reset({ coffee, data }) {
  for (const { body } of coffee.config.cups) data.xfrc_applied.fill(0, body * 6, body * 6 + 6);
  coffee.reset();
}
export function beforeStep({ coffee }) {
  coffee.applyWeight();
}
export function step({ coffee, meta }) {
  coffee.step(meta.dt);
}
export function status({ coffee }, result) {
  result.coffee = coffee.status();
}

export function transfer({ coffee: before }, { coffee: after }) {
  for (const key of [
    'cycle',
    'made',
    'served',
    'warmup',
    'candidateTime',
    'dripUntil',
    'aligned',
    'misaligned',
  ])
    after[key] = before[key];
  for (const key of ['cup', 'candidate', 'latest'])
    after[key] = after.cups[before.cups.indexOf(before[key])] ?? null;
  after.buttonsPressed.set(before.buttonsPressed);
  after.cups.forEach((cup, i) => {
    const { liquid, drink, delivery, serveTime } = before.cups[i];
    Object.assign(cup, { drink, delivery, serveTime });
    liquid.transferTo(cup.liquid);
  });
}
