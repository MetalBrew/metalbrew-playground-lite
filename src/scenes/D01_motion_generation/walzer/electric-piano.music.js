import { note, song, stack } from 'walzerjs';

const piano = (part) => part.sound('grand').attack(0.002).release(0.32).room(0.15, 2.2);

const melody = piano(note(`
  <[e5 e5 f5 g5] [g5 f5 e5 d5] [c5 c5 d5 e5] [e5 _ _ d5 d5 _ _ _]
   [e5 e5 f5 g5] [g5 f5 e5 d5] [c5 c5 d5 e5] [d5 _ _ c5 c5 _ _ _]>
`))
  .velocity('<[.77 .7 .78 .87] [.84 .73 .69 .63] [.72 .64 .73 .81] [.8 .65 .71] [.88 .79 .86 .97] [.93 .84 .77 .7] [.81 .72 .79 .85] [.86 .67 .81]>')
  .nudge('.213 .208 .217 .21')
  .gate('<.72 .72 .72 [.76 .76 .76 .46 .82 .82 .82 .82] .72 .72 .72 [.76 .76 .76 .46 .82 .82 .82 .82]>')
  .pan(0.56)
  .gain(0.82);

const leftHand = piano(stack(
  note(`<[ [c3,e3,g3] [g2,b2,d3] ] [ [c3,e3,g3] [g2,b2,d3] ]
         [ [a2,c3,e3] [c3,e3,g3] ] [ [c3,e3,g3] [g2,b2,d3] ]>`).during('0-4'),
  note(`<[ [c3,e3,g3] [g2,b2,d3] ] [ [c3,e3,g3] [g2,b2,d3] ]
         [ [a2,c3,e3] [f2,a2,c3] ] [ [g2,b2,d3] [c3,e3,g3] ]>`).during('4-8'),
))
  .velocity('<.59 .52 .56 .49 .69 .62 .66 .71>')
  .nudge(0.2)
  .gate(0.79)
  .pan(0.44)
  .gain(0.44);

export default song(
  {
    title: 'Beethoven · Ode to Joy',
    bpm: 120,
    bars: 8,
    loop: false,
    tail: 0.8,
    master: { gain: 1.45, ceiling: -1.2 },
  },
  { melody, leftHand },
);
