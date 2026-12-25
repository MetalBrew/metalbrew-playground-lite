import { note, song } from 'walzerjs';

const melody = note(`
  <[~ ~ [g4,c5] [g4,c5] ~ g4 [g4,g5] [g4,g5]]
   [~ ~ [g4,d5] [g4,d5] ~ g4 c5 d5]
   [[g4,e5] _ [g4,e5] [g4,e5] _ [g4,d5] _ g4]
   [[a4,e5] _ [a4,g5] [a4,g5] _ ~ [g5,g6] [g5,g6]]
   [~ ~ [g5,c6] [g5,c6] ~ ~ [g5,g6] [g5,g6]]
   [~ ~ [g4,d5] [g4,d5] ~ e5 [g4,f5] [g4,e5]]
   [[g4,e5] _ _ _ ~ [c4,e4] _ [g3,c4]]
   [[c4,e4,a4] _ _ _ _ _ ~ ~]>
`)
  .sound('grand')
  .velocity('.84 .68 .78 .7 .74 .59 .86 .73')
  .accent('<.92 .97 1 1.07 1.04 .99 .82 .76>')
  .nudge('.154 .151 .16 .153 .15 .158 .148 .155')
  .gate(0.68)
  .release(0.36)
  .pan(0.56)
  .gain(0.62);

const leftHand = note(`
  <[[f2,f3] c3 f3 a3 c4 _ f3 _]
   [[g2,g3] d3 g3 b3 d4 _ [g2,g3] _]
   [[c2,c3] g2 c3 e3 g3 _ c3 _]
   [[a2,a3] e3 a3 c4 e4 a4 a2 _]
   [[f2,f3] c3 f3 a3 c4 f4 f3 _]
   [[g2,g3] d3 g3 b3 d4 _ [g2,g3] _]
   [[c2,c3] g2 c3 e3 g3 _ c3 _]
   [[a2,a3] e3 a3 c4 e4 _ ~ ~]>
`)
  .sound('grand')
  .velocity('.7 .49 .56 .51 .61 .48 .56 .47')
  .accent('<.92 .98 1 1.08 1 .96 .85 .74>')
  .nudge('.14 .147 .144 .151 .145 .153 .143 .149')
  .gate(0.79)
  .release(0.46)
  .pan(0.43)
  .gain(0.47);

export default song(
  {
    title: 'The Truth That You Leave · Pianoboy',
    bpm: 120,
    bars: 8,
    loop: false,
    tail: 0.8,
    each: (track) => track.attack(0.002).room(0.14, 2.15).roomlp(5400),
    master: { gain: 1.25, ceiling: -2 },
  },
  { melody, leftHand },
);
