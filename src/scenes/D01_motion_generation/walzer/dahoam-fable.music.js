// Dahoam (Fable): G major hometown theme (0-8 marimba tune, 8-16 flute answer).
// Intensity: harp and bass, then the marimba, the percussion, the flute.
import { note, rand, song, sound, stack } from "walzerjs";

// Humanize: a light eighth-note lilt, loose timing and uneven levels.
const feel = (p, t, v, o) => p.swing(.1, 4).nudge(rand.seed(o).range(0, t))
  .postgain(rand.seed(o + 0.53).range(1 - v, 1));
const comp = { threshold: -15, ratio: 1.8, attack: 0.02, release: 0.16 };
const master = { gain: 1.6, ceiling: -1, compressor: comp };

// Marimba: the tune climbs a sixth and steps back; then broken chords.
const marimba = feel(stack(
  note(`<[d5@2 g5@2 a5 b5@3] [a5@3 f#5 d5@2 e5 f#5]
    [g5@3 e5 b4@2 e5 g5] [g5@2 a5 g5 d5@4]
    [e5@2 g5@2 c6 b5@3] [d6@3 b5 g5@2 a5 b5]
    [c6@3 b5 a5@2 g5 e5] [f#5@2 e5 f#5 a5@4]>`).gain(1.05).during("0-8"),
  note(`<[g4,c5,e5] [a4,d5,f#5] [b4,d5,f#5] [b4,e5,g5]
    [c5,e5,g5] [c5,d5,f#5] [b4,d5,g5] [a4,d5,f#5]>`)
    .arp("<[~ 0 1 2 ~ 1 2 ~] [~ 0 1 2 ~ 2 1 0]>").gain(.55).during("8-16"),
).sound("marimba").velocity(".9 .7 1 .75").hpf(300).lpf(9000).pan(.72),
  .008, .12, .17).delay(.2).delaysync(3 / 8).delayfeedback(.3).room(.3);

// Flute: one held chord tone a bar, then the answering tune.
const flute = feel(stack(
  note("<b4 a4 g4 [g4 a4] g4 [b4 d5] [c5 e5] [d5@3 f#5]>").gain(.2)
    .during("0-8"),
  note(`<[g5@4 e5@2 c5 e5] [a5@4 f#5@2 d5 f#5]
    [b5@3 a5 f#5@2 d5@2] [g5@3 f#5 e5@4]
    [c6@2 b5 a5 e5@2 g5@2] [a5@2 g5 f#5 c5@2 d5@2]
    [b5@3 a5 g5@4] [~ d5 e5 f#5 a5 g5 f#5 e5]>`).gain(.5).during("8-16"),
).sound("triangle").adsr(.04, .2, .8, .12).gate(.95).vib(5, .12).lpf(3200)
  .hpf(300).pan(.5), .006, .1, .43).delay(.14).delaysync(3 / 8).room(.34);

// Harp chords on the off-beats; the bass bounces root, fifth and a lead-in.
const harp = feel(note(`<[b3,d4,g4] [a3,d4,f#4] [g3,b3,e4] [g3,b3,d4]
  [g3,c4,e4] [b3,d4,g4] [g3,c4,e4] [a3,d4,f#4] [g3,c4,e4] [a3,d4,f#4]
  [b3,d4,f#4] [b3,e4,g4] [c4,e4,g4] [c4,d4,f#4] [b3,d4,g4] [a3,d4,f#4]>`)
  .struct("<[~ x ~ x ~ x ~ x] [~ x ~ x ~ x x ~]>").sound("harp").gate(1.5)
  .release(.25).velocity(".7 .95 .7 .85").hpf(220).gain(.32).pan(.56),
  .01, .14, .71).room(.24);
const bass = feel(note(`<[g2@3 g2 d3@2 b2 g2] [f#2@3 f#2 a2@2 d3 f#2]
  [e2@3 e2 b2@2 g2 e2] [d2@3 d2 g2@2 b2 d3] [c2@3 c2 g2@2 c3 g2]
  [b1@3 b1 d2@2 g2 b1] [a1@3 a1 e2@2 a2 c3] [d2@3 d2 a2@2 f#2 d2]
  [c2@3 c2 g2@2 e2 g2] [d2@3 d2 a2@2 f#2 a2] [b1@3 b1 f#2@2 b2 f#2]
  [e2@3 e2 b2@2 g2 e2] [a1@3 a1 e2@2 a2 e2] [d2@3 d2 a2@2 c3 a2]
  [g2@3 g2 d3@2 b2 g2] [d2@3 d2 f#2@2 a2 d3]>`).sound("square").gate(.8)
  .adsr(.006, .16, .5, .06).hpf(38).lpf(520).lpenv(1.6).lpdecay(.12)
  .velocity("1 .7 .9 .7 .75").gain(.5).pan(.5), .006, .1, .97);

// Percussion: soft kick, rim on two and four, shaker with a brushed hat.
const kick = feel(sound("kickSoft@3 kickSoft kickSoft@4").lpf(1800)
  .velocity("1 .5 .85").gain(.3), .007, .12, 1.21);
const rim = feel(sound("~ rimclick ~ <rimclick [rimclick ~ ~ rim:1]>")
  .velocity("~ .9 ~ <.8 [.8 ~ ~ .4]>").hpf(400).gain(.5), .01, .16, 1.47)
  .speed(rand.seed(2.07).range(.97, 1.03)).pan(.42).room(.18);
const shaker = feel(stack(
  sound("[sh shaker]*4").velocity(".5 .9 .55 .8 .5 1 .55 .75").gain(.7),
  sound("[~ hh:1]*4").velocity(".6 .8 .6 <.8 1>").gain(.7),
), .012, .22, 1.83).speed(rand.seed(2.43).range(.95, 1.06)).hpf(1600)
  .pan(rand.seed(2.91).range(.56, .66)).room(.12);
const hall = (x) => x.roomsize(1.8).roomlp(5200).roomdim(1300)
  .roompredelay(0.016);
export default song({ title: "Dahoam (Fable)", each: hall, bpm: 108, bars: 16,
  seed: 5, master }, {
  harp,
  bass,
  0.25: { marimba },
  0.4: { kick, rim, shaker },
  0.55: { flute },
});
