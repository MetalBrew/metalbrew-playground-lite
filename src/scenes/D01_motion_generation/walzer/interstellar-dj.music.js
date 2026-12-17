import { song, note, sound, stack, chord, rand, perlin, curve, sine } from "walzerjs";

const orbit = "0-3 4-9";
const drive = "0-3 5-9";
const changes = "<F#m9 Dmaj7 E6 C#m7 Dmaj7 F#m9 E6 Dmaj7 F#m9 F#m9>";

const kick = stack(
  sound("<[bd ~ ~ ~ ~ ~ bd ~ ~ ~ ~ bd ~ ~ ~ ~] [bd ~ ~ bd ~ ~ ~ ~ ~ ~ bd ~ ~ ~ bd ~] [bd ~ ~ ~ ~ bd ~ ~ ~ ~ ~ bd ~ bd ~ ~] ~ ~ [bd ~ ~ ~ ~ ~ bd ~ ~ ~ bd ~ ~ bd ~ ~] [bd ~ ~ bd ~ ~ ~ bd ~ ~ ~ bd ~ ~ bd ~] [bd ~ ~ ~ ~ bd ~ ~ ~ ~ bd ~ ~ bd ~ bd] [bd ~ ~ ~ ~ ~ bd ~ ~ ~ ~ bd ~ ~ bd ~] ~>")
    .variant(1)
    .velocity(.94)
    .accent("1 .69 .82 .72 .88 .75 .89 .72 .96 .74 .86 .78 .9 .76 .84 .72")
    .humanize(.045)
    .gain(.79)
    .lpf(6500),
  sound("bd ~ ~ ~ ~ ~ ~ ~")
    .variant(1)
    .during("4-5 9-10")
    .velocity(.91)
    .gain(.73),
  sound("bd ~ ~ ~")
    .variant(2)
    .during("5-6")
    .lpf(2600)
    .gain(.19)
    .velocity(.92)
);

const snare = stack(
  sound("~ ~ sd ~")
    .variant(2)
    .during("0-3 4-9")
    .gain(.62)
    .velocity(.96)
    .nudge(.006)
    .room(.105,3.2)
    .hpf(145),
  sound("~ ~ cp ~")
    .during("1-3 5-9")
    .gain(.21)
    .velocity(.86)
    .nudge(.013)
    .hpf(920)
    .pan(.55)
    .room(.19,3.2),
  sound("<[~ ~ ~ sd ~ ~ ~ sd ~ ~ ~ ~ ~ ~ sd ~] [~ ~ ~ ~ ~ sd ~ ~ ~ ~ ~ sd ~ sd ~ ~] [~ ~ sd ~ ~ ~ ~ sd ~ ~ ~ ~ ~ ~ sd sd] [~ ~ ~ ~ ~ ~ ~ ~ sd ~ ~ ~ ~ ~ sd ~] [~ ~ ~ ~ ~ ~ ~ sd ~ ~ ~ ~ sd ~ sd sd] [~ ~ ~ sd ~ ~ ~ sd ~ ~ ~ ~ ~ sd ~ ~] [~ ~ ~ ~ ~ sd ~ ~ ~ ~ ~ sd ~ ~ sd ~] [~ ~ sd ~ ~ ~ ~ sd ~ ~ ~ ~ sd ~ sd sd] [~ ~ ~ sd ~ ~ ~ sd ~ ~ ~ ~ ~ ~ sd ~] ~>")
    .variant(1)
    .velocity(".41 .53 .48 .62")
    .humanize(.19)
    .swing(.075,8)
    .nudge(.004)
    .hpf(370)
    .lpf(6900)
    .gain(.32)
    .pan(rand.range(.43,.58))
);

const breaks = stack(
  sound("<[~ ~ rim ~ ~ rim ~ ~ ~ ~ rim ~ ~ ~ ~ rim] [~ rim ~ ~ ~ ~ rim ~ ~ ~ ~ ~ rim ~ ~ rim] [~ ~ rim ~ ~ ~ ~ rim ~ ~ rim ~ ~ rim ~ ~] [~ ~ ~ ~ rim ~ ~ ~ ~ ~ ~ rim ~ ~ ~ ~]>")
    .during("0-4 5-9")
    .velocity(".73 .49 .65 .51")
    .gain(.23)
    .humanize(.14)
    .swing(.105,8)
    .nudge(.009)
    .pan("<.31 .67 .38 .63>")
    .hpf(620)
    .room(.12,3.2),
  sound("~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ mt ~ [lt mt] [ht sd]")
    .during("2-3 7-8")
    .velocity(".58 .65 .78 .94")
    .gain(.26)
    .hpf(165)
    .pan(".38 .45 .53 .66")
    .nudge(.003),
  sound("~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ [sd sd] [sd sd] [sd sd sd sd]")
    .during("4-5")
    .variant(2)
    .velocity(".38 .48 .65 .85")
    .gain(.27)
    .hpf(480)
    .lpf(sine.fast(1).range(2600,8100))
    .pan(.53)
    .room(.12,3.2)
);

const hats = stack(
  sound("<[hh ~ hh hh ~ hh hh ~ hh ~ hh hh ~ hh hh ~] [hh hh ~ hh hh ~ hh ~ hh hh ~ hh ~ hh hh hh] [hh ~ hh hh ~ hh ~ hh hh ~ hh hh ~ hh ~ hh] [~ hh ~ ~ ~ hh ~ hh ~ ~ ~ hh ~ hh ~ ~]>")
    .during("0-9")
    .variant(1)
    .gain(.22)
    .velocity(".83 .42 .63 .37 .72 .45 .67 .39")
    .humanize(.17)
    .swing(.105,8)
    .nudge(.003)
    .hpf(4900)
    .lpf(perlin.slow(2).range(8900,14600))
    .pan(rand.range(.39,.61)),
  sound("~ ~ oh ~ ~ ~ ~ oh")
    .during("1-3 5-9")
    .gain(.17)
    .velocity(".73 .54 .81 .63")
    .gate(.43)
    .release(.055)
    .nudge(.008)
    .pan(.68)
    .hpf(5200)
    .room(.11,3.2),
  sound("~ sh ~ sh ~ sh ~ sh")
    .during("2-3 5-8")
    .gain(.105)
    .velocity(".71 .48 .68 .52")
    .swing(.13,4)
    .humanize(.16)
    .pan(.27)
    .hpf(6500)
);

const lowLine = note("<[f#1@3 ~ ~ c#2 f#1@2 ~ ~ e2 ~ c#2@2 ~ e1] [d1@3 ~ a1 ~ ~ c#2 d2@2 ~ a1 ~ ~ c#2 ~] [e1@3 ~ ~ b1 e2 ~ ~ ~ g#1@2 ~ b1 ~ e2] ~ [d1@4 ~ ~ ~ ~ a1@2 ~ ~ ~ ~ ~ ~] [f#1@3 ~ ~ c#2 f#1@2 ~ ~ e2 c#2 ~ f#1@2 ~] [e1@2 ~ b1 ~ ~ e2 ~ ~ g#1@2 ~ b1 ~ d2 ~] [d1@3 ~ ~ a1 ~ c#2 d2@2 ~ ~ a1 ~ e1 ~] [f#1@3 ~ ~ c#2 f#1@2 ~ ~ e2 ~ c#2 ~ f#1 ~] ~>");

const sub = stack(
  lowLine
    .sound("sine")
    .adsr(.009,.115,.84,.073)
    .gate(.91)
    .velocity(".96 .78 .91 .84")
    .humanize(.035)
    .gain(.44)
    .duck(.36,.135)
    .pan(.5),
  note("f#1@3 ~ ~ ~ ~ ~")
    .during("9-10")
    .sound("sine")
    .adsr(.008,.24,.54,.17)
    .gate(.72)
    .penv(-5)
    .pattack(.28)
    .pdecay(.24)
    .gain(.36)
);

const elastic = lowLine
  .sound("sawtooth")
  .transpose(12)
  .detune(-.055)
  .adsr(.005,.14,.27,.052)
  .gate(.75)
  .lpf(curve([690,870,1120,420,580,1760,1280,1540,960,360]),2.1,1.45)
  .lpattack(.006)
  .lpdecay(.116)
  .lpsustain(.12)
  .hpf(78)
  .penv(2.5)
  .pdecay(.052)
  .velocity(".93 .71 .86 .78")
  .humanize(.07)
  .nudge(.004)
  .gain(.145)
  .duck(.39,.15)
  .pan(.5);

const hookNotes = note("<[c#5@2 ~ a4 [f#4 a4] ~ e5@2 c#5@2 ~ b4 a4@2 ~ ~] [f#4@2 a4 ~ c#5@3 ~ e5 ~ d5 c#5 a4@2 ~ ~] [b4@2 ~ g#4 [e4 g#4] ~ c#5@2 b4@2 ~ a4 g#4 ~ e4 ~] ~ ~ ~ ~ ~ [c#5@2 ~ a4 [f#4 a4] ~ e5@2 c#5@2 ~ b4 [a4 b4] a4 ~ f#4] ~>");

const hook = stack(
  hookNotes
    .sound("pulse")
    .pw(.37,.72,.12)
    .unison(3)
    .detune(.105)
    .spread(.48)
    .adsr(.008,.155,.42,.105)
    .gate(.84)
    .lpf(3350,1.7,1.12)
    .lpattack(.012)
    .lpdecay(.17)
    .lpsustain(.19)
    .hpf(285)
    .velocity(".96 .73 .91 .79 .88 .72 .84 .69")
    .humanize(.065)
    .swing(.045,8)
    .gain(.16)
    .pan(.49)
    .room(.19,3.2)
    .delay(.225,.3,.37),
  hookNotes
    .sound("triangle")
    .transpose(12)
    .adsr(.004,.084,.08,.065)
    .gate(.57)
    .lpf(6300)
    .hpf(750)
    .velocity(".83 .61 .71 .56")
    .gain(.052)
    .nudge(.007)
    .pan(.59)
    .room(.24,3.2)
    .delay(.14,.3,.37)
);

const answer = stack(
  note("<~ ~ ~ [~ ~ ~ ~ g#5@2 ~ e5 ~ ~ c#5@3 ~ ~ ~] [~ ~ a4 ~ c#5@2 ~ e5 f#5@2 ~ ~ ~ ~ ~ ~] [~ ~ ~ ~ ~ a4 ~ c#5 ~ ~ ~ ~ e5 ~ c#5 ~] [~ ~ ~ ~ g#4 ~ b4 ~ ~ ~ e5@2 ~ ~ b4 ~] [~ ~ ~ a4 ~ ~ c#5 ~ e5@2 ~ d5 c#5 ~ a4 ~] ~ ~>")
    .sound("glass")
    .adsr(.008,.21,.13,.19)
    .gate(.76)
    .velocity(".82 .62 .9 .68")
    .humanize(.085)
    .gain(.135)
    .pan(.69)
    .nudge(.011)
    .hpf(530)
    .lpf(7600)
    .room(.34,3.2)
    .delay(.27,.3,.37),
  note("~ ~ ~ ~ ~ ~ ~ [c#6 a5]")
    .during("3-4 6-7")
    .sound("bell")
    .adsr(.003,.115,.04,.17)
    .gain(.066)
    .pan(.29)
    .hpf(1500)
    .room(.35,3.2)
    .delay(.3,.3,.37)
);

const arp = stack(
  chord(changes)
    .voicing("close")
    .anchor("a5")
    .arp("<[0 2 1 3 2 4 1 3] [0 2 3 1 4 2 3 1] [0 3 1 2 4 3 2 1] [0 1 3 2 4 2 1 3]>")
    .sound("pluck")
    .during("0-9")
    .gate(.56)
    .adsr(.004,.119,.12,.093)
    .velocity(".87 .48 .65 .54 .78 .46 .72 .5")
    .humanize(.11)
    .swing(.075,4)
    .nudge(.006)
    .lpf(curve([2450,3200,4500,7300,3800,5400,4100,6250,3400,1200]),1.35)
    .hpf(460)
    .gain("<.073 .084 .091 .118 .098 .1 .105 .108 .075 .04>")
    .pan(".28 .68 .34 .73 .31 .64 .41 .71")
    .room(.23,3.2)
    .delay(.17,.3,.37),
  note("<~ ~ [~ ~ ~ ~ ~ ~ ~ [b5 g#5]] [~ ~ [e5 g#5] ~ ~ [c#6 g#5] ~ ~] [~ [f#5 a5] ~ ~ ~ ~ ~ ~] [~ ~ ~ [a5 c#6] ~ ~ ~ [e6 c#6]] [~ ~ ~ ~ ~ [g#5 b5] ~ ~] [~ ~ ~ [a5 f#5] ~ ~ [e5 c#5] ~] ~ ~>")
    .sound("triangle")
    .adsr(.002,.069,.04,.065)
    .gate(.55)
    .velocity(".83 .56 .74 .49")
    .gain(.067)
    .hpf(1200)
    .pan(.76)
    .room(.25,3.2)
    .delay(.22,.3,.37)
);

const horizon = stack(
  chord(changes)
    .voicing("close")
    .anchor("e5")
    .sound("warmPad")
    .during("0-9")
    .adsr(.18,.36,.61,.42)
    .gate(.87)
    .gain("<.041 .045 .052 .069 .058 .04 .045 .051 .043 .025>")
    .velocity(.79)
    .hpf(285)
    .lpf(curve([1600,1900,2500,4600,3200,1850,2250,2900,2100,900]))
    .pan(.37)
    .chorus(.28)
    .room(.33,3.2)
    .duck(.17,.22),
  note("<[a4,c#5] [a4,e5] [g#4,c#5] [g#4,b4] [a4,c#5] [a4,c#5] [g#4,b4] [a4,e5] [a4,c#5] ~>")
    .sound("triangle")
    .adsr(.24,.32,.55,.39)
    .gate(.77)
    .detune(.075)
    .gain(.033)
    .hpf(410)
    .pan(.75)
    .room(.4,3.2)
    .delay(.13,.3,.37)
);

const scratch = stack(
  sound("<[~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ white ~] [~ ~ ~ ~ ~ ~ ~ white ~ ~ ~ ~ ~ ~ ~ ~] [~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ white ~ [white white] ~] [white ~ ~ ~ ~ ~ [white white] ~ ~ ~ ~ white ~ ~ ~ ~] [~ ~ ~ ~ ~ ~ ~ ~ ~ ~ white ~ ~ ~ white ~] [~ ~ ~ ~ ~ ~ ~ white ~ ~ ~ ~ ~ ~ white ~] [~ ~ ~ ~ ~ ~ [white white] ~ ~ ~ ~ ~ ~ white ~ ~] [~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ white ~ [white white] white] [~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ white ~] ~>")
    .adsr(.002,.048,.035,.019)
    .gate(.58)
    .bpf("<2200 3100 1800 3900 2700 2100 3450 1650 2800 1900>",5.4)
    .hpf(850)
    .velocity(".72 .45 .83 .58")
    .humanize(.13)
    .gain(.123)
    .pan(rand.range(.28,.72))
    .room(.09,3.2),
  note("<[~ ~ ~ ~ ~ ~ ~ [c#5 f#4]] ~ [~ ~ ~ ~ ~ ~ [e5 b4] ~] [[g#5 c#5] ~ ~ ~ ~ [e5 g#4] ~ ~] [~ ~ ~ ~ ~ ~ ~ [a5 e5]] [~ ~ ~ [c#5 f#4] ~ ~ ~ ~] [~ ~ ~ ~ ~ ~ [b4 e5] ~] [~ ~ ~ ~ ~ ~ [a5 e5] [c#5 a4]] ~ ~>")
    .sound("sawtooth")
    .adsr(.002,.047,.11,.022)
    .gate(.72)
    .penv(11)
    .pattack(.002)
    .pdecay(.058)
    .lpf(3900,3.4,1.3)
    .lpdecay(.041)
    .hpf(600)
    .crush(8)
    .velocity(".76 .51 .8 .62")
    .gain(.085)
    .pan("<.29 .65 .33 .72 .41 .61 .27 .68 .4 .5>")
    .room(.12,3.2),
  note("~ ~ ~ ~ ~ ~ ~ [f#4 c#5]")
    .during("4-5 7-8")
    .sound("pulse")
    .pw(.22)
    .adsr(.002,.061,.1,.021)
    .penv(-9)
    .pdecay(.075)
    .bpf(1850,3.7)
    .gain(.083)
    .pan(.39)
    .nudge(.008)
);

const grains = stack(
  note("<[~ ~ ~ ~ ~ ~ ~ ~ ~ ~ [c#5 c#5] ~ ~ ~ ~ ~] [~ ~ ~ ~ ~ ~ [a4 a4 a4] ~ ~ ~ ~ ~ ~ ~ ~ ~] [~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ [b4 b4] ~ ~] [~ ~ [c#5 c#5] ~ ~ ~ ~ ~ ~ ~ [g#5 g#5 g#5] ~ ~ ~ ~ ~] [~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ [a4 a4] ~ [c#5 c#5] ~] [~ ~ ~ ~ [f#4 f#4] ~ ~ ~ ~ ~ ~ ~ ~ ~ [c#5 c#5] ~] [~ ~ ~ ~ ~ ~ ~ ~ ~ ~ [b4 b4 b4] ~ ~ ~ ~ ~] [~ ~ ~ ~ ~ ~ [a4 a4] ~ ~ ~ ~ ~ ~ ~ [e5 e5] ~] [~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ [c#5 c#5] ~] ~>")
    .sound("square")
    .adsr(.001,.029,.035,.012)
    .gate(.61)
    .velocity(".74 .53 .61 .39")
    .humanize(.16)
    .crush(7)
    .hpf(760)
    .lpf(4200)
    .gain(.056)
    .pan(rand.range(.21,.79))
    .delay(.18,.3,.37)
    .room(.13,3.2),
  sound("~ ~ ~ ~ ~ ~ ~ [hh hh hh hh]")
    .during("2-3 4-5 7-8")
    .variant(2)
    .speed("1.1 1.25 .83 .72")
    .gate(.42)
    .gain(.105)
    .velocity(".82 .51 .67 .42")
    .hpf(3600)
    .pan(.71)
);

const vacuum = stack(
  sound("white")
    .during("3-4")
    .adsr(.035,.36,.08,.23)
    .hpf(2000)
    .lpf(6500)
    .gain(.048)
    .pan(.44)
    .room(.48,3.2),
  sound("white")
    .during("4-5")
    .adsr(1.15,.16,.04,.085)
    .gate(.94)
    .hpf(1800)
    .lpf(7100,1.6)
    .gain(.058)
    .pan(.58)
    .room(.17,3.2),
  note("c#5")
    .during("4-5")
    .sound("sawtooth")
    .unison(3)
    .detune(.14)
    .spread(.75)
    .adsr(1.03,.21,.09,.065)
    .gate(.93)
    .penv(12)
    .pattack(1.32)
    .pdecay(.11)
    .lpf(2650,2.2)
    .hpf(580)
    .gain(.046)
    .pan(.5)
    .room(.24,3.2),
  sound("cr ~ ~ ~")
    .during("5-6 8-9")
    .gain("<.12 .12 .12 .12 .12 .21 .12 .12 .14 .12>")
    .velocity(.8)
    .hpf(2900)
    .lpf(10800)
    .pan(.59)
    .room(.28,3.2)
);

const brake = stack(
  note("[f#4,a4,c#5,e5]@3 ~ ~ ~ ~ ~")
    .during("9-10")
    .sound("sawtooth")
    .unison(3)
    .detune(.12)
    .spread(.67)
    .adsr(.006,.29,.19,.145)
    .gate(.79)
    .penv(-17)
    .pattack(.49)
    .pdecay(.17)
    .lpf(2100,2.3,1.5)
    .lpattack(.004)
    .lpdecay(.37)
    .lpsustain(.04)
    .hpf(270)
    .gain(.08)
    .pan(.49)
    .room(.19,3.2)
    .delay(.28,.3,.37),
  note("c#5 [a4 f#4] ~ ~ ~ ~ ~ ~")
    .during("9-10")
    .sound("pulse")
    .pw(.35)
    .adsr(.003,.095,.16,.095)
    .gate(.82)
    .penv(-7)
    .pattack(.095)
    .pdecay(.07)
    .lpf(2900,1.8)
    .hpf(370)
    .velocity(".94 .71 .58 .43")
    .gain(.122)
    .pan(.43)
    .delay(.35,.3,.37)
    .room(.2,3.2),
  sound("white ~ ~ ~ ~ ~ ~ ~")
    .during("9-10")
    .adsr(.002,.137,.04,.058)
    .bpf(1700,3.2)
    .gain(.105)
    .pan(.62)
    .room(.15,3.2),
  note("~ ~ f#4 ~ ~ ~ ~ ~")
    .during("9-10")
    .sound("glass")
    .adsr(.004,.19,.045,.17)
    .gate(.63)
    .gain(.075)
    .pan(.61)
    .hpf(480)
    .room(.21,3.2)
    .delay(.19,.3,.37)
);

export default song(
  {
    title: "星际 DJ · Event Horizon Scratch",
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
        attack: .018,
        release: .14
      }
    }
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
    brake
  }
);
