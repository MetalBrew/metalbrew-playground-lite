import { note, song, stack } from "walzerjs";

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
  .sound("grand")
  .gain(.38)
  .velocity(.83)
  .accent("1 .76 .91 .72")
  .gate(.46)
  .humanize(.055)
  .nudge(.003)
  .release(.105)
  .pan(.425)
  .room(.035);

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
  .sound("grand")
  .gain(.285)
  .velocity(.7)
  .gate(.52)
  .humanize(.045)
  .nudge(.006)
  .release(.075)
  .pan(.435)
  .room(.035);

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
  .sound("grand")
  .gain(.415)
  .velocity(.87)
  .accent("1 .78 .9 1 .84 .73 .88 .76")
  .gate(.73)
  .swing(.075, 4)
  .humanize(.045)
  .nudge(.004)
  .release(.115)
  .pan(.565)
  .room(.042);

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
  .sound("grand")
  .gain(.205)
  .velocity(.74)
  .accent("1 .8 .87 .76")
  .gate(.53)
  .swing(.075, 4)
  .humanize(.06)
  .nudge(.009)
  .release(.09)
  .pan(.525)
  .room(.035);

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
  .sound("gm_clarinet")
  .gain(.245)
  .velocity(.78)
  .accent("1 .72 .84 .69 .92 .74 .86 .67")
  .gate(.59)
  .swing(.065, 4)
  .humanize(.065)
  .nudge(.013)
  .attack(.009)
  .release(.065)
  .hpf(185)
  .lpf(6800)
  .pan(.655)
  .room(.046);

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
  .sound("marimba")
  .gain(.205)
  .velocity(.81)
  .accent("1 .69 .88 .75 .91 .71 .84 .72")
  .gate(.36)
  .swing(.075, 4)
  .humanize(.055)
  .nudge(.001)
  .attack(.001)
  .release(.072)
  .hpf(480)
  .pan(.335)
  .room(.028);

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
  .sound("grand")
  .gain(.236)
  .velocity(.72)
  .accent(".72 .78 .84 1")
  .gate(.68)
  .humanize(.035)
  .nudge(.002)
  .release(.075)
  .pan(.59)
  .room(.042);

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
  .sound("grand")
  .gain(.225)
  .velocity(.9)
  .gate(.41)
  .release(.145)
  .pan(.475)
  .room(.035);

export default song(
  {
    title: "帽子里怎么是我的鞋？",
    bpm: 144,
    bars: 8,
    seed: 309,
    loop: false,
    tail: 0,
    polyphony: 48,
    each: track => track.roomsize(.62).roomfade(.32).roomlp(5800).roompredelay(.006),
    master: {
      gain: 1,
      ceiling: -1.2,
      compressor: {
        threshold: -15,
        ratio: 1.8,
        attack: .021,
        release: .115
      }
    }
  },
  {
    stride: stack(stride, heel),
    rag: stack(hook, flourish),
    chords: stack(grin, punctuation),
    clarinet: chuckle,
    wood: wink
  }
);
