import { song, note, sound, stack } from 'walzerjs';

const kick = sound(`<
  [bd ~ ~ bd ~ ~ bd ~ ~ ~ bd ~ ~ ~ bd ~]
  [bd ~ ~ ~ ~ ~ bd ~ ~ bd ~ ~ ~ ~ bd ~]
  [bd ~ ~ ~ ~ bd ~ ~ bd ~ ~ bd ~ ~ ~ bd]
  [bd ~ ~ bd ~ ~ bd ~ ~ ~ bd ~ ~ bd ~ ~]
  [bd ~ ~ ~ ~ ~ bd ~ ~ bd ~ ~ ~ ~ bd ~]
  [bd ~ ~ ~ ~ bd ~ ~ bd ~ ~ bd ~ ~ bd ~]
  [bd ~ ~ bd ~ ~ ~ ~ ~ ~ bd ~ ~ ~ ~ ~]
>`)
  .gain(0.66)
  .velocity(0.94)
  .accent('1 .76 .83 .81 .91 .81 .9 .77 .97 .84 .88 .78 .92 .8 .89 .77')
  .humanize(0.035)
  .swing(0.075, 8)
  .lpf(8300);

const snare = sound(`<
  [~ ~ ~ ~ sd ~ ~ ~ ~ ~ ~ ~ sd ~ ~ ~]
  [~ ~ ~ ~ sd ~ ~ ~ ~ ~ ~ ~ sd ~ ~ ~]
  [~ ~ ~ ~ sd ~ ~ ~ ~ ~ ~ ~ sd ~ ~ ~]
  [~ ~ ~ ~ sd ~ ~ ~ ~ ~ ~ ~ sd ~ ~ ~]
  [~ ~ ~ ~ sd ~ ~ ~ ~ ~ ~ ~ sd ~ ~ ~]
  [~ ~ ~ ~ sd ~ ~ ~ ~ ~ ~ ~ sd ~ ~ ~]
  [~ ~ ~ ~ sd ~ ~ ~ ~ ~ sd ~ ~ ~ ~ ~]
>`)
  .gain(0.48)
  .velocity(0.94)
  .accent('1 .93 1 1 .91 1 1 1 1 1 .96 1 1 1 1 1')
  .nudge(0.012)
  .humanize(0.045)
  .room(0.105, 1.45);

const ghosts = sound(`<
  [~ ~ sd ~ ~ ~ ~ sd ~ sd ~ ~ ~ ~ ~ sd]
  [~ ~ ~ ~ ~ ~ ~ sd ~ ~ ~ sd ~ sd ~ ~]
  [~ ~ ~ ~ ~ ~ sd ~ ~ sd ~ ~ ~ ~ sd ~]
  [~ sd ~ ~ ~ ~ sd ~ ~ sd ~ sd ~ ~ sd sd]
  [~ ~ ~ ~ ~ ~ ~ sd ~ ~ sd ~ ~ sd ~ ~]
  [~ ~ ~ ~ ~ ~ sd ~ ~ sd ~ ~ ~ sd ~ sd]
  [~ ~ sd ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~]
>`)
  .gain(0.185)
  .velocity(0.63)
  .accent('.74 .6 .84 .72 .68 .8 .67 .96 .76 .66 .8 .91 .78 .65 .87 .64')
  .humanize(0.19)
  .swing(0.13, 8)
  .nudge(0.016)
  .gate(0.49)
  .hpf(195)
  .lpf(5600)
  .pan(0.535)
  .room(0.065, 1.45);

const hats = sound(`<
  [hh hh hh ~ hh hh hh hh hh ~ hh hh hh hh ~ hh]
  [hh ~ ~ ~ hh hh hh ~ hh hh hh hh hh ~ hh hh]
  [hh ~ ~ ~ hh ~ hh hh hh hh ~ hh hh hh hh ~]
  [hh hh hh hh hh ~ hh hh hh hh hh ~ hh hh hh hh]
  [hh ~ ~ ~ hh hh hh ~ hh hh hh hh hh ~ hh ~]
  [hh ~ ~ ~ hh ~ hh hh hh hh ~ hh hh hh hh hh]
  [hh ~ hh hh hh ~ ~ ~ ~ ~ hh ~ ~ ~ ~ ~]
>`)
  .gain(0.235)
  .velocity(0.79)
  .accent('1 .42 .74 .47 .88 .39 .81 .52 .96 .44 .72 .46 .9 .43 .79 .48')
  .humanize(0.115)
  .swing(0.115, 8)
  .nudge(0.004)
  .gate(0.59)
  .cut(1)
  .hpf(2700)
  .pan(0.615);

const openHat = sound(`<
  [~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ oh ~]
  [~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~]
  [~ ~ ~ ~ ~ ~ ~ ~ ~ ~ oh ~ ~ ~ ~ ~]
  [~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ oh ~ ~ ~ ~]
  [~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ oh ~]
  [~ ~ ~ ~ ~ ~ ~ ~ ~ ~ oh ~ ~ ~ ~ ~]
  [~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~]
>`)
  .gain(0.17)
  .velocity(0.78)
  .gate(0.87)
  .adsr(0.001, 0.095, 0.18, 0.053)
  .cut(1)
  .hpf(2500)
  .swing(0.1, 8)
  .nudge(0.006)
  .pan(0.63)
  .room(0.045, 1.45);

const bassLine = `<
  [e2 _ ~ e2 ~ g2 a2 ~ b1 ~ d2 e2 ~ ~ b1 d2]
  [e2 ~ ~ ~ ~ b1 d2 ~ e2 g2 ~ f#2 ~ ~ d2 b1]
  [e2 ~ ~ ~ ~ e2 g2 ~ a2 ~ c#3 b2 ~ g2 ~ d2]
  [e2 _ ~ b1 ~ d2 e2 ~ g2 ~ a2 b2 ~ c#3 b2 g2]
  [e2 ~ ~ ~ ~ b1 d2 ~ e2 g2 ~ b2 ~ ~ a2 g2]
  [e2 ~ ~ ~ ~ e2 g2 ~ a2 ~ c#3 b2 ~ d3 b2 d2]
  [e2 ~ ~ g2 a2 ~ ~ ~ ~ ~ e2 _ ~ ~ ~ ~]
>`;

const bass = note(bassLine)
  .sound('bass')
  .gain(0.345)
  .velocity(0.94)
  .accent('1 .66 .72 .84 .91 .72 .88 .64 .96 .79 .96 .78 .92 .72 .87 .73')
  .humanize(0.052)
  .swing(0.086, 8)
  .nudge(0.003)
  .gate(0.83)
  .adsr(0.004, 0.106, 0.62, 0.045)
  .lpf(1850)
  .hpf(38)
  .duck(0.14, 0.085);

const bassEdge = note(bassLine)
  .sound('gm_electric_guitar_clean')
  .gain(0.091)
  .velocity(0.86)
  .accent('1 .62 .68 .79 .88 .7 .92 .64 .95 .76 .9 .74 .88 .7 .86 .69')
  .humanize(0.065)
  .swing(0.086, 8)
  .nudge(0.005)
  .gate(0.58)
  .adsr(0.002, 0.068, 0.21, 0.025)
  .hpf(145)
  .lpf(2450);

const guitar = note(`<
  [~ [g3,d4,f#4] ~ [g3,d4,f#4] ~ ~ [a3,d4,g4] ~ ~ [g3,d4,f#4] ~ [g3,d4,f#4] ~ [a3,c#4,g4] ~ ~]
  [[g3,d4,f#4] ~ ~ ~ ~ [g3,d4,f#4] ~ [g3,d4,f#4] ~ ~ [a3,c#4,g4] ~ ~ [g3,d4,f#4] ~ [g3,d4,f#4]]
  [[a3,c#4,g4] ~ ~ ~ ~ ~ [a3,c#4,g4] ~ ~ [a3,c#4,g4] ~ [g3,b3,e4] ~ ~ [g3,d4,f#4] ~]
  [~ [g3,d4,f#4] ~ ~ ~ [g3,d4,f#4] ~ [a3,d4,g4] ~ ~ [a3,c#4,g4] ~ ~ [a3,c#4,g4] ~ [a3,c#4,g4]]
  [[g3,d4,f#4] ~ ~ ~ ~ [g3,d4,f#4] ~ [g3,d4,f#4] ~ ~ [a3,c#4,g4] ~ ~ [b3,d4,g4] ~ ~]
  [[a3,c#4,g4] ~ ~ ~ ~ ~ [a3,c#4,g4] ~ ~ [a3,c#4,g4] ~ [g3,b3,e4] ~ [a3,c#4,g4] ~ [b3,d4,f#4]]
  [[g3,d4,f#4] ~ ~ [b3,d4,g4] [a3,c#4,g4] ~ ~ ~ ~ ~ [g3,b3,d4,f#4] ~ ~ ~ ~ ~]
>`)
  .sound('gm_electric_guitar_clean')
  .gain(0.185)
  .velocity(0.88)
  .accent('1 .81 .73 .95 .87 .76 .98 .72 .9 .79 .97 .76 .9 .83 .88 .68')
  .humanize(0.075)
  .swing(0.094, 8)
  .nudge(0.008)
  .gate(0.38)
  .adsr(0.001, 0.069, 0.21, 0.039)
  .hpf(245)
  .lpf(5300)
  .pan(0.27)
  .room(0.075, 1.45);

const scratches = note(`<
  [~ ~ b3 ~ e4 b3 ~ b3 e4 ~ b3 ~ e4 ~ b3 b3]
  [~ ~ ~ ~ e4 ~ b3 ~ e4 b3 ~ b3 e4 ~ b3 ~]
  [~ ~ ~ ~ e4 b3 ~ b3 e4 ~ b3 ~ e4 b3 ~ b3]
  [e4 ~ b3 b3 e4 ~ b3 ~ e4 b3 ~ b3 e4 ~ b3 ~]
  [~ ~ ~ ~ e4 ~ b3 ~ e4 b3 ~ b3 e4 ~ b3 b3]
  [~ ~ ~ ~ e4 b3 ~ b3 e4 ~ b3 ~ e4 ~ b3 ~]
  [~ b3 e4 ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~]
>`)
  .sound('gm_electric_guitar_clean')
  .gain(0.102)
  .velocity(0.69)
  .accent('.93 .49 .8 .54 .89 .51 .72 .58 .94 .52 .78 .56 .91 .48 .76 .55')
  .humanize(0.155)
  .swing(0.108, 8)
  .nudge(0.007)
  .gate(0.19)
  .adsr(0.001, 0.018, 0.02, 0.009)
  .hpf(570)
  .lpf(4100)
  .pan(0.31)
  .room(0.035, 1.45);

const hornTop = `<
  [~ ~ ~ ~ ~ ~ ~ ~ ~ ~ b4 ~ ~ d5 ~ f#5]
  [e5 ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ b4 d5]
  [c#5 ~ ~ ~ ~ ~ ~ ~ ~ ~ e5 d5 ~ ~ ~ ~]
  [~ ~ ~ ~ ~ ~ b4 ~ ~ d5 ~ ~ ~ e5 ~ f#5]
  [e5 ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ g5 f#5]
  [c#5 ~ ~ ~ ~ ~ ~ ~ ~ ~ e5 d5 ~ ~ b4 d5]
  [e5 ~ ~ g5 a5 ~ ~ ~ ~ ~ e5 _ ~ ~ ~ ~]
>`;

const hornMid = `<
  [~ ~ ~ ~ ~ ~ ~ ~ ~ ~ g4 ~ ~ b4 ~ d5]
  [b4 ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ g4 b4]
  [a4 ~ ~ ~ ~ ~ ~ ~ ~ ~ c#5 b4 ~ ~ ~ ~]
  [~ ~ ~ ~ ~ ~ g4 ~ ~ b4 ~ ~ ~ c#5 ~ d5]
  [b4 ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ e5 d5]
  [a4 ~ ~ ~ ~ ~ ~ ~ ~ ~ c#5 b4 ~ ~ g4 b4]
  [b4 ~ ~ d5 e5 ~ ~ ~ ~ ~ b4 _ ~ ~ ~ ~]
>`;

const hornLow = `<
  [~ ~ ~ ~ ~ ~ ~ ~ ~ ~ d4 ~ ~ g4 ~ a4]
  [g4 ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ d4 g4]
  [e4 ~ ~ ~ ~ ~ ~ ~ ~ ~ g4 f#4 ~ ~ ~ ~]
  [~ ~ ~ ~ ~ ~ d4 ~ ~ g4 ~ ~ ~ g4 ~ a4]
  [g4 ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ b4 a4]
  [e4 ~ ~ ~ ~ ~ ~ ~ ~ ~ g4 f#4 ~ ~ d4 g4]
  [g4 ~ ~ b4 c#5 ~ ~ ~ ~ ~ g4 _ ~ ~ ~ ~]
>`;

const hornPhrasing = (part) =>
  part
    .velocity(0.94)
    .accent('1 .65 .74 .83 .96 .79 .87 .75 .91 .81 .98 .73 .92 .82 .91 .77')
    .humanize(0.038)
    .swing(0.065, 8)
    .gate('<.6 .56 .57 .63 .56 .57 .69>')
    .adsr(0.009, 0.09, 0.78, 0.071)
    .room(0.12, 1.45);

const trumpet = hornPhrasing(note(hornTop).sound('gm_trumpet'))
  .gain(0.195)
  .nudge(0.002)
  .pan(0.57)
  .hpf(260)
  .lpf(8300);

const sax = hornPhrasing(note(hornMid).sound('gm_alto_sax'))
  .gain(0.163)
  .nudge(0.009)
  .pan(0.39)
  .hpf(205)
  .lpf(6600);

const brass = hornPhrasing(note(hornLow).sound('brassLead'))
  .gain(0.108)
  .nudge(0.005)
  .pan(0.67)
  .hpf(175)
  .lpf(3900);

const keys = note(`<
  [~ ~ ~ ~ ~ ~ ~ [g3,b3,d4,f#4] ~ ~ ~ ~ [g3,b3,d4,f#4] ~ ~ ~]
  [~ ~ ~ ~ ~ ~ [g3,b3,d4,f#4] ~ ~ ~ ~ [g3,b3,d4,f#4] ~ ~ ~ ~]
  [~ ~ ~ ~ ~ [g3,a3,c#4,e4] ~ ~ ~ ~ ~ ~ ~ [g3,a3,c#4,e4] ~ ~]
  [~ ~ ~ [g3,b3,d4,f#4] ~ ~ ~ ~ ~ [g3,a3,c#4,e4] ~ ~ [g3,a3,c#4,e4] ~ ~ ~]
  [~ ~ ~ ~ ~ ~ [g3,b3,d4,f#4] ~ ~ ~ ~ [g3,b3,d4,f#4] ~ ~ ~ ~]
  [~ ~ ~ ~ ~ [g3,a3,c#4,e4] ~ ~ [g3,a3,c#4,e4] ~ ~ ~ ~ ~ ~ ~]
  [~ ~ ~ ~ [g3,a3,c#4,e4] ~ ~ ~ ~ ~ [g3,b3,d4,f#4] _ ~ ~ ~ ~]
>`)
  .sound('gm_epiano1')
  .gain(0.092)
  .velocity(0.79)
  .accent('1 .72 .85 .78 .93 .76 .94 .77 .86 .74 .97 .72 .85 .78 .9 .71')
  .humanize(0.085)
  .swing(0.092, 8)
  .nudge(0.014)
  .gate(0.68)
  .adsr(0.005, 0.125, 0.33, 0.09)
  .hpf(235)
  .lpf(5200)
  .pan(0.67)
  .room(0.1, 1.45);

const pocket = stack(
  sound(`<
    [~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~]
    [~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ rim ~ ~ ~ ~]
    [~ ~ ~ ~ ~ ~ ~ rim ~ ~ ~ ~ ~ ~ ~ ~]
    [~ ~ ~ rim ~ ~ ~ ~ ~ ~ ~ ~ ~ rim ~ ~]
    [~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ rim ~ ~ ~ ~]
    [~ ~ ~ ~ ~ ~ ~ rim ~ ~ ~ ~ ~ ~ ~ ~]
    [~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~]
  >`)
    .gain(0.128)
    .velocity(0.74)
    .pan(0.355)
    .hpf(540),
  sound(`<
    [~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~]
    [~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~]
    [~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~]
    [~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ mt lt]
    [~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~]
    [~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~]
    [~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~]
  >`)
    .gain(0.245)
    .velocity(0.79)
    .accent('.91 1')
    .pan(0.54),
)
  .swing(0.105, 8)
  .nudge(0.011)
  .humanize(0.08)
  .room(0.085, 1.45);

export default song(
  {
    title: 'Catch the Brake',
    bpm: 105,
    bars: 7,
    seed: 463,
    loop: false,
    tail: 0,
    polyphony: 64,
    master: {
      gain: 1,
      ceiling: -1.2,
      compressor: {
        threshold: -15,
        ratio: 1.8,
        knee: 5,
        attack: 0.019,
        release: 0.135,
      },
    },
  },
  {
    kick,
    snare,
    ghosts,
    hats,
    openHat,
    pocket,
    bass: stack(bass, bassEdge),
    guitar: stack(guitar, scratches),
    keys,
    trumpet,
    sax,
    brass,
  },
);
