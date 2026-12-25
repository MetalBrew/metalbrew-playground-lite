import { note, song, stack } from 'walzerjs';

const nylon = (part) => part.sound('gm_acoustic_guitar_nylon').attack(0.001).room(0.105, 1.55);

const melody = nylon(note(`
  <[b4 b4 b4] [b4 a4 g4] [g4 f#4 e4] [e4 g4 b4]
   [e5 e5 e5] [e5 d5 c5] [b4 a4 f#4] [e4 _ _]>
`))
  .velocity('<[.77 .69 .73] [.81 .74 .68] [.73 .65 .6] [.68 .76 .84] [.97 .84 .89] [.94 .82 .79] [.81 .74 .67] .84>')
  .nudge('.212 .205 .216')
  .gate('<.96 .73 .72 .72 .96 .73 .72 .84>')
  .release(0.12)
  .gain(0.76);

const arpeggio = nylon(stack(
  note('~ b3 g3 ~ b3 g3 ~ b3 g3').during('0-7'),
  note('~ b3 g3 ~ ~ ~ ~ ~ ~').during('7-8'),
))
  .velocity('.48 .53 .44 .45 .46 .39 .49 .51 .42')
  .nudge('.204 .209 .202')
  .gate(2.35)
  .release(0.22)
  .gain(0.46);

const bass = nylon(note('<e2 e2 e2 e2 e2 a2 d3 e2>'))
  .velocity('<.78 .66 .63 .73 .9 .76 .8 .83>')
  .nudge(0.2)
  .gate(0.83)
  .release(0.22)
  .gain(0.55);

export default song(
  {
    title: 'Romance Anónimo',
    bpm: 120,
    bars: 8,
    loop: false,
    tail: 0.6,
    master: { gain: 1.65, ceiling: -1.2 },
  },
  { melody, arpeggio, bass },
);
