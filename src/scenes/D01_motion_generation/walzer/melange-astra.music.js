import { note, rand, song, sound, stack } from 'walzerjs';

const feel = (p, t, v, o) => p.nudge(rand.seed(o).range(0, t)).accent(rand.seed(o + 0.37).range(1 - v, 1));
const hall = (p) => p.bus(2).roomsize(1.7).roomlp(5900).roompredelay(0.018);
const compressor = { threshold: -14, ratio: 2, attack: 0.018, release: 0.13 };
const master = { gain: 0.82, ceiling: -1.1, compressor };

const kick = stack(
  sound('kick!4').gain(0.36).shape(0.12).transient(0.17),
  sound('bd:1 bd:1 <bd:2 bd:1> bd:1').hpf(100).lpf(2900).gain(0.11),
)
  .velocity('1 .93 .98 .93')
  .mask('<1!7 [1 1 1 0]>');
const clap = feel(
  stack(
    sound('~ cp ~ <cp:1 cp>').hpf(290).gain(0.35),
    sound('~ snareSoft ~ <snareSoft [snareSoft ~ ~ snap?0.35]>').late(0.003).hpf(190).gain(0.17),
  ),
  0.003,
  0.09,
  0.43,
).room(0.13);
const hats = feel(
  sound('[~ oh:2] [hh:3 hh:1] [~ <oh:1 oh:2>] [hh:2 [hh hh:4?]]')
    .cut(1)
    .velocity('[.46 1 .5 .72]*2')
    .hpf(1900)
    .gain(0.95),
  0.005,
  0.17,
  0.71,
)
  .pan(0.59)
  .swing(0.09, 8);
const shaker = feel(sound('shaker(<5 7>,16,2)').velocity('.8 .43 1 .57').gain(0.38), 0.007, 0.2, 0.91)
  .hpf(2800)
  .pan(0.32);

const bass = note(`<[~ d2 ~ [d2 a2] ~ d2 ~ [a1 d2]]
  [~ c#2 ~ c#2 ~ [c#2 e2] ~ b1] [~ f#1 ~ [f#1 c#2] ~ f#2 ~ f#1]
  [~ e2 ~ [b1 e2] ~ b1 ~ [e2 c#2]]>`)
  .sound('sawtooth')
  .ftype('ladder')
  .hpf(32)
  .lpf(510)
  .lpenv(1.8)
  .lpdecay(0.1)
  .adsr(0.004, 0.12, 0.53, 0.04)
  .gate(0.87)
  .drive(0.7)
  .gain(1.1)
  .duck(0.5, 0.15);
const chords = hall(
  note(`<[f#3,a3,d4,e4] [e3,a3,c#4,e4]
  [f#3,a3,c#4,e4] [g#3,b3,e4,f#4]>`)
    .struct('<[x@3 x@3 x@2] [x@3 x@2 ~ x@2]>')
    .sound('supersaw')
    .unison(5)
    .spread(0.88)
    .detune(0.17)
    .adsr(0.012, 0.16, 0.57, 0.13)
    .gate(0.78)
    .hpf(195)
    .lpf('<2100!4 2600!3 1500 3600!8>')
    .gain(0.62)
    .duck(0.62, 0.2),
).room(0.16);

const tune = note(`<[a4 [d5 e5] f#5@2 e5 d5 a4@2]
  [e5@3 c#5 b4 [c#5 b4] a4@2] [a4 [c#5 e5] f#5@2 a5 e5 c#5@2]
  [b4@3 ~ b4 c#5 [e5 f#5] e5] [a4 [d5 e5] f#5@2 e5 d5 a4@2]
  [e5@3 c#5 e5 f#5 a5@2] [a5@2 f#5 e5 c#5@2 [b4 c#5] a4]
  [b4@3 g#4 a4 b4 e5@2]>`);
const piano = hall(
  feel(
    tune.sound('grand').velocity('1 .84 .94 .88').hpf(220).lpf(8400).release(0.13).gain(0.96),
    0.003,
    0.07,
    1.13,
  ),
)
  .room(0.18)
  .delay(0.15)
  .delaysync(3 / 16)
  .delayfeedback(0.24);
const whistle = hall(
  note(`<[~@4 a5@3 f#5] [~@4 g#5@2 e5@2]
  [~@4 c#6@2 a5@2] [g#5@3 f#5 e5@2 ~@2]>`)
    .sound('pulse')
    .pw(0.28)
    .adsr(0.035, 0.18, 0.58, 0.15)
    .lpf(3400)
    .vib(5, 0.09)
    .pan(0.58)
    .gain(0.59)
    .duck(0.24, 0.12),
)
  .room(0.24)
  .during('8-16');

const lift = stack(
  sound('~@2 [sd:1 sd:2] [sd:1*4]')
    .during('7-8 15-16')
    .velocity('~@2 [.4 .55] [.67 .75 .88 1]')
    .hpf(340)
    .gain(0.26),
  sound('~ white').adsr(0.86, 0.01, 1, 0.08).hpf(2200).gain(0.51).during('7-8 15-16'),
  sound('crash').hpf(750).gain(0.23).during('8-9'),
).room(0.16);

export default song(
  { title: 'Melange (Astra)', bpm: 126, bars: 16, seed: 39, master },
  {
    bass,
    piano,
    0.2: { kick, clap },
    0.38: { hats, shaker, chords },
    0.55: { whistle, lift },
  },
);
