import { note, sound, stack, song } from "walzerjs";

const silk = (pattern, level, position) =>
  note(pattern)
    .sound("harp")
    .gain(level)
    .pan(position)
    .humanize(.085)
    .gate(.91)
    .release(.42)
    .room(.23, 3.4);

const folds = stack(
  silk("[eb5 ~ ~ bb4 f5 ~] ~ [~ g5 ~ f5 ~ ~] ~", .235, .39)
    .accent("1 .78 .91 .72")
    .during("0-1"),
  silk("~ [~ ~ eb5 ~ bb4 ~] ~ [g4 ~ ~ ~ ~ ~]", .165, .62)
    .nudge(.014)
    .during("0-1"),
  silk("~ [bb4 eb5 ~ g5 ~ f5] ~ [~ ~ c5 ~ bb4 ~]", .205, .38)
    .accent(".8 1 .75 .83")
    .nudge(.006)
    .during("1-2"),
  silk("[~ ~ g4 ~ ~ ~] ~ [~ eb5 ~ ~ ~ c5] ~", .145, .64)
    .nudge(.019)
    .during("1-2")
);

const current = stack(
  silk("[eb4 ~ bb4 c5 ~ eb5] [f5 g5 ~ bb5 ~ g5] [~ f5 eb5 ~ bb4 c5] [eb5 ~ f5 g5 ~ bb5]", .199, .34)
    .accent(".68 .81 .89 1")
    .gate(.78)
    .nudge(.004)
    .during("2-3"),
  silk("[~ ~ ~ g4 bb4 ~] [~ ~ eb5 ~ g5 ~] [c5 ~ ~ g4 ~ bb4] [~ c5 ~ ~ eb5 ~]", .157, .67)
    .accent(".72 .84 .76 1")
    .gate(.83)
    .nudge(.022)
    .during("2-3"),
  silk("[eb4 bb4 eb5 g5 bb5 eb6] ~ [c5 ~ g5 bb5 ~ c6] ~", .24, .31)
    .accent("1 .74 .89 .7")
    .nudge(.003)
    .during("3-4"),
  silk("[~ ~ g4 ~ c5 ~] [eb5 ~ f5 ~ g5 bb5] [~ ~ eb5 ~ g5 ~] [bb5 ~ g5 ~ ~ f5]", .183, .7)
    .accent(".76 .96 .78 .88")
    .nudge(.021)
    .during("3-4")
);

const resonance = stack(
  silk("eb3@2 ~ bb3", .237, .48)
    .gate(.78)
    .release(.82)
    .during("0-1"),
  silk("~ c4@2 ~", .185, .54)
    .gate(.81)
    .release(.7)
    .nudge(.012)
    .during("1-2"),
  silk("eb3@2 bb3 ~", .235, .47)
    .gate(.86)
    .release(.73)
    .during("2-3"),
  silk("[eb3,bb3]@2 [g3,eb4] ~", .252, .49)
    .gate(.84)
    .release(.91)
    .during("3-4"),
  silk("[eb3,bb3,eb4] ~ ~ ~", .252, .5)
    .gate(.92)
    .release(1.12)
    .during("4-5")
).lpf(5200);

const breath = (pattern, level) =>
  note(pattern)
    .sound("gm_flute")
    .gain(level)
    .pan(.535)
    .attack(.065)
    .release(.24)
    .gate(.94)
    .humanize(.045)
    .vib(4.7, .055)
    .hpf(240)
    .lpf(7200)
    .room(.32, 3.4);

const flute = stack(
  breath("~ ~ ~ [~ bb4]", .142)
    .nudge(.031)
    .during("0-1"),
  breath("eb5@3 [g5 f5] bb4@2 ~ ~", .207)
    .accent("1 .94 .82 .66")
    .nudge(.018)
    .during("1-2"),
  breath("~ [~ bb4] [c5 eb5] g5", .196)
    .accent(".61 .72 .88 1")
    .attack(.053)
    .nudge(.026)
    .during("2-3"),
  breath("bb5@3 [g5 f5] eb5@2 [~ g5] [bb5 c6]", .226)
    .accent("1 .91 .79 .96")
    .attack(.047)
    .gate(.97)
    .nudge(.012)
    .during("3-4"),
  breath("eb6@3 ~ ~ ~ ~ ~", .212)
    .attack(.039)
    .release(.64)
    .gate(.86)
    .nudge(.008)
    .during("4-5")
);

const air = stack(
  sound("~ ~ ~ [~ pink]")
    .gain(.022)
    .attack(.075)
    .release(.16)
    .gate(.65)
    .during("0-1"),
  sound("pink ~ ~ ~")
    .gain(.018)
    .attack(.12)
    .release(.27)
    .gate(.63)
    .during("1-2"),
  sound("~ pink@3")
    .gain(.032)
    .attack(1.22)
    .release(.42)
    .gate(.96)
    .during("2-3"),
  sound("pink@3 ~")
    .gain(.039)
    .attack(.33)
    .release(.65)
    .gate(.82)
    .during("3-4"),
  sound("pink ~ ~ ~")
    .gain(.028)
    .attack(.045)
    .release(.82)
    .gate(.55)
    .during("4-5")
)
  .hpf(2800)
  .lpf(8100)
  .pan(.55)
  .room(.31, 3.4);

const paper = stack(
  sound("[~ white ~ ~ ~ white] ~ [~ ~ white ~ ~ ~] ~")
    .gain(.024)
    .accent("1 .62 .77 .56")
    .pan(.32)
    .during("0-1"),
  sound("~ [white ~ ~ ~ white ~] ~ [~ ~ ~ white ~ ~]")
    .gain(.019)
    .pan(.68)
    .nudge(.016)
    .during("1-2"),
  sound("[~ ~ white ~ ~ ~] ~ ~ ~")
    .gain(.013)
    .pan(.43)
    .during("2-3")
)
  .adsr(.004, .038, .025, .047)
  .gate(.32)
  .hpf(4100)
  .lpf(9300)
  .humanize(.19)
  .room(.095, 3.4);

const glint = (pattern, level, position) =>
  note(pattern)
    .sound("sine")
    .partials([1, .18, .055, .021])
    .gain(level)
    .pan(position)
    .adsr(.012, .38, .09, .77)
    .gate(.68)
    .room(.39, 3.4);

const harmonics = stack(
  glint("~ ~ [~ g6] ~", .048, .69)
    .nudge(.023)
    .during("0-1"),
  glint("~ ~ ~ [~ eb6]", .042, .29)
    .nudge(.017)
    .during("1-2"),
  glint("~ [~ bb6] ~ [~ g6]", .044, .72)
    .nudge(.028)
    .during("2-3"),
  glint("[~ eb7] ~ [~ bb6] ~", .052, .27)
    .nudge(.015)
    .during("3-4"),
  glint("eb7 ~ ~ ~", .061, .61)
    .release(1.24)
    .nudge(.019)
    .during("4-5"),
  glint("[~ ~ bb6 ~ ~ ~] ~ ~ ~", .032, .33)
    .release(1.06)
    .nudge(.011)
    .during("4-5")
);

const ascent = stack(
  silk("[eb5 bb5 eb6 ~ ~ ~] ~ ~ ~", .244, .36)
    .accent("1 .79 .62 .5")
    .release(.98)
    .during("4-5"),
  silk("[~ g5 ~ ~ bb5 ~] ~ ~ ~", .15, .69)
    .release(.85)
    .nudge(.018)
    .during("4-5")
);

export default song(
  {
    title: "折纸凤凰",
    bpm: 75,
    bars: 5,
    seed: 157,
    loop: false,
    tail: 0,
    polyphony: 64,
    master: {
      gain: 1.08,
      ceiling: -1.2,
      compressor: {
        threshold: -16,
        ratio: 1.7,
        attack: .029,
        release: .21
      }
    }
  },
  {
    folds,
    current,
    resonance,
    flute,
    air,
    paper,
    harmonics,
    ascent
  }
);
