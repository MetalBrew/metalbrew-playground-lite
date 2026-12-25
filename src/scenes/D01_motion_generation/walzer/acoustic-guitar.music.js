import { note, song } from 'walzerjs';

const string = (notes, down, up, gain) => note(notes)
  .sound('gm_acoustic_guitar_nylon')
  .velocity('<[.83 .56 .69] [.87 .61 .73] [.78 .53 .68] [.73 .62 .87] [.99 .69 .84] [.92 .64 .79] [.87 .58 .72] .9>')
  .nudge(`${down} ${up} ${down}`)
  .gate('<.81 .56 .55 .55 .81 .55 .55 .83>')
  .attack(0.001)
  .release(0.14)
  .room(0.105, 1.55)
  .gain(gain);

const highE = string(`
  <[b4 b4 b4] [b4 a4 g4] [g4 f#4 e4] [e4 g4 b4]
   [e5 e5 e5] [e5 d5 c5] [b4 a4 f#4] [e4 _ _]>
`, 0.30, 0.22, 0.81);
const B = string(`
  <[g4 g4 g4] [g4 e4 b3] [b3 b3 b3] [b3 b3 g4]
   [b4 b4 b4] [b4 a4 g4] [g4 e4 b3] [b3 _ _]>
`, 0.28, 0.24, 0.38);
const G = string(`
  <[e4 e4 e4] [e4 c4 g3] [g3 a3 g3] [g3 g3 e4]
   [g4 g4 g4] [g4 f#4 e4] [e4 c4 a3] [g3 _ _]>
`, 0.26, 0.26, 0.39);
const D = string(`
  <[b3 b3 b3] [b3 a3 d3] [d3 d#3 e3] [e3 d3 b3]
   [e4 e4 e4] [e4 d3 c4] [b3 a3 d#3] [e3 _ _]>
`, 0.24, 0.28, 0.46);
const A = string(`
  <[e3 ~ e3] [e3 ~ b2] [b2 ~ b2] [b2 ~ e3]
   [~ ~ ~] [~ ~ ~] [e3 ~ b2] [b2 _ _]>
`, 0.22, 0.3, 0.43);

export default song(
  {
    title: 'Romance Anónimo · Strummed',
    bpm: 120,
    bars: 8,
    loop: false,
    tail: 0.6,
    master: { gain: 1.65, ceiling: -1.2 },
  },
  { A, D, G, B, highE },
);
