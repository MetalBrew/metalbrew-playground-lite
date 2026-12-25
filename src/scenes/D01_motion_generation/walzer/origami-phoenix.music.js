import { note, sound, stack, song } from 'walzerjs';

const silk = (pattern, level, position) =>
  note(pattern)
    .sound('harp')
    .gain(level)
    .pan(position)
    .humanize(0.085)
    .gate(0.91)
    .release(0.42)
    .room(0.17, 3.4);

const folds = stack(
  silk('[eb5 ~ ~ bb4 f5 ~] ~ [~ g5 ~ f5 ~ ~] ~', 0.235, 0.39).accent('1 .78 .91 .72').during('0-1'),
  silk('~ [~ ~ eb5 ~ bb4 ~] ~ [g4 ~ ~ ~ ~ ~]', 0.165, 0.62).nudge(0.014).during('0-1'),
  silk('~ [bb4 eb5 ~ g5 ~ f5] ~ [~ ~ c5 ~ bb4 ~]', 0.205, 0.38)
    .accent('.8 1 .75 .83')
    .nudge(0.006)
    .during('1-2'),
  silk('[~ ~ g4 ~ ~ ~] ~ [~ eb5 ~ ~ ~ c5] ~', 0.145, 0.64).nudge(0.019).during('1-2'),
);

const current = stack(
  silk('[eb4 ~ bb4 c5 ~ eb5] [f5 g5 ~ bb5 ~ g5] [~ f5 eb5 ~ bb4 c5] [eb5 ~ f5 g5 ~ bb5]', 0.199, 0.34)
    .accent('.68 .81 .89 1')
    .gate(0.78)
    .nudge(0.004)
    .during('2-3'),
  silk('[~ ~ ~ g4 bb4 ~] [~ ~ eb5 ~ g5 ~] [c5 ~ ~ g4 ~ bb4] [~ c5 ~ ~ eb5 ~]', 0.157, 0.67)
    .accent('.72 .84 .76 1')
    .gate(0.83)
    .nudge(0.022)
    .during('2-3'),
  silk('[eb4 bb4 eb5 g5 bb5 eb6] ~ [c5 ~ g5 bb5 ~ c6] ~', 0.24, 0.31)
    .accent('1 .74 .89 .7')
    .nudge(0.003)
    .during('3-4'),
  silk('[~ ~ g4 ~ c5 ~] [eb5 ~ f5 ~ g5 bb5] [~ ~ eb5 ~ g5 ~] [bb5 ~ g5 ~ ~ f5]', 0.183, 0.7)
    .accent('.76 .96 .78 .88')
    .nudge(0.021)
    .during('3-4'),
);

const resonance = stack(
  silk('eb3@2 ~ bb3', 0.237, 0.48).gate(0.78).release(0.82).during('0-1'),
  silk('~ c4@2 ~', 0.185, 0.54).gate(0.81).release(0.7).nudge(0.012).during('1-2'),
  silk('eb3@2 bb3 ~', 0.235, 0.47).gate(0.86).release(0.73).during('2-3'),
  silk('[eb3,bb3]@2 [g3,eb4] ~', 0.252, 0.49).gate(0.84).release(0.91).during('3-4'),
  silk('[eb3,bb3,eb4] ~ ~ ~', 0.252, 0.5).gate(0.92).release(1.12).during('4-5'),
).lpf(5200);

const breath = (pattern, level) =>
  note(pattern)
    .sound('gm_flute')
    .gain(level)
    .pan(0.535)
    .attack(0.024)
    .release(0.24)
    .gate(0.94)
    .humanize(0.045)
    .vib(4.7, '<0 .035 0 .027 .048>')
    .hpf(240)
    .lpf(7200)
    .room(0.21, 3.4);

const flute = stack(
  breath('~ ~ ~ [~ bb4]', 0.142).nudge(0.031).during('0-1'),
  breath('eb5@3 [g5 f5] bb4@2 ~ ~', 0.207).accent('1 .94 .82 .66').nudge(0.018).during('1-2'),
  breath('~ [~ bb4] [c5 eb5] g5', 0.196).accent('.61 .72 .88 1').attack(0.014).nudge(0.026).during('2-3'),
  breath('bb5@3 [g5 f5] eb5@2 [~ g5] [bb5 c6]', 0.226)
    .accent('1 .91 .79 .96')
    .attack(0.018)
    .gate(0.97)
    .nudge(0.012)
    .during('3-4'),
  breath('eb6@3 ~ ~ ~ ~ ~', 0.212).attack(0.039).release(0.64).gate(0.86).nudge(0.008).during('4-5'),
);

const air = stack(
  sound('~ ~ ~ [~ pink]').gain(0.022).attack(0.075).release(0.16).gate(0.65).during('0-1'),
  sound('pink ~ ~ ~').gain(0.018).attack(0.12).release(0.27).gate(0.63).during('1-2'),
  sound('~ pink@3').gain(0.032).attack(1.22).release(0.42).gate(0.96).during('2-3'),
  sound('pink@3 ~').gain(0.039).attack(0.33).release(0.65).gate(0.82).during('3-4'),
  sound('pink ~ ~ ~').gain(0.028).attack(0.045).release(0.82).gate(0.55).during('4-5'),
)
  .postgain(0.38)
  .hpf(2800)
  .lpf(8100)
  .pan(0.55)
  .room(0.31, 3.4);

const paper = stack(
  sound('[~ white ~ ~ ~ white] ~ [~ ~ white ~ ~ ~] ~')
    .gain(0.024)
    .accent('1 .62 .77 .56')
    .pan(0.32)
    .during('0-1'),
  sound('~ [white ~ ~ ~ white ~] ~ [~ ~ ~ white ~ ~]').gain(0.019).pan(0.68).nudge(0.016).during('1-2'),
  sound('[~ ~ white ~ ~ ~] ~ ~ ~').gain(0.013).pan(0.43).during('2-3'),
)
  .adsr(0.004, 0.038, 0.025, 0.047)
  .gate(0.32)
  .postgain(0.46)
  .hpf(4100)
  .lpf(9300)
  .humanize(0.19)
  .room(0.095, 3.4);

const glint = (pattern, level, position) =>
  note(pattern)
    .sound('vibraphone')
    .hpf(950)
    .gain(level)
    .pan(position)
    .adsr(0.012, 0.38, 0.09, 0.77)
    .gate(0.68)
    .room(0.39, 3.4);

const harmonics = stack(
  glint('~ ~ [~ g6] ~', 0.048, 0.69).nudge(0.023).during('0-1'),
  glint('~ ~ ~ [~ eb6]', 0.042, 0.29).nudge(0.017).during('1-2'),
  glint('~ [~ bb6] ~ [~ g6]', 0.044, 0.72).nudge(0.028).during('2-3'),
  glint('[~ eb7] ~ [~ bb6] ~', 0.052, 0.27).nudge(0.015).during('3-4'),
  glint('eb7 ~ ~ ~', 0.061, 0.61).release(1.24).nudge(0.019).during('4-5'),
  glint('[~ ~ bb6 ~ ~ ~] ~ ~ ~', 0.032, 0.33).release(1.06).nudge(0.011).during('4-5'),
);

const ascent = stack(
  silk('[eb5 bb5 eb6 ~ ~ ~] ~ ~ ~', 0.244, 0.36).accent('1 .79 .62 .5').release(0.98).during('4-5'),
  silk('[~ g5 ~ ~ bb5 ~] ~ ~ ~', 0.15, 0.69).release(0.85).nudge(0.018).during('4-5'),
);

export default song(
  {
    title: '折纸凤凰',
    bpm: 75,
    bars: 5,
    seed: 157,
    loop: false,
    tail: 0,
    polyphony: 64,
    each: (track) => track.roomfade(1.55).roompredelay(0.025).roomlp(7200),
    master: {
      gain: 2.05,
      ceiling: -1.2,
      compressor: {
        threshold: -16,
        ratio: 1.7,
        attack: 0.029,
        release: 0.21,
      },
    },
  },
  {
    folds,
    current,
    resonance,
    flute,
    air,
    paper,
    harmonics,
    ascent,
  },
);
