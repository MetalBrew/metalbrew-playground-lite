import { song, note, sound, stack, chord, rand, perlin, curve, sine } from 'walzerjs';

const orbit = '0-3 4-9';
const drive = '0-3 5-9';
const changes = '<F#m9 Dmaj7 E6 C#m7 Dmaj7 F#m9 E6 Dmaj7 F#m9 F#m9>';

const kick = stack(
  sound(
    '<[bd ~ ~ ~ ~ ~ bd ~ ~ ~ ~ bd ~ ~ ~ ~] [bd ~ ~ bd ~ ~ ~ ~ ~ ~ bd ~ ~ ~ bd ~] [bd ~ ~ ~ ~ bd ~ ~ ~ ~ ~ bd ~ bd ~ ~] ~ ~ [bd ~ ~ ~ ~ ~ bd ~ ~ ~ bd ~ ~ bd ~ ~] [bd ~ ~ bd ~ ~ ~ bd ~ ~ ~ bd ~ ~ bd ~] [bd ~ ~ ~ ~ bd ~ ~ ~ ~ bd ~ ~ bd ~ bd] [bd ~ ~ ~ ~ ~ bd ~ ~ ~ ~ bd ~ ~ bd ~] ~>',
  )
    .variant(1)
    .velocity(0.94)
    .accent('1 .69 .82 .72 .88 .75 .89 .72 .96 .74 .86 .78 .9 .76 .84 .72')
    .humanize(0.045)
    .gain(0.79)
    .lpf(6500),
  sound('bd ~ ~ ~ ~ ~ ~ ~').variant(1).during('4-5 9-10').velocity(0.91).gain(0.73),
  sound('bd ~ ~ ~').variant(2).during('5-6').lpf(2600).gain(0.19).velocity(0.92),
);

const snare = stack(
  sound('~ ~ sd ~')
    .variant(2)
    .during('0-3 4-9')
    .gain(0.62)
    .velocity(0.96)
    .nudge(0.006)
    .room(0.105, 3.2)
    .hpf(145),
  sound('~ ~ cp ~')
    .during('1-3 5-9')
    .gain(0.21)
    .velocity(0.86)
    .nudge(0.013)
    .hpf(920)
    .pan(0.55)
    .room(0.19, 3.2),
  sound(
    '<[~ ~ ~ sd ~ ~ ~ sd ~ ~ ~ ~ ~ ~ sd ~] [~ ~ ~ ~ ~ sd ~ ~ ~ ~ ~ sd ~ sd ~ ~] [~ ~ sd ~ ~ ~ ~ sd ~ ~ ~ ~ ~ ~ sd sd] [~ ~ ~ ~ ~ ~ ~ ~ sd ~ ~ ~ ~ ~ sd ~] [~ ~ ~ ~ ~ ~ ~ sd ~ ~ ~ ~ sd ~ sd sd] [~ ~ ~ sd ~ ~ ~ sd ~ ~ ~ ~ ~ sd ~ ~] [~ ~ ~ ~ ~ sd ~ ~ ~ ~ ~ sd ~ ~ sd ~] [~ ~ sd ~ ~ ~ ~ sd ~ ~ ~ ~ sd ~ sd sd] [~ ~ ~ sd ~ ~ ~ sd ~ ~ ~ ~ ~ ~ sd ~] ~>',
  )
    .variant(1)
    .velocity('.41 .53 .48 .62')
    .humanize(0.19)
    .swing(0.075, 8)
    .nudge(0.004)
    .hpf(370)
    .lpf(6900)
    .gain(0.32)
    .pan(rand.range(0.43, 0.58)),
);

const breaks = stack(
  sound(
    '<[~ ~ rim ~ ~ rim ~ ~ ~ ~ rim ~ ~ ~ ~ rim] [~ rim ~ ~ ~ ~ rim ~ ~ ~ ~ ~ rim ~ ~ rim] [~ ~ rim ~ ~ ~ ~ rim ~ ~ rim ~ ~ rim ~ ~] [~ ~ ~ ~ rim ~ ~ ~ ~ ~ ~ rim ~ ~ ~ ~]>',
  )
    .during('0-4 5-9')
    .velocity('.73 .49 .65 .51')
    .gain(0.23)
    .humanize(0.14)
    .swing(0.105, 8)
    .nudge(0.009)
    .pan('<.31 .67 .38 .63>')
    .hpf(620)
    .room(0.12, 3.2),
  sound('~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ mt ~ [lt mt] [ht sd]')
    .during('2-3 7-8')
    .velocity('.58 .65 .78 .94')
    .gain(0.26)
    .hpf(165)
    .pan('.38 .45 .53 .66')
    .nudge(0.003),
  sound('~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ [sd sd] [sd sd] [sd sd sd sd]')
    .during('4-5')
    .variant(2)
    .velocity('.38 .48 .65 .85')
    .gain(0.27)
    .hpf(480)
    .lpf(sine.fast(1).range(2600, 8100))
    .pan(0.53)
    .room(0.12, 3.2),
);

const hats = stack(
  sound(
    '<[hh ~ hh hh ~ hh hh ~ hh ~ hh hh ~ hh hh ~] [hh hh ~ hh hh ~ hh ~ hh hh ~ hh ~ hh hh hh] [hh ~ hh hh ~ hh ~ hh hh ~ hh hh ~ hh ~ hh] [~ hh ~ ~ ~ hh ~ hh ~ ~ ~ hh ~ hh ~ ~]>',
  )
    .during('0-9')
    .variant(1)
    .gain(0.22)
    .velocity('.83 .42 .63 .37 .72 .45 .67 .39')
    .humanize(0.17)
    .swing(0.105, 8)
    .nudge(0.003)
    .hpf(4900)
    .lpf(perlin.slow(2).range(8900, 14600))
    .pan(rand.range(0.39, 0.61)),
  sound('~ ~ oh ~ ~ ~ ~ oh')
    .during('1-3 5-9')
    .gain(0.17)
    .velocity('.73 .54 .81 .63')
    .gate(0.43)
    .release(0.055)
    .nudge(0.008)
    .pan(0.68)
    .hpf(5200)
    .room(0.11, 3.2),
  sound('~ sh ~ sh ~ sh ~ sh')
    .during('2-3 5-8')
    .gain(0.105)
    .velocity('.71 .48 .68 .52')
    .swing(0.13, 4)
    .humanize(0.16)
    .pan(0.27)
    .hpf(6500),
);

const lowLine = note(
  '<[f#1@3 ~ ~ c#2 f#1@2 ~ ~ e2 ~ c#2@2 ~ e1] [d1@3 ~ a1 ~ ~ c#2 d2@2 ~ a1 ~ ~ c#2 ~] [e1@3 ~ ~ b1 e2 ~ ~ ~ g#1@2 ~ b1 ~ e2] ~ [d1@4 ~ ~ ~ ~ a1@2 ~ ~ ~ ~ ~ ~] [f#1@3 ~ ~ c#2 f#1@2 ~ ~ e2 c#2 ~ f#1@2 ~] [e1@2 ~ b1 ~ ~ e2 ~ ~ g#1@2 ~ b1 ~ d2 ~] [d1@3 ~ ~ a1 ~ c#2 d2@2 ~ ~ a1 ~ e1 ~] [f#1@3 ~ ~ c#2 f#1@2 ~ ~ e2 ~ c#2 ~ f#1 ~] ~>',
);

const sub = stack(
  lowLine
    .sound('sine')
    .adsr(0.009, 0.115, 0.84, 0.073)
    .gate(0.91)
    .velocity('.96 .78 .91 .84')
    .humanize(0.035)
    .gain(0.44)
    .duck(0.36, 0.135)
    .pan(0.5),
  note('f#1@3 ~ ~ ~ ~ ~')
    .during('9-10')
    .sound('sine')
    .adsr(0.008, 0.24, 0.54, 0.17)
    .gate(0.72)
    .penv(-5)
    .pattack(0.28)
    .pdecay(0.24)
    .gain(0.36),
);

const elastic = lowLine
  .sound('sawtooth')
  .transpose(12)
  .detune(-0.055)
  .adsr(0.005, 0.14, 0.27, 0.052)
  .gate(0.75)
  .lpf(curve([690, 870, 1120, 420, 580, 1760, 1280, 1540, 960, 360]), 2.1, 1.45)
  .lpattack(0.006)
  .lpdecay(0.116)
  .lpsustain(0.12)
  .hpf(78)
  .penv(2.5)
  .pdecay(0.052)
  .velocity('.93 .71 .86 .78')
  .humanize(0.07)
  .nudge(0.004)
  .gain(0.145)
  .duck(0.39, 0.15)
  .pan(0.5);

const hookNotes = note(
  '<[c#5@2 ~ a4 [f#4 a4] ~ e5@2 c#5@2 ~ b4 a4@2 ~ ~] [f#4@2 a4 ~ c#5@3 ~ e5 ~ d5 c#5 a4@2 ~ ~] [b4@2 ~ g#4 [e4 g#4] ~ c#5@2 b4@2 ~ a4 g#4 ~ e4 ~] ~ ~ ~ ~ ~ [c#5@2 ~ a4 [f#4 a4] ~ e5@2 c#5@2 ~ b4 [a4 b4] a4 ~ f#4] ~>',
);

const hook = stack(
  hookNotes
    .sound('pulse')
    .pw(0.37, 0.72, 0.12)
    .unison(3)
    .detune(0.105)
    .spread(0.48)
    .adsr(0.008, 0.155, 0.42, 0.105)
    .gate(0.84)
    .lpf(3350, 1.7, 1.12)
    .lpattack(0.012)
    .lpdecay(0.17)
    .lpsustain(0.19)
    .hpf(285)
    .velocity('.96 .73 .91 .79 .88 .72 .84 .69')
    .humanize(0.065)
    .swing(0.045, 8)
    .gain(0.16)
    .pan(0.49)
    .room(0.19, 3.2)
    .delay(0.225, 0.3, 0.37),
  hookNotes
    .sound('triangle')
    .transpose(12)
    .adsr(0.004, 0.084, 0.08, 0.065)
    .gate(0.57)
    .lpf(6300)
    .hpf(750)
    .velocity('.83 .61 .71 .56')
    .gain(0.052)
    .nudge(0.007)
    .pan(0.59)
    .room(0.24, 3.2)
    .delay(0.14, 0.3, 0.37),
);

const answer = stack(
  note(
    '<~ ~ ~ [~ ~ ~ ~ g#5@2 ~ e5 ~ ~ c#5@3 ~ ~ ~] [~ ~ a4 ~ c#5@2 ~ e5 f#5@2 ~ ~ ~ ~ ~ ~] [~ ~ ~ ~ ~ a4 ~ c#5 ~ ~ ~ ~ e5 ~ c#5 ~] [~ ~ ~ ~ g#4 ~ b4 ~ ~ ~ e5@2 ~ ~ b4 ~] [~ ~ ~ a4 ~ ~ c#5 ~ e5@2 ~ d5 c#5 ~ a4 ~] ~ ~>',
  )
    .sound('glass')
    .adsr(0.008, 0.21, 0.13, 0.19)
    .gate(0.76)
    .velocity('.82 .62 .9 .68')
    .humanize(0.085)
    .gain(0.135)
    .pan(0.69)
    .nudge(0.011)
    .hpf(530)
    .lpf(7600)
    .room(0.34, 3.2)
    .delay(0.27, 0.3, 0.37),
  note('~ ~ ~ ~ ~ ~ ~ [c#6 a5]')
    .during('3-4 6-7')
    .sound('bell')
    .adsr(0.003, 0.115, 0.04, 0.17)
    .gain(0.066)
    .pan(0.29)
    .hpf(1500)
    .room(0.35, 3.2)
    .delay(0.3, 0.3, 0.37),
);

const arp = stack(
  chord(changes)
    .voicing('close')
    .anchor('a5')
    .arp('<[0 2 1 3 2 4 1 3] [0 2 3 1 4 2 3 1] [0 3 1 2 4 3 2 1] [0 1 3 2 4 2 1 3]>')
    .sound('pluck')
    .during('0-9')
    .gate(0.56)
    .adsr(0.004, 0.119, 0.12, 0.093)
    .velocity('.87 .48 .65 .54 .78 .46 .72 .5')
    .humanize(0.11)
    .swing(0.075, 4)
    .nudge(0.006)
    .lpf(curve([2450, 3200, 4500, 7300, 3800, 5400, 4100, 6250, 3400, 1200]), 1.35)
    .hpf(460)
    .gain('<.073 .084 .091 .118 .098 .1 .105 .108 .075 .04>')
    .pan('.28 .68 .34 .73 .31 .64 .41 .71')
    .room(0.23, 3.2)
    .delay(0.17, 0.3, 0.37),
  note(
    '<~ ~ [~ ~ ~ ~ ~ ~ ~ [b5 g#5]] [~ ~ [e5 g#5] ~ ~ [c#6 g#5] ~ ~] [~ [f#5 a5] ~ ~ ~ ~ ~ ~] [~ ~ ~ [a5 c#6] ~ ~ ~ [e6 c#6]] [~ ~ ~ ~ ~ [g#5 b5] ~ ~] [~ ~ ~ [a5 f#5] ~ ~ [e5 c#5] ~] ~ ~>',
  )
    .sound('triangle')
    .adsr(0.002, 0.069, 0.04, 0.065)
    .gate(0.55)
    .velocity('.83 .56 .74 .49')
    .gain(0.067)
    .hpf(1200)
    .pan(0.76)
    .room(0.25, 3.2)
    .delay(0.22, 0.3, 0.37),
);

const horizon = stack(
  chord(changes)
    .voicing('close')
    .anchor('e5')
    .sound('warmPad')
    .during('0-9')
    .adsr(0.18, 0.36, 0.61, 0.42)
    .gate(0.87)
    .gain('<.041 .045 .052 .069 .058 .04 .045 .051 .043 .025>')
    .velocity(0.79)
    .hpf(285)
    .lpf(curve([1600, 1900, 2500, 4600, 3200, 1850, 2250, 2900, 2100, 900]))
    .pan(0.37)
    .chorus(0.28)
    .room(0.33, 3.2)
    .duck(0.17, 0.22),
  note('<[a4,c#5] [a4,e5] [g#4,c#5] [g#4,b4] [a4,c#5] [a4,c#5] [g#4,b4] [a4,e5] [a4,c#5] ~>')
    .sound('triangle')
    .adsr(0.24, 0.32, 0.55, 0.39)
    .gate(0.77)
    .detune(0.075)
    .gain(0.033)
    .hpf(410)
    .pan(0.75)
    .room(0.4, 3.2)
    .delay(0.13, 0.3, 0.37),
);

const scratch = stack(
  sound(
    '<[~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ white ~] [~ ~ ~ ~ ~ ~ ~ white ~ ~ ~ ~ ~ ~ ~ ~] [~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ white ~ [white white] ~] [white ~ ~ ~ ~ ~ [white white] ~ ~ ~ ~ white ~ ~ ~ ~] [~ ~ ~ ~ ~ ~ ~ ~ ~ ~ white ~ ~ ~ white ~] [~ ~ ~ ~ ~ ~ ~ white ~ ~ ~ ~ ~ ~ white ~] [~ ~ ~ ~ ~ ~ [white white] ~ ~ ~ ~ ~ ~ white ~ ~] [~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ white ~ [white white] white] [~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ white ~] ~>',
  )
    .adsr(0.002, 0.048, 0.035, 0.019)
    .gate(0.58)
    .bpf('<2200 3100 1800 3900 2700 2100 3450 1650 2800 1900>', 5.4)
    .hpf(850)
    .velocity('.72 .45 .83 .58')
    .humanize(0.13)
    .gain(0.123)
    .pan(rand.range(0.28, 0.72))
    .room(0.09, 3.2),
  note(
    '<[~ ~ ~ ~ ~ ~ ~ [c#5 f#4]] ~ [~ ~ ~ ~ ~ ~ [e5 b4] ~] [[g#5 c#5] ~ ~ ~ ~ [e5 g#4] ~ ~] [~ ~ ~ ~ ~ ~ ~ [a5 e5]] [~ ~ ~ [c#5 f#4] ~ ~ ~ ~] [~ ~ ~ ~ ~ ~ [b4 e5] ~] [~ ~ ~ ~ ~ ~ [a5 e5] [c#5 a4]] ~ ~>',
  )
    .sound('sawtooth')
    .adsr(0.002, 0.047, 0.11, 0.022)
    .gate(0.72)
    .penv(11)
    .pattack(0.002)
    .pdecay(0.058)
    .lpf(3900, 3.4, 1.3)
    .lpdecay(0.041)
    .hpf(600)
    .crush(8)
    .velocity('.76 .51 .8 .62')
    .gain(0.085)
    .pan('<.29 .65 .33 .72 .41 .61 .27 .68 .4 .5>')
    .room(0.12, 3.2),
  note('~ ~ ~ ~ ~ ~ ~ [f#4 c#5]')
    .during('4-5 7-8')
    .sound('pulse')
    .pw(0.22)
    .adsr(0.002, 0.061, 0.1, 0.021)
    .penv(-9)
    .pdecay(0.075)
    .bpf(1850, 3.7)
    .gain(0.083)
    .pan(0.39)
    .nudge(0.008),
);

const grains = stack(
  note(
    '<[~ ~ ~ ~ ~ ~ ~ ~ ~ ~ [c#5 c#5] ~ ~ ~ ~ ~] [~ ~ ~ ~ ~ ~ [a4 a4 a4] ~ ~ ~ ~ ~ ~ ~ ~ ~] [~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ [b4 b4] ~ ~] [~ ~ [c#5 c#5] ~ ~ ~ ~ ~ ~ ~ [g#5 g#5 g#5] ~ ~ ~ ~ ~] [~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ [a4 a4] ~ [c#5 c#5] ~] [~ ~ ~ ~ [f#4 f#4] ~ ~ ~ ~ ~ ~ ~ ~ ~ [c#5 c#5] ~] [~ ~ ~ ~ ~ ~ ~ ~ ~ ~ [b4 b4 b4] ~ ~ ~ ~ ~] [~ ~ ~ ~ ~ ~ [a4 a4] ~ ~ ~ ~ ~ ~ ~ [e5 e5] ~] [~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ [c#5 c#5] ~] ~>',
  )
    .sound('square')
    .adsr(0.001, 0.029, 0.035, 0.012)
    .gate(0.61)
    .velocity('.74 .53 .61 .39')
    .humanize(0.16)
    .crush(7)
    .hpf(760)
    .lpf(4200)
    .gain(0.056)
    .pan(rand.range(0.21, 0.79))
    .delay(0.18, 0.3, 0.37)
    .room(0.13, 3.2),
  sound('~ ~ ~ ~ ~ ~ ~ [hh hh hh hh]')
    .during('2-3 4-5 7-8')
    .variant(2)
    .speed('1.1 1.25 .83 .72')
    .gate(0.42)
    .gain(0.105)
    .velocity('.82 .51 .67 .42')
    .hpf(3600)
    .pan(0.71),
);

const vacuum = stack(
  sound('white')
    .during('3-4')
    .adsr(0.035, 0.36, 0.08, 0.23)
    .hpf(2000)
    .lpf(6500)
    .gain(0.048)
    .pan(0.44)
    .room(0.48, 3.2),
  sound('white')
    .during('4-5')
    .adsr(1.15, 0.16, 0.04, 0.085)
    .gate(0.94)
    .hpf(1800)
    .lpf(7100, 1.6)
    .gain(0.058)
    .pan(0.58)
    .room(0.17, 3.2),
  note('c#5')
    .during('4-5')
    .sound('sawtooth')
    .unison(3)
    .detune(0.14)
    .spread(0.75)
    .adsr(1.03, 0.21, 0.09, 0.065)
    .gate(0.93)
    .penv(12)
    .pattack(1.32)
    .pdecay(0.11)
    .lpf(2650, 2.2)
    .hpf(580)
    .gain(0.046)
    .pan(0.5)
    .room(0.24, 3.2),
  sound('cr ~ ~ ~')
    .during('5-6 8-9')
    .gain('<.12 .12 .12 .12 .12 .21 .12 .12 .14 .12>')
    .velocity(0.8)
    .hpf(2900)
    .lpf(10800)
    .pan(0.59)
    .room(0.28, 3.2),
);

const brake = stack(
  note('[f#4,a4,c#5,e5]@3 ~ ~ ~ ~ ~')
    .during('9-10')
    .sound('sawtooth')
    .unison(3)
    .detune(0.12)
    .spread(0.67)
    .adsr(0.006, 0.29, 0.19, 0.145)
    .gate(0.79)
    .penv(-17)
    .pattack(0.49)
    .pdecay(0.17)
    .lpf(2100, 2.3, 1.5)
    .lpattack(0.004)
    .lpdecay(0.37)
    .lpsustain(0.04)
    .hpf(270)
    .gain(0.08)
    .pan(0.49)
    .room(0.19, 3.2)
    .delay(0.28, 0.3, 0.37),
  note('c#5 [a4 f#4] ~ ~ ~ ~ ~ ~')
    .during('9-10')
    .sound('pulse')
    .pw(0.35)
    .adsr(0.003, 0.095, 0.16, 0.095)
    .gate(0.82)
    .penv(-7)
    .pattack(0.095)
    .pdecay(0.07)
    .lpf(2900, 1.8)
    .hpf(370)
    .velocity('.94 .71 .58 .43')
    .gain(0.122)
    .pan(0.43)
    .delay(0.35, 0.3, 0.37)
    .room(0.2, 3.2),
  sound('white ~ ~ ~ ~ ~ ~ ~')
    .during('9-10')
    .adsr(0.002, 0.137, 0.04, 0.058)
    .bpf(1700, 3.2)
    .gain(0.105)
    .pan(0.62)
    .room(0.15, 3.2),
  note('~ ~ f#4 ~ ~ ~ ~ ~')
    .during('9-10')
    .sound('glass')
    .adsr(0.004, 0.19, 0.045, 0.17)
    .gate(0.63)
    .gain(0.075)
    .pan(0.61)
    .hpf(480)
    .room(0.21, 3.2)
    .delay(0.19, 0.3, 0.37),
);

export default song(
  {
    title: '星际 DJ · Event Horizon Scratch',
    bpm: 150,
    bars: 10,
    seed: 899,
    loop: false,
    tail: 0,
    polyphony: 128,
    master: {
      gain: 1,
      ceiling: -1.2,
      compressor: {
        threshold: -15,
        ratio: 2.15,
        attack: 0.018,
        release: 0.14,
      },
    },
  },
  {
    kick,
    snare,
    breaks,
    hats,
    sub,
    elastic,
    hook,
    answer,
    arp,
    horizon,
    scratch,
    grains,
    vacuum,
    brake,
  },
);
