# Walzer 0.2.0 · 机器人配乐

听感是第一优先级。先独立完成有记忆点的旋律、自然的律动、有变化和解决的乐句与平衡的混音。判断每个声部是否有音乐上的作用，音量指标仅用于排查静音、失衡和削波。音乐定稿后让动作跟随，密集乐句可只突出可见的主奏与重音。绝不能为了让机器人更好跟拍而减音、改速、丢掉切分、抹平微时差或截断尾韵。

原创时先决定作品独有的节奏重心、旋律轮廓、和声色彩和段落转折。按情境选择速度、拍感、小节数和音色，不套用范例的音符或参数。特别避免反复用中速 Dm9 电钢琴铺底、A–C–D 拨弦起句和同一套鼓点。短曲也要有发展和收束。

将完整 .music.js 写入项目，再调用 compose_music(path)。按风格从 /examples/D01_motion_generation/walzer/ 选读 melange-astra.music.js（钢琴与舞曲）、dahoam-fable.music.js（木质旋律与拨弦）、kanal-neon.music.js（合成器、琶音和动态分层）。借鉴编配，写原创动机。让动作时长覆盖完整乐句与余音，四拍一小节，秒数为 bars * 240 / bpm。乐曲默认循环。单次演奏可设 loop: false, tail: .3，尾音占用动作时间。

使用 walzerjs 的命名导入，const、简单表达式、无副作用的箭头函数和 export default song(options, tracks)。不要用浏览器 API、其他包、可变状态、循环语句、远程 samples 或文件访问。每轨一个简短有意义的名字。用 stack 叠加同一声部，保留鼓、低音、旋律等独立轨道。seed 保持固定。intensity 默认 1。

先设计乐句和重拍，再让动作回应。给主奏留频段，低音和底鼓居中，和声轻微左右展开，辅奏做问答，结尾解决和弦并留呼吸。按乐器选择 velocity、accent、humanize、数毫秒的 nudge、swing、gate、包络、滤波与空间，控制总线，避免机械地复制每小节。共用房间参数或分 bus。总线示例 master: { gain: 1, ceiling: -1.2, compressor: { threshold: -15, ratio: 2, attack: .018, release: .14 } }。有台词时少用高密度主旋律。查看返回的各轨音符数、峰值、RMS、渲染时长，静音、失真、音量失衡或音色缺失时修改重试，交付携带最新 music_id。

普通配乐、舞蹈和台词表演按实际起音与语音重音直接写 JSON 关键帧，无需运行 Python。compose_music 返回的 onsets 只展示前 96 个事件，完整时间轴默认保存到 work/music.json。seconds 是循环周期，rendered_seconds 是本次渲染的时长，包含单次播放的尾音。

仅在机器人实际演奏乐器、需要逐音符对齐时，把具体声部交给具体的手指或鼓槌。先编译，在 Python 中读取 work/music.json 得到 music 字典，再用 music['events'] 中的实际起音、时值、音高和力度驱动预备、接触和释放。将重要音节、乐句重音与手势对齐。交付前在 Python 中用 from studio_motion import check_sync 导入并调用 check_sync(motion, robot, contacts)，参照 /skills/motion/SKILL.md 的逐音符演奏章节。修改节奏或配音后重测。

本地包含全部 Walzer 内置音色，另有 gm_epiano1、gm_acoustic_guitar_nylon、gm_acoustic_guitar_steel、gm_electric_guitar_clean、gm_acoustic_bass、gm_violin、gm_cello、gm_string_ensemble_1、gm_trumpet、gm_alto_sax、gm_clarinet、gm_flute。不要使用其他外部音色。优先为真实乐器选采样，鼓用 sound("bd ~ sd ~")，定音旋律用 note("c4 e4 g4 ~").sound("grand")。以下为 Walzer 官方 API 节选。
## Notation

Experimental and subject to change (see the note at the top).

| Syntax        | Meaning                                                                    | Example                      |
| ------------- | -------------------------------------------------------------------------- | ---------------------------- |
| `a b c`       | steps share the bar (or the group around them) evenly                      | `sound("bd sd bd sd")`       |
| `~`, `-`, `.` | a rest                                                                     | `sound("bd ~ sd ~")`         |
| `[a b]`       | a group that takes one step                                                | `sound("bd [sd sd]")`        |
| `<a b>`       | one item per bar, in turn                                                  | `note("<c3 g2>")`            |
| `[a, b]`      | at the same time                                                           | `note("[c3, e3, g3]")`       |
| `[a\|b]`      | one of them, picked at random each bar                                     | `sound("[bd\|cp] sd")`       |
| `a _ _`       | `_` holds the step before it                                               | `note("c4 _ _ e4")`          |
| `a*2`, `a/2`  | twice inside its step; stretched over two rounds                           | `sound("hh*8")`, `"[a b]/2"` |
| `a@3`         | three times as long as its neighbours                                      | `note("c4@3 e4")`            |
| `a!3`         | the same step three times                                                  | `sound("bd!3 sd")`           |
| `a?`, `a?.2`  | left out at random: half the time, or with this chance                     | `sound("hh*16?.1")`          |
| `0..3`        | the steps 0 1 2 3                                                          | `degree("0..7")`             |
| `a(3,8)`      | 3 hits spread as evenly as possible over 8 steps; `(3,8,2)` starts 2 later | `sound("rim(5,16)")`         |
| `[a b c]%8`   | 8 steps a bar taken from the group, carrying on where the last bar stopped | `degree("[0 2 4]%8")`        |
| `name:2`      | variant 2 of a sound that has several files                                | `sound("bd:2 sd:1")`         |

- Brackets nest. A string holds one sequence; write the same thing with brackets when in
  doubt (`"[a b] [c d]"`).
- The numbers of a rhythm may change by bar: `"bd(<3 5>,8)"`. So may a `*` or `/` factor
  written as a group around the step: `"<hh*4 hh*8>"`.
- Note names are a letter with optional `#` or `b` and an octave: `c4` (middle C), `f#2`,
  `eb3`. Without an octave a note is in octave 3. Numbers are MIDI numbers (`60` is `c4`).
- Random choices (`?`, `|`) are fixed by the song's `seed`: the same song always plays the
  same.
- A mistake is reported with its line and the character it is about:
  `Line 4: "]" is missing.`

Hover a string in the editor to see what each bar plays.

## Parts

Four functions start a part from notation, and `stack()` joins parts:

| Function                  | Does                                                                                 |
| ------------------------- | ------------------------------------------------------------------------------------ |
| `note("c3 e3 [g3 c4]")`   | pitches by name or MIDI number; `.sound()` names what plays them                     |
| `sound("kick ~ snare ~")` | sounds by name: drums and other samples that need no pitch                           |
| `degree("0 2 4")`         | scale degrees, 0 the root; `.scale("C4:minor")` names the scale (default `C4:major`) |
| `chord("<Dm7 G7 Cmaj7>")` | chord symbols, in root position; `.voicing()` spreads them into a full voicing       |
| `stack(a, b, …)`          | several parts as one track                                                           |

A part is never changed: every method returns a new one, so a part can be kept in a constant
and used for several tracks. A note without `.sound()` plays a triangle wave. A method on a
`stack()` applies to each of its parts by itself: `.arp()` and `.struct()` read the notes of
one part, so write the notes of a chord in one string (`note("[c4, e4, g4]")`) to arpeggiate
them.

### Time

| Method                   | Does                                                                                             |
| ------------------------ | ------------------------------------------------------------------------------------------------ |
| `.fast(times)`           | fits `times` rounds of the notation into a bar                                                   |
| `.slow(times)`           | stretches one round over `times` bars                                                            |
| `.late(bars)`            | moves every note later; `.early(bars)` earlier. In a loop the notes wrap around                  |
| `.nudge(seconds)`        | moves each note by seconds: `.nudge(rand.range(0, 0.01))` loosens the timing                     |
| `.swing(amount, slices)` | cuts the bar into `slices` (4) and delays the second half of each by `amount` (0–1) of that half |
| `.during("0-8 16-24")`   | plays only in these bars (from 0, the end not included; fractions work)                          |

### Rhythm

| Method                    | Does                                                                      |
| ------------------------- | ------------------------------------------------------------------------- |
| `.struct("x ~ x x")`      | takes the rhythm from the string: each `x` plays what the part holds then |
| `.arp("0 2 1")`           | plays the notes that sound together one after the other, picked by number |
| `.mask("1 0 1 1")`        | keeps the notes that start where the string holds `1` (or `x`)            |
| `.ply(times)`             | repeats every note `times` times within its own length                    |
| `.rev()`                  | plays every bar backwards                                                 |
| `.prob(chance)`           | keeps each note with this chance (0 to 1)                                 |
| `.every(bars, part => …)` | in every `bars`-th bar, plays the changed part instead                    |
| `.off(bars, part => …)`   | adds a copy, `bars` later and changed by the function                     |
| `.superimpose(part => …)` | adds a changed copy on top                                                |

`.struct()`, `.arp()`, `.mask()`, `.ply()` and `.rev()` apply in the order written.
`.every()` counts the bars of the song: a note belongs to the bar it ends up in, also after
`.late()` or `.off()` moved it there.

### Pitch and chords

| Method                  | Does                                                                                                                                                      |
| ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `.add(amount)`          | adds to the written values: semitones for `note()` and `chord()`, degrees for `degree()`                                                                  |
| `.transpose(semitones)` | moves the finished pitch by semitones                                                                                                                     |
| `.scale("C4:minor")`    | the scale `degree()` counts in: a root with its octave, a colon, the scale's name                                                                         |
| `.note("d2")`           | sets the pitch of a part made with `sound()`, or replaces the notes written                                                                               |
| `.voicing("full")`      | voices the chords of `chord()` under an anchor note (`c5`), each near the chord before; `"full"` is the default, also without a name (**Voicings** below) |
| `.anchor("c5")`         | the note a voicing stays next to; `"<b4 d5>"` gives one per bar                                                                                           |
| `.mode("below")`        | where a voicing sits: its top `"below"` the anchor, its bottom `"above"` it, or its `"root"` there                                                        |
| `.inversion(steps)`     | moves each chord up along its own notes: `1` turns c e g into e g c, `-1` into g c e; `"<0 1>"` gives one per bar                                         |
| `.rootNotes(octave)`    | only the bass note of each chord, in this octave (2 by default)                                                                                           |

Degrees go on above and below the octave (`7` is the octave of a seven-note scale, `-1` the
note under the root).

**Scales.** The names are those of [Tonal](https://github.com/tonaljs/tonal)'s scale
dictionary (110 scales, MIT). A name may hold spaces, as in `.scale("A3:harmonic minor")`,
and can also be written as one word (`harmonicMinor`, `minorPentatonic`, `wholeTone`):

`major pentatonic`, `major`, `minor`, `major blues`, `minor blues`, `melodic minor`, `harmonic minor`, `bebop`, `diminished`, `dorian`, `lydian`, `mixolydian`, `phrygian`, `locrian`, `ionian pentatonic`, `mixolydian pentatonic`, `ritusen`, `egyptian`, `neapolitan major pentatonic`, `vietnamese 1`, `pelog`, `kumoijoshi`, `hirajoshi`, `iwato`, `in-sen`, `lydian pentatonic`, `malkos raga`, `locrian pentatonic`, `minor pentatonic`, `minor six pentatonic`, `flat three pentatonic`, `flat six pentatonic`, `scriabin`, `whole tone pentatonic`, `lydian #5p pentatonic`, `lydian dominant pentatonic`, `minor #7m pentatonic`, `super locrian pentatonic`, `minor hexatonic`, `augmented`, `piongio`, `prometheus neapolitan`, `prometheus`, `mystery #1`, `six tone symmetric`, `whole tone`, `messiaen's mode #5`, `locrian major`, `double harmonic lydian`, `altered`, `locrian #2`, `mixolydian b6`, `lydian dominant`, `lydian augmented`, `dorian b2`, `ultralocrian`, `locrian 6`, `augmented heptatonic`, `dorian #4`, `lydian diminished`, `leading whole tone`, `lydian minor`, `phrygian dominant`, `neapolitan minor`, `neapolitan major`, `harmonic major`, `double harmonic major`, `hungarian minor`, `hungarian major`, `oriental`, `flamenco`, `todi raga`, `persian`, `enigmatic`, `major augmented`, `lydian #9`, `dorian b5`, `phrygian b4`, `mixolydian b2`, `lydian augmented #2`, `locrian bb7`, `lydian augmented dominant`, `locrian #2 b4`, `altered bb3`, `lydian #6`, `mixolydian augmented`, `aeolian #4`, `locrian dominant`, `ionian #2`, `ultralocrian bb3`, `lydian #2 #6`, `ultraphrygian`, `ionian augmented #2`, `locrian bb3 bb7`, `messiaen's mode #4`, `purvi raga`, `spanish heptatonic`, `bebop minor`, `bebop major`, `bebop locrian`, `minor bebop`, `ichikosucho`, `minor six diminished`, `half-whole diminished`, `kafi raga`, `messiaen's mode #6`, `composite blues`, `messiaen's mode #3`, `messiaen's mode #7`, `chromatic`.

Other names for the same scales: `pentatonic` (`major pentatonic`), `ionian` (`major`), `aeolian` (`minor`), `blues` (`minor blues`), `whole-half diminished` (`diminished`), `dominant` (`mixolydian`), `indian` (`mixolydian pentatonic`), `chinese` (`lydian pentatonic`), `minor seven flat five pentatonic` (`locrian pentatonic`), `vietnamese 2` (`minor pentatonic`), `kumoi` (`flat three pentatonic`), `messiaen's mode #1` (`whole tone`), `arabian` (`locrian major`), `super locrian` (`altered`), `diminished whole tone` (`altered`), `pomeroy` (`altered`), `half-diminished` (`locrian #2`), `aeolian b5` (`locrian #2`), `melodic minor fifth mode` (`mixolydian b6`), `hindu` (`mixolydian b6`), `lydian b7` (`lydian dominant`), `overtone` (`lydian dominant`), `phrygian #6` (`dorian b2`), `melodic minor second mode` (`dorian b2`), `superlocrian bb7` (`ultralocrian`), `superlocrian diminished` (`ultralocrian`), `locrian natural 6` (`locrian 6`), `locrian sharp 6` (`locrian 6`), `ukrainian dorian` (`dorian #4`), `romanian minor` (`dorian #4`), `altered dorian` (`dorian #4`), `lydian b3` (`lydian diminished`), `lydian augmented #6` (`leading whole tone`), `spanish` (`phrygian dominant`), `phrygian major` (`phrygian dominant`), `freygish` (`phrygian dominant`), `spanish gypsy` (`phrygian dominant`), `balinese` (`neapolitan minor`), `gypsy` (`double harmonic major`), `byzantine` (`double harmonic major`), `gypsy major` (`double harmonic major`), `major #5` (`major augmented`), `ionian augmented` (`major augmented`), `ionian #5` (`major augmented`), `mixolydian b9` (`mixolydian b2`), `lydian #2 #5` (`lydian augmented #2`), `lydian #5 b7` (`lydian augmented dominant`), `mixolydian #4 #5` (`lydian augmented dominant`), `half-diminished b4` (`locrian #2 b4`), `semilocrian b4` (`locrian #2 b4`), `superlocrian bb3` (`altered bb3`), `mixolydian #5` (`mixolydian augmented`), `locrian natural 3` (`locrian dominant`), `major #2` (`ionian #2`), `superlocrian bb3 bb7` (`ultralocrian bb3`), `phrygian b4 bb7` (`ultraphrygian`), `ionian #2 #5` (`ionian augmented #2`), `dominant diminished` (`half-whole diminished`), `messiaen's mode #2` (`half-whole diminished`).

Chord symbols are a root and a quality, with an optional bass note after a slash (`D/F#`):
`C`, `Cm`, `C5`, `C6`, `Cm6`, `C69`, `C7`, `Cmaj7`, `Cm7`, `CmM7`, `Cdim`, `Cdim7`, `Cm7b5`,
`Caug`, `Csus2`, `Csus4`, `C7sus4`, `Cadd9`, `Cmadd9`, `C9`, `Cmaj9`, `Cm9`, `C11`, `Cm11`,
`C13`, `C7b9`, `C7#9`, `C7#11` and `C7b13`. `C3:m7` gives the root its octave. Without
`.voicing()` a chord sounds in root position from octave 3, a slash bass below it.

**Voicings.** `.voicing()` spreads the notes of each chord by the voicing rules of
[Tonal](https://github.com/tonaljs/tonal) (`@tonaljs/voicing`, MIT), so a chord part sounds
full. `.voicing("rootless")` names another voicing:

| Name         | The notes                                                                                                                                                                 | `"<Dm7 G7 Cmaj7>"`                    |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------- |
| `"full"`     | the root at the bottom by itself (between `f2` and `e3` under the default anchor), and three voices over it (one more for each note a chord has beyond four). The default | d3 c4 f4 a4, g2 b3 d4 f4, c3 b3 e4 g4 |
| `"rootless"` | four voices without the root, with the ninth or thirteenth that suits the chord, as a pianist plays over a bass                                                           | f3 a3 c4 e4, f3 a3 b3 e4, e3 g3 b3 d4 |
| `"drop2"`    | four voices in close position with the second from the top an octave lower                                                                                                | d3 a3 c4 f4, d3 g3 b3 f4, c3 g3 b3 e4 |
| `"close"`    | every note of the chord once, right under the anchor                                                                                                                      | d4 f4 a4 c5, d4 f4 g4 b4, e4 g4 b4 c5 |

- **Where.** The notes lie between the anchor (`c5` unless `.anchor()` names another note)
  and two octaves under it, but not under `c3`, where chords turn to mud; only the root of
  a `"full"` voicing goes lower, down to `f2`, so the chord is wide on every root. An anchor below
  `c4` leaves the octave under it. `.mode("above")` turns this round: from the anchor up
  to two octaves over it, but not over `c6`. `.mode("root")` plays root position from the
  anchor up, whatever the voicing.
- **Movement.** Each chord takes the voicing nearest to the chord before it, so the voices
  move by small steps. In a looping song the first chord follows the last. `"close"` does
  not look back: it always sits right at its anchor.
- **Which notes.** `"full"`, `"drop2"` and `"close"` play only the notes the symbol names,
  a triad with one of them doubled. `"rootless"` adds a ninth or a thirteenth to a seventh
  chord: write `G7b9` or `G7b13` where the plain ones do not suit the key. A triad has no
  rootless voicing and keeps its own notes. A slash bass (`D/F#`) is left to the bass part
  (`.rootNotes()`), so every part can share one progression.
- A chord that has no voicing of the name asked for, or none in the range, is voiced
  `"full"`, and failing that `"close"`.
- `.inversion(steps)` moves a chord afterwards, voiced or in root position: every voice
  goes `steps` notes of the chord up, or down for a negative number.

Which notes a voicing picks may change between versions, like the notation.

Write the progression once, as a string, and give it to every part:

<!-- prettier-ignore -->
```js
import { chord, song } from "walzerjs";

const changes = "<Dm7 G7 Cmaj7 Am7>";

const keys = chord(changes).voicing().struct("x@3 x@3 x@2").sound("keys").gain(0.06);
const bass = chord(changes).rootNotes(2).struct("x ~ ~ x ~ x ~ x").sound("bass").gain(0.15);
const arp = chord(changes).voicing().anchor("e5").arp("0 1 2 3 2 1 2 3")
  .sound("pluck").gain(0.05);

export default song({ bpm: 84, bars: 4 }, { keys, bass, arp });
```

### Dynamics

| Method                       | Does                                                                       |
| ---------------------------- | -------------------------------------------------------------------------- |
| `.accent(factor)`            | scales each note's velocity: `.accent("1 .6 .8 .6")`                       |
| `.humanize(amount)`          | varies each note's velocity at random, by up to `amount` (0 to 1) below it |
| `.duck(amount, release, by)` | dips the part whenever the kick plays ([ducking](#ducking))                |
| `.set({ name: value })`      | sets score parameters by name ([sound methods](#sound-methods))            |

## Values that change

Every setting takes a number, a notation string, a signal or (for a few) a list of numbers.
It is read when a note starts, and it always counts song bars, whatever `.fast()` and
`.slow()` do to the notes. "When a note starts" is its place in the rhythm of the part:
`.late()`, `.early()`, `.swing()` and `.nudge()` move the note afterwards and do not change
what it reads, and `.anchor()` is read where its chord starts. Notes that start together
read the same value, also from `rand` and `.prob()`: a chord stays or goes as a whole.

| Written as                            | The note gets                                               |
| ------------------------------------- | ----------------------------------------------------------- |
| `.gain(0.5)`                          | 0.5                                                         |
| `.gain("0.9 0.5")`                    | what the string holds when the note starts: one round a bar |
| `.room("<0 0.4>")`                    | 0 in even bars, 0.4 in odd ones                             |
| `.lpf(sine.slow(8).range(400, 2000))` | the signal's value at that moment                           |
| `.partials([1, 0.5, 0.25])`           | the list, for the settings that take one                    |

**Signals** move between 0 and 1, one round per bar:

| Signal       | Shape                                                               |
| ------------ | ------------------------------------------------------------------- |
| `sine`       | a sine wave, starting in the middle and rising                      |
| `saw`        | rises from 0 to 1, then starts again                                |
| `tri`        | rises over half a bar and falls back over the other half            |
| `square`     | 0 for the first half of a bar, 1 for the second                     |
| `rand`       | a new random number wherever a note starts, fixed by the `seed`     |
| `perlin`     | smooth random movement: a new level every bar, eased between them   |
| `curve([…])` | moves smoothly through the given values, one per bar; the ends hold |

| Signal method       | Does                                                              |
| ------------------- | ----------------------------------------------------------------- |
| `.range(low, high)` | scales 0…1 to low…high                                            |
| `.exp(low, high)`   | the same in equal ratios, as pitch and cutoff are heard           |
| `.slow(bars)`       | one round takes this many bars; `.fast(times)` that many a bar    |
| `.shift(bars)`      | starts this many bars later                                       |
| `.seed(key)`        | another stream of a random signal: `rand.seed(1)`, `rand.seed(2)` |
| `.map(value => …)`  | changes every value with a function                               |

<!-- prettier-ignore -->
```js
import { curve, note, perlin, rand, saw, song, sound } from "walzerjs";

// The filter opens over the eight bars; every hat sits somewhere else.
const bass = note("c2*8").sound("sawtooth").lpf(curve([300, 600, 2400]).slow(4)).gain(0.2);
const hats = sound("hh*16").pan(rand.range(0.3, 0.7)).gain(perlin.range(0.2, 0.5));
const rise = sound("white*16").hpf(saw.exp(400, 8000)).gain(0.05).during("7-8");

export default song({ bars: 8 }, { bass, hats, rise });
```

## Notation in code

The builders write notation from JavaScript values, so a part can be computed. Each returns
exactly the string it stands for and is accepted wherever a notation string is:

| Builder                     | Is                                      |
| --------------------------- | --------------------------------------- |
| `seq(a, b, …)`              | `"[a b …]"`: the items share the bar    |
| `cat(a, b, …)`              | `"<a b …>"`: one item per bar           |
| `stack(a, b, …)`            | `"[a, b, …]"`: the items together       |
| `weight(item, n)`           | `"a@n"`; also `.weight(n)` on a builder |
| `rest`                      | `"~"`, written without parentheses      |
| `euclid(hits, steps, turn)` | `"x ~ ~ x ~ ~ x ~"` for `euclid(3, 8)`  |

Items are numbers, strings, arrays (a sequence), `rest` or other builders. A builder has
`.fast(times)`, `.slow(times)` and `.weight(n)`:
`note(cat(...roots.map((root) => seq(root, root + 7).fast(2))))`.

## Sound methods

Sound methods set how each note sounds. A method with several arguments sets several
parameters in order (`.adsr(0.01, 0.2, 0.5, 0.3)`, `.lpf(800, 4)`); an argument left out is
not set. Hover any method in the editor for its range and what it does, and drag the curve it
shows.

| Group            | Methods                                                                                                                                                                                  |
| ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Source           | `.sound("sawtooth")`, `.variant(number)`, `.bank("name")`, `.unison(voices)`, `.detune(semitones)`, `.spread(amount)`, `.noise(amount)`                                                  |
| Waves            | `.pw(width, rate, sweep)`, `.pwrate(hz)`, `.pwsweep(depth)`, `.partials([…])`, `.phases([…])`                                                                                            |
| Level            | `.gain(level)` (default 0.8), `.velocity(amount)`, `.postgain(level)`, `.gate(factor)` (the note's length as a part of its step)                                                         |
| Envelope         | `.adsr(attack, decay, sustain, release)`, `.attack(seconds)`, `.decay(seconds)`, `.sustain(level)`, `.release(seconds)`, `.hold(seconds)`, `.transient(amount)`                          |
| Pitch            | `.speed(ratio)`, `.accelerate(amount)`, `.vib(hz, depth)`, `.vibmod(semitones)`, `.penv(semitones)`, `.pattack`, `.pdecay`, `.psustain`, `.prelease`, `.pcurve`, `.panchor`              |
| FM               | `.fm(amount, ratio)`, `.fmh(ratio)`, `.fmattack`, `.fmdecay`, `.fmsustain`, `.fmrelease`, `.fmenv("exp")`, `.fmwave("sine")`                                                             |
| Low-pass         | `.lpf(hz, resonance, envelope)`, `.lpq(resonance)`, `.lpenv(octaves)`, `.lpattack`, `.lpdecay`, `.lpsustain`, `.lprelease`, `.lprate(hz)`, `.lpsync(rounds)`, `.lpdepth(depth)`          |
| High-pass        | `.hpf(hz, resonance, envelope)`, `.hpq(resonance)`, `.hpenv(octaves)`, `.hpattack`, `.hpdecay`, `.hpsustain`, `.hprelease`                                                               |
| Band-pass        | `.bpf(hz, narrowness, envelope)`, `.bpq(narrowness)`, `.bpenv(octaves)`, `.bpattack`, `.bpdecay`, `.bpsustain`, `.bprelease`                                                             |
| Filter character | `.ftype("ladder")`, `.drive(amount)`, `.fanchor(amount)`, `.vowel("a")`, `.djf(amount)`                                                                                                  |
| Shaping          | `.shape(amount, level)`, `.distort(amount, level, "curve")`, `.crush(bits)`, `.coarse(factor)`, `.triode(amount)`, `.krush(amount)`, `.kcutoff(hz)`                                      |
| Modulation       | `.tremolo(hz, depth, skew, phase)`, `.tremolosync(rounds)`, `.tremolodepth(depth)`, `.phaser(hz, depth, center, sweep)`, `.phaserdepth`, `.phasercenter`, `.phasersweep`, `.chorus(mix)` |
| Samples          | `.begin(position)`, `.end(position)`, `.loop(1)`, `.loopBegin(position)`, `.loopEnd(position)`, `.cut(group)`                                                                            |
| Space            | `.pan(position)` (0 left, 1 right), `.bus(number)`, `.dry(level)`                                                                                                                        |
| Delay            | `.delay(send, time, feedback)`, `.delaytime(seconds)`, `.delayfeedback(amount)`, `.delaysync(bars)`                                                                                      |
| Reverb           | `.room(send, size)`, `.roomsize(size)`, `.roomfade(seconds)`, `.roomlp(hz)`, `.roomdim(hz)`, `.roompredelay(seconds)`                                                                    |

Delay and reverb belong to a **bus**: the tracks on one bus share one delay line and one
room, so give them the same `.roomsize()`, or put a track with another room on its own
`.bus(2)`. `song({ each: (track) => track.roomsize(3) }, …)` gives every track one hall.

The engine reads more parameters than have a method. `.set({ squiz: 2, sound: "hh", variant:
3 })` sets any of them by name; a name the compiler does not know warns. Parameter names
are whole words: there are no one-letter names.

## Sounds

Bundled with Walzer, so they play offline and can ship in apps and games:

| Sounds                                                                                                                     | What they are                                    | License   |
| -------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------ | --------- |
| `sine`, `triangle`, `sawtooth`, `square`, `pulse`, `supersaw`, `user`, `white`, `pink`, `brown`, `z_*`                     | synthesizers                                     | MIT       |
| `keys`, `bell`, `bass`, `sub`, `lead`, `pluck`, `pad`, `kickSynth`, `snareSynth`, `hatSynth`, `clap`                       | Walzer's synth presets: a wave with its envelope | MIT       |
| `bd`, `sd`, `hh`, `oh`, `cp`, `rim`, `cr`, `rd`, `lt`, `mt`, `ht`, `cb`, `sh`, `tb`, `misc`, `pulseKick`                   | the default drum kit (uzu-drumkit), `bd:3` etc.  | Unlicense |
| `kick`, `kick808`, `kickSoft`, `snare`, `snareSoft`, `snareElectronic`, `hat`, `openhat`, `crash`, `tom`, `snap`, `swoosh` | drum and transition recordings (Sonic Pi)        | CC0       |
| `grand` (also `piano`), `tubularBells`, `timpani`, `timpaniRoll`, `gong`, `cymbalSwell`, `bassDrum`                        | a Kawai grand and orchestral percussion (VCSL)   | CC0       |
| `vibraphone`, `harp`, `marimba`, `kalimba_tanzania`                                                                        | tuned percussion and a concert harp (VCSL)       | CC0       |
| `voxAh`, `voxOh`, `voxEh`, `voxOo`                                                                                         | one singer's held syllables, tuned to the note   | CC0       |
| `warmPad`, `brassChord`, `brassLead`                                                                                       | FluidR3 soundfont instruments                    | MIT       |
| `kalimba`, `glass`, `shaker`, `rimclick`                                                                                   | made for Walzer                                  | MIT       |
## The song

`song(options, tracks)`, once per file, is what the module exports:

| Option      | Meaning                                                                   |
| ----------- | ------------------------------------------------------------------------- |
| `title`     | shown in the editor and stored in the score                               |
| `bpm`       | beats per minute, four beats per bar (120 by default; 20 to 999)          |
| `bars`      | length of the loop in bars (8 by default; up to 1024)                     |
| `seed`      | fixes every random choice (1 by default)                                  |
| `loop`      | `false` plays the song once and then `tail` seconds (0–15) of ringing out |
| `polyphony` | the most voices that sound at once (1 to 256)                             |
| `each`      | a function every track goes through: `(track) => track.roomsize(3)`       |
| `master`    | the output stage, below                                                   |

`master` takes `gain` (default 1, up to 4), `dc` (a high-pass at 5 Hz, 0 turns it off),
`limiter` (`"soft"`, `"hard"` or `"none"`), `ceiling` (dBFS) and an optional `compressor`
with `threshold`, `ratio`, `knee`, `attack`, `release` and `makeup`. For a plain
output without that processing, use `master: { gain: 1, dc: 0, limiter: "none" }`.

### Intensity

A game or app sets an intensity from 0 to 1 while the song plays. In `song()`, a number
groups the tracks that join once the intensity reaches it; tracks written directly always
play. Layers stay in time while silent and fade in and out smoothly.

<!-- prettier-ignore -->
```js
import { chord, degree, song, sound } from "walzerjs";

const pad = chord("<Em7 Cmaj7>").voicing().sound("pad").gain(0.03);
const kick = sound("bd ~ bd ~");
const snare = sound("~ sd ~ [sd sd]").gain(0.5);
const lead = degree("7 [9 11] 12 ~").scale("E4:minor").sound("lead").gain(0.05);

export default song(
  { title: "Encounter", bpm: 132, bars: 4 },
  { pad, 0.35: { kick, snare }, 0.75: { lead } },
);
```

### Sections

`.during("0-8 16-24")` plays a track only in those bars of the loop (counted from 0, end
excluded; fractions work). The track keeps counting bars across the gaps, so its `<…>`
items stay aligned to song bars, and notes and echoes ring through a break. Several tracks
can share windows through a constant: `const groove = "2-8 10-16"`. A later `.during()`
replaces an earlier one. For a section that plays something else, write another part with
its own `.during()` and `stack()` the two.

### Ducking

`.duck(amount, release, by)` dips a track under the kick drums (`bd`, `kick…`, or a track
named `kick`), for the pumping of house and trance bass and pads: `.duck(0.5, 0.2)` lowers
it by half and recovers over 0.2 seconds. `by` names another track to duck under.
