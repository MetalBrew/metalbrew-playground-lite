import { song, note, stack } from "walzerjs";

const hall = (part, send) =>
  part.room(send, 4.8).roomfade(2.65).roomlp(6900).roompredelay(.024);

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
    .sound("gm_trumpet")
    .gain(.39)
    .velocity("<.73 .77 .87 .82 .89 .91 .98 1>")
    .accent("1 .85 .91 .79 .96 .86 .88 .81")
    .gate("<.91 .92 .89 .9 .94 .92 .96 .92>")
    .attack(.016)
    .release(.13)
    .humanize(.035)
    .nudge(.009)
    .pan(.57),
  .31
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
    .sound("gm_trumpet")
    .gain(.205)
    .velocity("<.6 .6 .76 .72 .82 .84 .93 .98>")
    .gate(.89)
    .attack(.021)
    .release(.14)
    .humanize(.044)
    .nudge(.017)
    .pan(.68),
  .34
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
      .sound("gm_cello")
      .gain(.33)
      .velocity("<.68 .79 .76 .83 .81 .88 .93 .97>")
      .gate(.95)
      .attack(.027)
      .release(.17)
      .pan(.61),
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
      .sound("gm_clarinet")
      .gain(.195)
      .velocity("<.63 .74 .71 .77 .76 .82 .87 .92>")
      .gate(.96)
      .attack(.032)
      .release(.15)
      .pan(.43)
      .nudge(.008)
  )
    .humanize(.04)
    .nudge(.013),
  .3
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
    .sound("gm_violin")
    .gain(.235)
    .velocity("<.61 .67 .78 .75 .8 .85 .94 1>")
    .accent("1 .7 .86 .73 .94 .72 .85 .76")
    .gate("<.54 .57 .53 .55 .63 .6 .68 .93>")
    .attack(.009)
    .release(.088)
    .humanize(.075)
    .nudge(.004)
    .pan(.24),
  .29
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
    .sound("gm_string_ensemble_1")
    .gain(.177)
    .velocity("<.62 .66 .78 .73 .8 .84 .94 .98>")
    .accent("1 .73 .85 .76 .96 .73 .88 .77")
    .gate("<.57 .58 .61 .6 .66 .64 .72 .91>")
    .attack(.014)
    .release(.105)
    .humanize(.06)
    .nudge(.011)
    .pan(.38),
  .31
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
    .sound("gm_cello")
    .gain(.31)
    .velocity("<.69 .73 .84 .8 .86 .89 .96 1>")
    .accent("1 .78 .87 .76 .97 .79 .89 .82")
    .gate("<.73 .72 .68 .7 .76 .74 .79 .94>")
    .attack(.014)
    .release(.12)
    .humanize(.045)
    .nudge(.006)
    .pan(.71),
  .25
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
    .sound("gm_acoustic_bass")
    .gain(.34)
    .velocity("<.69 .73 .86 .78 .87 .9 .97 1>")
    .gate(.88)
    .attack(.018)
    .release(.16)
    .lpf(2100)
    .humanize(.035)
    .nudge(.003)
    .pan(.5),
  .19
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
    .sound("gm_string_ensemble_1")
    .gain(.158)
    .velocity("<.47 .54 .68 .64 .82 .85 .96 1>")
    .gate(.96)
    .attack(.065)
    .release(.23)
    .nudge(.014)
    .pan(.56),
  .39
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
    .sound("gm_string_ensemble_1")
    .gain(.179)
    .velocity("<.5 .51 .66 .61 .78 .83 .94 .99>")
    .gate(.94)
    .attack(.043)
    .release(.21)
    .humanize(.035)
    .nudge(.019)
    .pan(.18),
  .4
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
    .sound("gm_flute")
    .gain(.143)
    .velocity("<.5 .64 .5 .67 .73 .78 .86 .92>")
    .gate(.91)
    .attack(.023)
    .release(.16)
    .humanize(.04)
    .nudge(.021)
    .pan(.35),
  .35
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
      .sound("timpani")
      .gain(.49)
      .velocity("<.68 .62 .91 .73 .89 .81 .98 1>")
      .accent("1 .74 .74 .72 .89 .76 .81 .68")
      .gate(.91)
      .release(.28)
      .humanize(.025),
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
      .sound("timpaniRoll")
      .gain(.185)
      .velocity("<.5 .5 .5 .65 .5 .75 .89 .5>")
      .attack(.07)
      .gate(.96)
      .release(.09)
  ).pan(.5),
  .32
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
      .sound("cymbalSwell")
      .gain(.155)
      .velocity("<.45 .56 .5 .67 .5 .83 .94 .5>")
      .gate(.97)
      .release(.17)
      .pan(.65),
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
      .sound("crash")
      .gain(.135)
      .velocity("<.5 .5 .65 .5 .71 .5 .88 1>")
      .release(.38)
      .pan(.44)
  ),
  .36
);

export default song(
  {
    title: "破晓之誓 · Finale in D",
    bpm: 120,
    bars: 8,
    seed: 718,
    loop: false,
    tail: 0,
    polyphony: 128,
    master: {
      gain: .94,
      ceiling: -1.2,
      compressor: {
        threshold: -15,
        ratio: 2.1,
        attack: .025,
        release: .19
      }
    }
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
    cymbals
  }
);
