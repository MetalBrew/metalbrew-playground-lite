import { note, song, stack, rand } from 'walzerjs';

const breath = (line, level) =>
  note(line)
    .sound('gm_flute')
    .gain(level)
    .gate(0.94)
    .humanize(0.035)
    .pan(0.54)
    .room(0.16);

const flute = stack(
  breath('~ ~ ~ [g4 bb4]', 0.19).accent('.7 .7 .7 [.68 .91]').during('0-1'),
  breath('d5@3 [c5 bb4] g4@2 ~ [f4 g4]', 0.25).accent('1 .86 .76 .63').during('1-2'),
  breath('bb4@2 c5 d5 f5@3 ~', 0.235).accent('.74 .83 1 .82').during('2-3'),
  breath('~ ~ [d5 c5] [bb4 ~]', 0.18).nudge(0.016).during('3-4'),
  breath('g4 [bb4 d5] c5@2', 0.235).accent('.72 .92 1 .8').during('4-5'),
  breath('[~ d5] [f5 g5] bb5@2', 0.26).accent('.73 .85 1 .89').during('5-6'),
  breath('g5@3 [f5 d5] c5@2 [bb4 c5] ~', 0.275).accent('1 .9 .8 .66').during('6-7'),
  breath('g4@3 ~', 0.195).vib(4.6, 0.045).release(0.28).during('7-8'),
);

const harp = note(`
  <[g3 d4 ~ [bb4 c5] d5 ~ bb4 ~]
   [eb3 bb3 g4 ~ d4 ~ ~ ~]
   [bb2 f3 d4 ~ ~ bb4 [d5 c5] ~]
   [f3 c4 ~ g4 c5 ~ ~ ~]
   [eb3 bb3 ~ g4 bb4 ~ g4 d4]
   [g3 d4 bb4 ~ g4 [bb4 d5] ~ f5]
   [f3 c4 ~ g4 ~ c5 g4 ~]
   [g3 d4 bb4 ~ ~ ~ ~ ~]>
`)
  .sound('harp')
  .gain(0.255)
  .accent('1 .71 .82 .65 .89 .69 .76 .56')
  .humanize(0.075)
  .nudge(rand.range(0, 0.009))
  .release(0.68)
  .pan(0.32)
  .room(0.19);

const cello = note('<[~ d3@2 ~] eb2 [bb2@3 d3] [f3@2 g3 f3] [eb3@3 bb2] [g2 d3] [f2@3 c3] [g2@3 ~]>')
  .sound('gm_cello')
  .gain(0.21)
  .velocity('<.51 .73 .79 .91 .82 .92 1 .66>')
  .gate(0.92)
  .pan(0.56)
  .room(0.14);

const strings = note('<~ ~ [f3,bb3] [a3,c4] [g3,bb3] [bb3,d4] [a3,c4] [[g3,d4]@2 ~]>')
  .sound('gm_string_ensemble_1')
  .gain(0.105)
  .velocity('<0 0 .49 .58 .68 .93 1 .61>')
  .attack(0.29)
  .gate(0.9)
  .release(0.39)
  .pan(0.42)
  .room(0.24);

const timpani = note('<~ ~ ~ [~ ~ ~ f2] eb2 [~ ~ ~ [~ d2]] f2 g2>')
  .sound('timpani')
  .velocity('<0 0 0 .48 .76 .64 1 .59>')
  .gain(0.29)
  .room(0.21);

export default song(
  {
    title: '山脊来风',
    bpm: 88,
    bars: 8,
    seed: 829,
    loop: false,
    tail: 1.6,
    each: (track) => track.roomsize(2.7).roompredelay(0.022).roomlp(7400),
    master: {
      gain: 3.4,
      ceiling: -1.5,
      compressor: { threshold: -15, ratio: 1.6, attack: 0.032, release: 0.19 },
    },
  },
  { flute, harp, cello, strings, timpani },
);
