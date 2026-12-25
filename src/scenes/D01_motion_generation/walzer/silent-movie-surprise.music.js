import { note, song, stack } from 'walzerjs';

const stride = note(`<
  [bb2 [d3,f3,bb3] f2 [d3,f3,ab3]]
  [eb2 [g3,bb3,c4] e2 [g3,bb3,db4]]
  [bb1 [d3,f3,bb3] d2 [f3,ab3,b3]]
  [g2 [f3,b3,d4] c2 [eb3,g3,bb3]]
  [~ [gb3,bb3,db4] f2 [a3,c4,eb4]]
  [bb2 [d3,f3,ab3] eb2 [g3,bb3,db4]]
  [f2 ~ ~ ~]
  [bb1 [d3,f3,bb3] ~ ~]
>`)
  .sound('grand')
  .gain(0.38)
  .velocity(0.83)
  .accent('1 .76 .91 .72')
  .gate(0.46)
  .humanize(0.055)
  .nudge(0.003)
  .release(0.16)
  .pan(0.425)
  .room(0.035);

const heel = note(`<
  [~ ~ ~ ~ ~ ~ ~ d2]
  [~ ~ ~ ~ ~ ~ ~ a1]
  ~
  [~ ~ ~ ~ ~ ~ ~ [c2 b1]]
  [~ ~ ~ ~ ~ ~ ~ a1]
  [~ ~ ~ ~ ~ ~ ~ e2]
  ~
  ~
>`)
  .sound('grand')
  .gain(0.285)
  .velocity(0.7)
  .gate(0.52)
  .humanize(0.045)
  .nudge(0.006)
  .release(0.075)
  .pan(0.435)
  .room(0.035);

const hook = note(`<
  [~ [d5 eb5] e5 f5 _ [d5 bb4] [b4 c5] d5]
  [eb5 _ [d5 db5] c5 ~ [bb4 b4] c5 [db5 d5]]
  [[d5,f5,bb5] _ ~ [a5 bb5] f5 _ [e5 f5] [d5 b4]]
  [d5 [eb5 e5] f5 _ [eb5 d5] c5 _ [g4 c5]]
  [~ ~ [db5,gb5] [c5 f5] ~ [b4 c5] [db5 d5] eb5]
  [f5 [e5 eb5] [d5 db5] [c5 b4] [bb4 a4] [ab4 g4] [gb4 f4] [e4 eb4]]
  [[a3,eb4,f4] ~ ~ ~ ~ ~ ~ [c5 db5]]
  [d5 [f5 bb5] [d5,f5,bb5] ~ ~ ~ ~ ~]
>`)
  .sound('grand')
  .gain(0.415)
  .velocity(0.87)
  .accent('1 .78 .9 1 .84 .73 .88 .76')
  .gate(0.73)
  .swing(0.075, 4)
  .humanize(0.045)
  .nudge(0.004)
  .release(0.17)
  .pan(0.565)
  .room(0.042);

const grin = note(`<
  [~ ~ ~ [bb3,d4] _ ~ [g3,c4] ~]
  [[g3,bb3] ~ ~ [eb4,g4] ~ ~ [e4,g4] ~]
  [[bb3,d4,f4] _ ~ ~ [ab3,d4] ~ ~ ~]
  [~ ~ [b3,d4] _ ~ [eb4,g4] ~ ~]
  [~ ~ [bb3,db4] ~ ~ [a3,eb4] ~ ~]
  [[d4,ab4] ~ ~ ~ [g3,db4] ~ ~ ~]
  ~
  [[bb3,f4] ~ [bb3,d4,f4] ~ ~ ~ ~ ~]
>`)
  .sound('grand')
  .gain(0.205)
  .velocity(0.74)
  .accent('1 .8 .87 .76')
  .gate(0.53)
  .swing(0.075, 4)
  .humanize(0.06)
  .nudge(0.009)
  .release(0.09)
  .pan(0.525)
  .room(0.035);

const chuckle = note(`<
  [~ ~ ~ ~ ~ ~ ~ ~]
  [~ ~ ~ ~ [g5 gb5] f5 ~ [eb5 d5]]
  [~ ~ ~ ~ ~ ~ ~ ~]
  [~ ~ ~ ~ ~ [g5 ab5] g5 eb5]
  [[bb5 a5] ab5 ~ ~ ~ ~ [g5 gb5] f5]
  [~ ~ ~ ~ ~ ~ ~ ~]
  [~ ~ ~ ~ ~ ~ [a4 bb4] ~]
  [~ ~ f5 ~ ~ ~ ~ ~]
>`)
  .sound('gm_clarinet')
  .gain(0.245)
  .velocity(0.78)
  .accent('1 .72 .84 .69 .92 .74 .86 .67')
  .gate(0.59)
  .swing(0.065, 4)
  .humanize(0.065)
  .nudge(0.013)
  .attack(0.009)
  .release(0.097)
  .hpf(185)
  .lpf(6800)
  .pan(0.655)
  .room(0.046);

const wink = note(`<
  [~ ~ ~ f6 ~ ~ ~ d6]
  [~ ~ ~ ~ ~ ~ ~ ~]
  [[f6,bb6] ~ ~ ~ ~ ~ f6 ~]
  [~ ~ ~ ~ ~ ~ ~ ~]
  [~ ~ gb6 ~ ~ ~ ~ ~]
  [~ ~ [d6 db6] ~ [bb5 a5] ~ [gb5 f5] ~]
  [f5 ~ ~ ~ ~ ~ ~ ~]
  [~ ~ [d6,bb6] ~ ~ ~ ~ ~]
>`)
  .sound('marimba')
  .gain(0.205)
  .velocity(0.81)
  .accent('1 .69 .88 .75 .91 .71 .84 .72')
  .gate(0.36)
  .swing(0.075, 4)
  .humanize(0.055)
  .nudge(0.001)
  .attack(0.001)
  .release(0.072)
  .hpf(265)
  .pan(0.335)
  .room(0.028);

const flourish = note(`<
  ~
  [~ ~ ~ ~ ~ ~ ~ [f5 gb5 g5 a5]]
  ~
  ~
  ~
  ~
  ~
  ~
>`)
  .sound('grand')
  .gain(0.236)
  .velocity(0.72)
  .accent('.72 .78 .84 1')
  .gate(0.68)
  .humanize(0.035)
  .nudge(0.002)
  .release(0.075)
  .pan(0.59)
  .room(0.042);

const punctuation = note(`<
  ~
  ~
  [[bb2,bb3] ~ ~ ~]
  ~
  ~
  ~
  [[f2,c3] ~ ~ ~]
  [~ ~ [bb2,f3,bb3] ~ ~ ~ ~ ~]
>`)
  .sound('grand')
  .gain(0.225)
  .velocity(0.9)
  .gate(0.41)
  .release(0.26)
  .pan(0.475)
  .room(0.035);

export default song(
  {
    title: '帽子里怎么是我的鞋？',
    bpm: 144,
    bars: 8,
    seed: 309,
    loop: false,
    tail: 0,
    polyphony: 48,
    each: (track) => track.roomsize(1.25).roomfade(0.64).roomlp(6800).roompredelay(0.013),
    master: {
      gain: 1.42,
      ceiling: -1.2,
      compressor: {
        threshold: -15,
        ratio: 1.8,
        attack: 0.021,
        release: 0.115,
      },
    },
  },
  {
    stride: stack(stride, heel),
    rag: stack(hook, flourish),
    chords: stack(grin, punctuation),
    clarinet: chuckle,
    wood: wink,
  },
);
