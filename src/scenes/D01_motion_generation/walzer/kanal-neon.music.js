import { note, rand, saw, song, sound, stack } from 'walzerjs';

const feel = (p, t, v, o, d) =>
  (d ? p.speed(rand.seed(o + 1).range(1 - d, 1 + d)) : p)
    .nudge(rand.seed(o).range(0, t))
    .accent(rand.seed(o + 0.53).range(1 - v, 1));
const hall = (p) => p.roomsize(3.2).roomlp(4400).roomdim(950).roompredelay(0.026);
const dub = (p, d, f, r) =>
  hall(p)
    .delay(d)
    .delaysync(3 / 16)
    .delayfeedback(f)
    .room(r);
const sweep = saw.slow(16).map((x) => Math.min(x / 0.85, (1 - x) / 0.15));
const comp = { threshold: -12.5, ratio: 2.2, attack: 0.015, release: 0.13 };
const master = { gain: 1.15, ceiling: -1, compressor: comp };
const ch = note(`<[c3,eb3,g3,d4] [d3,g3,bb3,f4] [c3,eb3,g3,bb3] [d3,f3,g3,b3]
  [c3,eb3,g3,d4] [c3,eb3,ab3,g4] [f3,ab3,c4,eb4] [d3,f3,ab3,b3]>`);
const k = (x) =>
  stack(
    sound(x).struct('x ~ x ~').during('4-8'),
    sound(x).struct('<[x ~ ~ x x ~ ~ ~] [x ~ ~ x x ~ ~ x]>').during('8-15.5'),
  );

const kick = feel(
  stack(
    k('kick').lpf(3600).shape(0.18).transient(0.2).gain(0.28),
    k('kick808').lpf(120).gain(0.19),
    sound('bd:1 ~ bd:1 ~').hpf(70).lpf(2600).gain(0.1).during('8-15.5'),
  ).velocity('1 .8 .94 .86'),
  0.004,
  0.06,
  0.13,
);
const snare = feel(
  stack(
    sound('[~ snareElectronic]*2').velocity('~ 1 ~ .94').gain(0.3),
    sound('~ cp ~ cp:1').late(0.003).velocity('~ .9 ~ .84').hpf(320).gain(0.22),
    sound('~ sd:4 ~ <sd:4 [sd:2?0.5 sd:4]>').hpf(160).lpf(3400).velocity('~ .84 ~ <.84 [.34 .8]>').gain(0.17),
  ),
  0.008,
  0.12,
  0.41,
  0.015,
)
  .shape(0.18)
  .transient(0.15)
  .bus(2)
  .room(0.7)
  .roomsize(1.3)
  .roomlp(6400)
  .roomdim(2400)
  .roompredelay(0.024)
  .during('8-15.5');
const hats = feel(
  sound('[[hh hh:3 hh:2 hh:1?0.25]!3 [hh hh:3 <oh:2 oh:1> hh:4]]')
    .cut(1)
    .velocity('[.88 .34 .66 .38]*4')
    .hpf(2400)
    .gain(1.55),
  0.01,
  0.2,
  0.73,
  0.03,
)
  .pan(rand.seed(2.3).range(0.55, 0.67))
  .bus(2)
  .room(0.16)
  .during('4-15.5');
const toms = feel(
  sound('<~!3 [~@2 [ht mt tom lt]]>')
    .hpf(65)
    .lpf(4400)
    .shape(0.18)
    .velocity('<~!3 [~@2 [.84 .92 1 .86]]>')
    .pan('<~!3 [~@2 [.3 .45 .6 .74]]>')
    .gain(0.35),
  0.009,
  0.14,
  1.07,
  0.02,
)
  .bus(2)
  .room(0.58)
  .during('7-16');

const bass = feel(
  note(`<[c2!7 [c2 g2]] [bb1!8] [ab1!7 [ab1 eb2]]
  [g1!6 [g1 b1] [d2 g1]] [c2!8] [f1!7 [f1 c2]] [db2!7 [db2 ab1]]
  [g1!6 [g1 b1] [d2 b1]]>`)
    .sound('sawtooth')
    .ftype('ladder')
    .drive(1.2)
    .hpf(34)
    .lpf(sweep.exp(320, 720))
    .lpq(2.8)
    .lpenv(1.8)
    .lpdecay(0.1)
    .gain(1.18)
    .adsr(0.004, 0.15, 0.54, 0.05)
    .velocity('1 .62 .84 .58 .92 .6 .82 .68'),
  0.004,
  0.07,
  1.37,
).duck(0.48, 0.14);
const arp = dub(
  feel(
    ch
      .arp('0 2 3 1 0 3 2 1 0 2 3 2 1 3 2 1')
      .sound('sawtooth')
      .unison(2)
      .detune(0.07)
      .spread(0.55)
      .ftype('ladder')
      .drive(1.15)
      .hpf(230)
      .lpf(sweep.exp(920, 3200))
      .lpq(3.2)
      .lpenv(1.6)
      .lpdecay(0.09)
      .chorus(0.26)
      .adsr(0.003, 0.14, 0.12, 0.08)
      .velocity('[1 .58 .86 .62 .8 .54 .84 .6]*2')
      .gain(1.38)
      .pan(0.34),
    0.004,
    0.09,
    1.63,
  ),
  0.28,
  0.38,
  0.28,
).duck(0.22, 0.11);
const arpHigh = dub(
  feel(
    ch
      .arp('[3 1 2 0 2]%8')
      .add(12)
      .sound('pulse')
      .unison(2)
      .detune(0.08)
      .spread(0.75)
      .pw(0.25)
      .pwsweep(0.32)
      .pwrate(0.35)
      .hpf(480)
      .adsr(0.004, 0.24, 0.1, 0.18)
      .lpf(sweep.exp(1200, 3800))
      .lpq(2.2)
      .lpenv(1.3)
      .lpdecay(0.11)
      .velocity('1 .65 .85 .6 .9 .62 .8 .55')
      .chorus(0.36)
      .gain(1.06)
      .pan(0.68),
    0.006,
    0.1,
    1.87,
  ),
  0.32,
  0.42,
  0.34,
)
  .duck(0.2, 0.12)
  .during('4-16');
const pad = hall(
  ch
    .sound('supersaw')
    .unison(5)
    .detune(0.22)
    .spread(0.98)
    .hpf(280)
    .adsr(0.45, 0.5, 0.78, 0.8)
    .vib(4, 0.06)
    .lpf(sweep.exp(750, 2400))
    .chorus(0.42)
    .phaser(0.15, 0.32, 1000, 650)
    .gain(0.33),
)
  .duck(0.5, 0.2)
  .room(0.48);
const bell = dub(
  note(`<~ [~@5 d6 ~@2] ~ [~@2 d6 g5 ~@4] ~ [~@5 c6 ~@2]
  ~ [~@2 f6 b5 ~@4]>`)
    .sound('sine')
    .fm(2.6)
    .fmh(3.5)
    .adsr(0.003, 0.8, 0, 0.9)
    .hpf(500)
    .gain(0.44)
    .pan(0.7),
  0.34,
  0.44,
  0.52,
);
const lead = dub(
  feel(
    note(`<[g5@5 eb5@3] [d5@6 ~@2] [~@2 c5 d5 eb5@2 g5@2]
  [f5@3 d5 b4@4] [c5@2 ~ d5 eb5@2 g5@2] [ab5@5 g5@3] [f5@4 eb5@2 c5@2]
  [d5@3 b4@3 ~@2]>`)
      .sound('sawtooth')
      .unison(2)
      .detune(0.09)
      .spread(0.5)
      .hpf(320)
      .adsr(0.04, 0.25, 0.72, 0.3)
      .vib(4.8, 0.13)
      .ftype('ladder')
      .drive(0.9)
      .lpf(3600)
      .lpq(2.2)
      .lpenv(1.2)
      .lpdecay(0.24)
      .triode(0.22)
      .chorus(0.3)
      .gain(0.68)
      .pan(0.54),
    0.006,
    0.08,
    2.13,
  ),
  0.28,
  0.42,
  0.4,
).during('8-16');

export default song(
  { title: 'Kanal (Neon)', bpm: 94, bars: 16, seed: 11, master },
  {
    bass,
    pad,
    0.2: { arp, arpHigh },
    0.35: { kick, snare, hats, toms },
    0.5: { bell, lead },
  },
);
