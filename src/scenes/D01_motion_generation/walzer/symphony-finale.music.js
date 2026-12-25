import { song, note, stack } from 'walzerjs';

const hall = (part, send) => part.room(send, 3.9).roomfade(1.84).roomlp(6900).roompredelay(0.024);

const trumpet = hall(
  note(`<
    [d4@3 a4 f4@2 e4 d4]
    [bb4@3 a4 g4@2 ~ a4]
    [d5@3 a4 f4@2 e4 d4]
    [c#4 e4 a4@2 c#5@2 ~ a4]
    [d5@3 a4 f#4@2 e4 d4]
    [g4@2 b4 d5 e5@2 c#5 a4]
    [f#5@3 e5 d5@2 c#5@2]
    [d5@3 ~@5]
  >`)
    .sound('gm_trumpet')
    .gain(0.33)
    .hpf(120)
    .velocity('<.73 .77 .87 .82 .89 .91 .98 1>')
    .accent('1 .85 .91 .79 .96 .86 .88 .81')
    .gate('<.91 .92 .89 .9 .94 .92 .96 .92>')
    .attack(0.016)
    .release(0.13)
    .humanize(0.035)
    .nudge(0.009)
    .pan(0.57),
  0.31,
);

const secondTrumpet = hall(
  note(`<
    [~@8]
    [~@8]
    [a4@3 f4 d4@2 ~@2]
    [~@4 e4@2 ~@2]
    [a4@3 f#4 d4@2 ~@2]
    [~@2 g4 b4 a4@2 e4@2]
    [d5@3 c#5 b4@2 a4@2]
    [a4@3 ~@5]
  >`)
    .sound('gm_trumpet')
    .gain(0.175)
    .hpf(140)
    .velocity('<.6 .6 .76 .72 .82 .84 .93 .98>')
    .gate(0.89)
    .attack(0.021)
    .release(0.14)
    .humanize(0.044)
    .nudge(0.017)
    .pan(0.68),
  0.34,
);

const answer = hall(
  stack(
    note(`<
      [~@4 a3@2 f3 e3]
      [d3@2 f3 g3 bb3@2 a3 g3]
      [~@4 d4@2 a3 f3]
      [e3@2 a3@2 g3@2 e3 c#3]
      [~@4 a3@2 f#3 e3]
      [d3@2 g3 b3 a3@2 g3 e3]
      [a3@2 d4@2 b3@2 a3@2]
      [f#3@3 ~@5]
    >`)
      .sound('gm_cello')
      .gain(0.33)
      .velocity('<.68 .79 .76 .83 .81 .88 .93 .97>')
      .gate(0.95)
      .attack(0.027)
      .release(0.17)
      .pan(0.61),
    note(`<
      [~@4 f3@2 d3 c#3]
      [bb2@2 d3 e3 g3@2 f3 e3]
      [~@4 a3@2 f3 d3]
      [c#3@2 e3@2 d3@2 c#3 a2]
      [~@4 f#3@2 d3 c#3]
      [b2@2 d3 g3 e3@2 d3 c#3]
      [f#3@2 a3@2 g3@2 e3@2]
      [d3@3 ~@5]
    >`)
      .sound('gm_clarinet')
      .gain(0.195)
      .velocity('<.63 .74 .71 .77 .76 .82 .87 .92>')
      .gate(0.96)
      .attack(0.032)
      .release(0.15)
      .pan(0.43)
      .nudge(0.008),
  )
    .humanize(0.04)
    .nudge(0.013),
  0.3,
);

const violins = hall(
  note(`<
    [d4 a4 [d5 a4] f4 a4 d5 [a4 f4] e4]
    [d4 f4 bb4 d5 [c5 bb4] a4 g4 [a4 c#5]]
    [d5 a4 [f4 a4] d5 f5 [e5 d5] a4 f4]
    [e4 a4 c#5 [e5 c#5] a4 e5 [d5 c#5] a4]
    [d5 a4 [d5 e5] f#5 a5 [f#5 e5] d5 a4]
    [b4 d5 [g5 f#5] d5 e5 a4 [c#5 e5] a5]
    [f#5 [d5 a4] d5 f#5 [g5 e5] d5 c#5 e5]
    [[d5,f#5]@3 ~@5]
  >`)
    .sound('gm_violin')
    .gain(0.245)
    .hpf(150)
    .velocity('<.61 .67 .78 .75 .8 .85 .94 1>')
    .accent('1 .7 .86 .73 .94 .72 .85 .76')
    .gate('<.54 .57 .53 .55 .63 .6 .68 .93>')
    .attack(0.009)
    .release(0.088)
    .humanize(0.075)
    .nudge(0.004)
    .pan(0.24),
  0.29,
);

const violas = hall(
  note(`<
    [[d4,f4] ~ [a3,d4] [a3,d4] [d4,f4] ~ [a3,d4] [a3,c#4]]
    [[bb3,d4] [bb3,d4] ~ [d4,f4] [bb3,d4] [a3,c4] [g3,bb3] ~]
    [[a3,d4] [a3,d4] ~ [d4,f4] [d4,f4] [a3,d4] ~ [a3,d4]]
    [[a3,c#4] ~ [c#4,e4] [c#4,e4] [a3,c#4] [g3,a3] [e3,a3] [a3,c#4]]
    [[a3,d4] [a3,d4] ~ [d4,f#4] [d4,f#4] ~ [a3,d4] [a3,c#4]]
    [[b3,d4] ~ [d4,g4] [b3,d4] [a3,c#4] [a3,e4] ~ [c#4,e4]]
    [[d4,f#4] [d4,f#4] [a3,d4] [d4,f#4] [b3,d4] [b3,d4] [a3,c#4] [a3,e4]]
    [[a3,d4,f#4]@3 ~@5]
  >`)
    .sound('gm_string_ensemble_1')
    .gain(0.177)
    .velocity('<.62 .66 .78 .73 .8 .84 .94 .98>')
    .accent('1 .73 .85 .76 .96 .73 .88 .77')
    .gate('<.57 .58 .61 .6 .66 .64 .72 .91>')
    .attack(0.014)
    .release(0.105)
    .humanize(0.06)
    .nudge(0.011)
    .pan(0.38),
  0.31,
);

const lowStrings = hall(
  note(`<
    [d2@2 a2 d3 d2@2 a2 c#3]
    [bb2@2 f2 bb2 g2@2 d3 a2]
    [d2 d3 a2 d3 d2@2 f2 a2]
    [a2@2 e2 a2 a2 e3 g2 a2]
    [d2@2 a2 d3 d2 a2 f#2 a2]
    [g2@2 d3 g2 a2@2 e3 a2]
    [d2 a2 d3 a2 g2 d3 a2 a1]
    [[d2,a2]@3 ~@5]
  >`)
    .sound('gm_cello')
    .gain(0.31)
    .velocity('<.69 .73 .84 .8 .86 .89 .96 1>')
    .accent('1 .78 .87 .76 .97 .79 .89 .82')
    .gate('<.73 .72 .68 .7 .76 .74 .79 .94>')
    .attack(0.014)
    .release(0.12)
    .humanize(0.045)
    .nudge(0.006)
    .pan(0.71),
  0.25,
);

const foundation = hall(
  note(`<
    [d2@4 d2@2 a1@2]
    [bb1@4 g1@2 a1@2]
    [d2@4 d2@2 f2@2]
    [a1@4 a1@3 ~]
    [d2@4 d2@2 f#2@2]
    [g1@4 a1@4]
    [d2@4 g1@2 a1@2]
    [d2@3 ~@5]
  >`)
    .sound('gm_acoustic_bass')
    .gain(0.34)
    .velocity('<.69 .73 .86 .78 .87 .9 .97 1>')
    .gate(0.88)
    .attack(0.018)
    .release(0.16)
    .lpf(2100)
    .humanize(0.035)
    .nudge(0.003)
    .pan(0.5),
  0.19,
);

const broadStrings = hall(
  note(`<
    [[d3,a3,f4]@5 ~@3]
    [[bb2,f3,d4]@4 [g2,d3,bb3]@3 ~]
    [[d3,a3,f4]@6 ~@2]
    [[a2,e3,c#4]@4 [a2,g3,c#4]@3 ~]
    [[d3,a3,f#4]@6 [a3,e4]@2]
    [[g3,b3,d4]@4 [a3,c#4,e4]@4]
    [[d3,a3,d4,f#4]@4 [g3,b3,d4]@2 [a3,c#4,e4]@2]
    [[d3,a3,d4,f#4]@3 ~@5]
  >`)
    .sound('gm_string_ensemble_1')
    .gain(0.136)
    .hpf(110)
    .velocity('<.47 .54 .68 .64 .82 .85 .96 1>')
    .gate(0.96)
    .attack(0.065)
    .release(0.23)
    .nudge(0.014)
    .pan(0.56),
  0.39,
);

const highStrings = hall(
  note(`<
    [~@8]
    [~@6 g5 a5]
    [f5@3 e5 d5@2 ~@2]
    [~@4 a4@2 c#5@2]
    [f#5@3 e5 d5@2 a4@2]
    [b4@2 d5@2 c#5@2 e5@2]
    [a5@3 g5 f#5@2 e5@2]
    [[d5,a5]@3 ~@5]
  >`)
    .sound('gm_string_ensemble_1')
    .gain(0.15)
    .hpf(220)
    .velocity('<.5 .51 .66 .61 .78 .83 .94 .99>')
    .gate(0.94)
    .attack(0.043)
    .release(0.21)
    .humanize(0.035)
    .nudge(0.019)
    .pan(0.18),
  0.4,
);

const woodwind = hall(
  note(`<
    [~@8]
    [~@4 d5@2 c5 bb4]
    [~@8]
    [~@5 e5 d5 c#5]
    [~@4 a5@2 f#5 e5]
    [d5@2 g5@2 ~@2 e5 a5]
    [a5@3 g5 f#5@2 e5@2]
    [f#5@3 ~@5]
  >`)
    .sound('gm_flute')
    .gain(0.18)
    .hpf(210)
    .velocity('<.5 .64 .5 .67 .73 .78 .86 .92>')
    .gate(0.91)
    .attack(0.023)
    .release(0.16)
    .humanize(0.04)
    .nudge(0.021)
    .pan(0.35),
  0.35,
);

const timpani = hall(
  stack(
    note(`<
      [d2@3 ~@3 a1@2]
      [bb1@3 ~@3 a1@2]
      [d2@3 ~ d2@2 a1@2]
      [a1@3 ~@3 a1 a1]
      [d2@4 ~@2 a1@2]
      [g1@3 ~ a1@2 a1 a1]
      [d2@3 ~ g1@2 a1@2]
      [d2@3 ~@5]
    >`)
      .sound('timpani')
      .gain(0.43)
      .hpf(28)
      .velocity('<.68 .62 .91 .73 .89 .81 .98 1>')
      .accent('1 .74 .74 .72 .89 .76 .81 .68')
      .gate(0.91)
      .release(0.28)
      .humanize(0.025),
    note(`<
      [~@8]
      [~@8]
      [~@8]
      [~@6 a1@2]
      [~@8]
      [~@6 a1@2]
      [~@6 a1@2]
      [~@8]
    >`)
      .sound('timpaniRoll')
      .gain(0.185)
      .velocity('<.5 .5 .5 .65 .5 .75 .89 .5>')
      .attack(0.07)
      .gate(0.96)
      .release(0.09),
  ).pan(0.5),
  0.32,
);

const cymbals = hall(
  stack(
    note(`<
      [~@8]
      [~@4 c4@4]
      [~@8]
      [~@4 c4@4]
      [~@8]
      [~@4 c4@4]
      [~@5 c4@3]
      [~@8]
    >`)
      .sound('cymbalSwell')
      .gain(0.155)
      .velocity('<.45 .56 .5 .67 .5 .83 .94 .5>')
      .gate(0.97)
      .release(0.17)
      .pan(0.65),
    note(`<
      [~@8]
      [~@8]
      [c4@2 ~@6]
      [~@8]
      [c4@2 ~@6]
      [~@8]
      [c4@3 ~@5]
      [c4@2 ~@6]
    >`)
      .sound('crash')
      .gain(0.135)
      .velocity('<.5 .5 .65 .5 .71 .5 .88 1>')
      .release(0.38)
      .pan(0.44),
  ),
  0.36,
);

export default song(
  {
    title: '破晓之誓 · Finale in D',
    bpm: 120,
    bars: 8,
    seed: 718,
    loop: false,
    tail: 0,
    polyphony: 128,
    master: {
      gain: 1.55,
      ceiling: -1.2,
      compressor: {
        threshold: -15,
        ratio: 1.65,
        attack: 0.025,
        release: 0.19,
      },
    },
  },
  {
    trumpet,
    secondTrumpet,
    answer,
    violins,
    violas,
    lowStrings,
    foundation,
    broadStrings,
    highStrings,
    woodwind,
    timpani,
    cymbals,
  },
);
