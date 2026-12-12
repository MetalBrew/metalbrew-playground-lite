import math
import re
from difflib import SequenceMatcher

import dizione
from parlando import markup
from parlando.text import PHONE_SET, SYMBOLS, UNK, tokenize

PHONES = PHONE_SET | {UNK}
TAGS = {
    "emph",
    "em",
    "strong",
    "emphasis",
    "pitch",
    "length",
    "loud",
    "volume",
    "rate",
    "long",
    "stretch",
    "breathy",
    "tilt",
    "whisper",
    "glide",
    "prosody",
    "pause",
    "break",
}


def prepare(text, config):
    stack = []
    cursor = 0
    for match in markup._TAG.finditer(text):
        closing, name, _, single = match.groups()
        name = name.lower()
        if re.search(r"[<>]", text[cursor : match.start()]) or name not in TAGS:
            raise ValueError("台词包含无效的 Parlando 标签")
        cursor = match.end()
        if name in ("pause", "break") and single and not closing:
            continue
        if closing and stack and name == stack[-1] and not single:
            stack.pop()
        elif not (closing or single or name in ("pause", "break")):
            stack.append(name)
        else:
            raise ValueError(f"台词标签未正确配对：{name}")
    if stack or re.search(r"[<>]", text[cursor:]):
        raise ValueError("台词标签未闭合")
    words, attributes, _ = markup.parse(text)
    if not words or not re.search(r"[A-Za-z]", " ".join(words)):
        raise ValueError("请输入英文台词")
    result = markup.utterances(
        text,
        dizione.pieces,
        tokenize,
        SYMBOLS,
        PHONES,
        min(220, config["max_tokens"] - 12),
        sample_rate=config["sample_rate"],
        hop=config["hop"],
        energy_scale=config["expressive"]["energy_scale"],
        tilt_scale=config["expressive"]["tilt_scale"],
    )
    if not result:
        raise ValueError("台词没有可发音的词")
    for segment in result:
        timed = segment["duration_scale"]
        pauses = segment["pauses"]
        controls = [*timed, *pauses]
        for name in ("word_offsets", "voice_quality", "glides", "curves"):
            controls.extend(v for row in segment[name] for v in row)
        if (
            any(not math.isfinite(v) or abs(v) > 600 for v in controls)
            or max(timed) > 8
            or sum(max(0, v) for v in pauses)
            > config["sample_rate"] / config["hop"] * 6
        ):
            raise ValueError("局部语气或停顿幅度过大，请减少叠加或把台词拆成多句")
    display = []
    for word, state in zip(words, attributes):
        parts = state.parts if isinstance(state, markup.Parts) else [(word, state)]
        display.append(
            [
                {
                    "text": letters,
                    "prosody": {
                        name: value
                        for name, value in attrs
                        if value != dict(markup.NEUTRAL)[name]
                    },
                }
                for letters, attrs in parts
            ]
        )
    if sum(len(part["words"]) for part in result) != len(display):
        raise ValueError("台词中的标点不能独立成行")
    return {"utterances": result, "display": display}


def align(words, symbols, durations, hop):
    runs = []
    previous_phone = False
    for index, symbol in enumerate(symbols):
        phone = symbol in PHONES
        if phone:
            if not previous_phone:
                runs.append([])
            runs[-1].append(index)
        previous_phone = phone
    expected = []
    for word in words:
        segments = [
            spoken
            for mark, value in dizione.pieces(word)
            if not mark
            for spoken in value
        ]
        expected.append(segments)
    groups = [[] for _ in words]
    if sum(map(len, expected)) == len(runs):
        position = 0
        for indices, segments in zip(groups, expected):
            for run in runs[position : position + len(segments)]:
                indices.extend(run)
            position += len(segments)
    else:
        original = [
            (phone, w)
            for w, segments in enumerate(expected)
            for segment in segments
            for phone, _ in segment
        ]
        actual = [i for run in runs for i in run]
        match = SequenceMatcher(
            None,
            [phone for phone, _ in original],
            [symbols[i] for i in actual],
            autojunk=False,
        )
        owner = next((i for i, segments in enumerate(expected) if segments), 0)
        for tag, a, b, start, end in match.get_opcodes():
            for j in range(start, end):
                if tag in ("equal", "replace") and b > a:
                    owner = original[
                        min(b - 1, a + (j - start) * (b - a) // (end - start))
                    ][1]
                groups[owner].append(actual[j])
    edges = [0]
    for frames in durations:
        edges.append(edges[-1] + frames * hop)
    cursor = 0
    timing = []
    for word, indices in zip(words, groups):
        syllables = markup.letter_syllables(word)
        if indices:
            owners = (
                markup.syllable_parts(
                    [(part, None) for part in syllables], [symbols[i] for i in indices]
                )
                if len(syllables) > 1
                else [0] * len(indices)
            )
            groups_by_syllable = [
                [i for i, owner in zip(indices, owners) if owner == n]
                for n in range(len(syllables))
            ]
            cursor = edges[indices[0]]
        else:
            groups_by_syllable = [[] for _ in syllables]
        start = cursor
        axis = []
        for part, phones in zip(syllables, groups_by_syllable):
            left = edges[phones[0]] if phones else cursor
            cursor = edges[phones[-1] + 1] if phones else cursor
            axis.append({"text": part, "startSample": left, "endSample": cursor})
        timing.append({"startSample": start, "endSample": cursor, "syllables": axis})
    return timing


def postprocess(symbols, durations, config, style):
    return {
        "quiet": markup.quiet_gains(
            symbols, durations, PHONES, config["hop"], config["sample_rate"]
        ),
        "gain": markup.output_gain(style),
        "limit": markup.LIMIT,
    }
