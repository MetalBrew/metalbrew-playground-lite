import { song, sound, stack, rand } from 'walzerjs';

const kick = sound('<[bd ~ ~ ~ bd bd ~ ~] [bd ~ ~ bd bd ~ ~ ~] [bd ~ ~ ~ bd ~ ~ bd] [bd ~ ~ ~ bd ~ bd ~]>')
  .gain(0.82)
  .accent(
    '<[1 .8 .8 .8 .96 .76 .8 .8] [1 .8 .8 .78 .98 .8 .8 .8] [1 .8 .8 .8 .94 .8 .8 .79] [1 .8 .8 .8 .92 .8 1 .8]>',
  )
  .humanize(0.035)
  .hpf(30)
  .lpf(7800)
  .pan(0.5)
  .room(0.035, 1.4);

const snare = sound('<[~ ~ sd ~ ~ ~ sd ~] [~ ~ sd ~ ~ ~ sd sd] [~ ~ sd ~ ~ ~ sd ~] [~ ~ sd ~ sd sd sd ~]>')
  .gain(0.68)
  .accent(
    '<[.8 .8 .96 .8 .8 .8 1 .8] [.8 .8 .95 .8 .8 .8 1 .72] [.8 .8 1 .8 .8 .8 .96 .8] [.8 .8 .97 .8 .81 .89 1 .8]>',
  )
  .humanize(0.045)
  .nudge(rand.range(0.002, 0.006))
  .hpf(95)
  .lpf(12500)
  .pan(0.485)
  .room(0.13, 1.4);

const ghosts = stack(
  sound(
    '<[~ ~ ~ snareSoft ~ ~ ~ snareSoft ~ ~ ~ snareSoft ~ ~ ~ ~] [~ ~ snareSoft ~ ~ ~ ~ ~ ~ snareSoft ~ snareSoft ~ ~ ~ ~] [~ snareSoft ~ snareSoft ~ ~ ~ ~ ~ ~ snareSoft snareSoft ~ ~ ~ ~] [~ ~ ~ snareSoft ~ ~ ~ snareSoft ~ ~ ~ ~ ~ ~ ~ ~]>',
  )
    .gain(0.18)
    .accent('0.64 0.83 0.72 1')
    .humanize(0.19)
    .nudge(rand.range(0.003, 0.009)),
  sound('~ ~ ~ ~ ~ ~ ~ [snareSoft snareSoft]').during('1-2').gain(0.145).accent('0.65 0.9').nudge(0.006),
  sound('~ ~ ~ ~ [~ snareSoft] [~ snareSoft] ~ ~')
    .during('3-4')
    .gain(0.255)
    .accent('0.6 0.7 0.86 1')
    .nudge(0.004),
)
  .hpf(145)
  .lpf(7600)
  .pan(0.47)
  .room(0.105, 1.4);

const hats = stack(
  sound('<[hh hh ~ hh hh hh ~ ~] [hh hh ~ hh hh hh ~ ~] [hh hh ~ hh hh hh ~ hh] [hh hh ~ hh ~ ~ hh ~]>')
    .gain(0.245)
    .accent(
      '<[1 .61 .7 .73 .91 .58 .7 .72] [.96 .62 .7 .76 1 .58 .7 .7] [1 .59 .7 .74 .94 .63 .7 .81] [.94 .62 .7 .8 .7 .7 1 .7]>',
    )
    .humanize(0.095)
    .nudge(rand.range(0.001, 0.005))
    .gate(0.72),
  sound('~ ~ ~ ~ ~ ~ ~ oh').during('0-1').gain(0.205).gate(0.75).release(0.065),
)
  .hpf(420)
  .cut(1)
  .lpf(13800)
  .pan(0.365)
  .room(0.065, 1.4);

const toms = stack(
  sound(
    '<[~ ~ ~ [~ ht] ~ ~ ~ ~] [~ ~ ~ ~ ~ [~ mt] ~ ~] [~ ~ ~ [~ ht] ~ [~ mt] ~ lt] [~ ~ ~ [ht mt] ht mt lt ~]>',
  )
    .gain(0.46)
    .accent(
      '<[.7 .7 .7 .65 .7 .7 .7 .7] [.7 .7 .7 .7 .7 .71 .7 .7] [.7 .7 .7 .72 .7 .78 .7 .85] [.7 .7 .7 .76 .82 .9 1 .7]>',
    )
    .pan('<0.39 0.55 [0.4 0.4 0.4 0.39 0.5 0.55 0.6 0.67] [0.4 0.4 0.4 0.46 0.4 0.55 0.67 0.5]>'),
  sound('~ ~ ~ ~ [~ mt] [~ lt] ~ ~').during('3-4').gain(0.315).accent('0.7 0.7 0.92 1').pan(0.615),
)
  .humanize(0.065)
  .nudge(rand.range(0.001, 0.005))
  .hpf(48)
  .lpf(8500)
  .room(0.145, 1.4);

const cymbals = stack(
  sound('rd ~ ~ ~ rd ~ ~ ~').during('2-3').gain(0.19).accent('1 .7 .82 .7').pan(0.635),
  sound('~ ~ ~ ~ ~ ~ cr ~').during('3-4').gain(0.32).pan(0.57).release(0.65),
)
  .hpf(350)
  .lpf(14800)
  .room(0.17, 1.4);

export default song(
  {
    title: '鼓点接力',
    bpm: 100,
    bars: 4,
    loop: true,
    seed: 2716,
    polyphony: 32,
    each: (track) => track.roomfade(0.58).roompredelay(0.012).roomlp(7200),
    master: {
      gain: 1,
      ceiling: -1.2,
      compressor: {
        threshold: -14,
        ratio: 2,
        attack: 0.032,
        release: 0.13,
      },
    },
  },
  { kick, snare, ghosts, hats, toms, cymbals },
);
