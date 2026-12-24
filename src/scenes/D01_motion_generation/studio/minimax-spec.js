import { msg } from '../../../locales/index.js';

export const minimaxModel = 'speech-2.8-hd';
const emotions = ['happy', 'sad', 'angry', 'fearful', 'disgusted', 'surprised', 'calm', 'fluent'];
const effects = ['spacious_echo', 'auditorium_echo', 'lofi_telephone', 'robotic'];
const languages =
  'auto Chinese Chinese,Yue English Arabic Russian Spanish French Portuguese German Turkish Dutch Ukrainian Vietnamese Indonesian Japanese Italian Korean Thai Polish Romanian Greek Czech Finnish Hindi Bulgarian Danish Hebrew Malay Persian Slovak Swedish Croatian Filipino Hungarian Norwegian Slovenian Catalan Nynorsk Tamil Afrikaans'.split(
    ' ',
  );
const voiceId = { type: 'string', minLength: 1 };
const modifier = { type: 'integer', minimum: -100, maximum: 100 };
const timing = { type: 'number', minimum: 0, exclusiveMaximum: 120 };
const properties = {
  text: {
    type: 'string',
    minLength: 1,
    maxLength: 300,
    description:
      'Spoken text, inline pronunciation, (chuckle) etc. and <#0.35#> pauses. See /skills/speech.md.',
  },
  start: { ...timing, description: 'Absolute start in seconds. Omit to follow the previous audio.' },
  gap: { ...timing, description: 'Seconds after previous audio. Mutually exclusive with start.' },
  voice: { ...voiceId, description: 'MiniMax voice_id. Omit when mixing voices.' },
  language_boost: { type: 'string', enum: languages },
  emotion: { type: 'string', enum: emotions },
  speed: { type: 'number', minimum: 0.5, maximum: 2 },
  pitch: { type: 'integer', minimum: -12, maximum: 12 },
  vol: { type: 'number', exclusiveMinimum: 0, maximum: 10 },
  tone: {
    type: 'array',
    items: { type: 'string', pattern: '^.+/.+$' },
    description: 'Pronunciation dictionary entries, original/replacement.',
  },
  text_normalization_mode: { type: 'string', enum: ['basic', 'quality'] },
  timbre_weights: {
    type: 'array',
    minItems: 1,
    maxItems: 4,
    items: {
      type: 'object',
      additionalProperties: false,
      required: ['voice_id', 'weight'],
      properties: { voice_id: voiceId, weight: { type: 'integer', minimum: 1, maximum: 100 } },
    },
  },
  voice_modify: {
    type: 'object',
    additionalProperties: false,
    properties: {
      pitch: modifier,
      intensity: modifier,
      timbre: modifier,
      sound_effects: { type: 'string', enum: effects },
    },
  },
};

export const minimaxLines = {
  type: 'array',
  minItems: 1,
  maxItems: 16,
  items: { type: 'object', additionalProperties: false, required: ['text'], properties },
};

function matches(rule, value) {
  if (rule.enum) return rule.enum.includes(value);
  if (rule.type === 'object') {
    return (
      value &&
      typeof value === 'object' &&
      !Array.isArray(value) &&
      (rule.required ?? []).every((key) => Object.hasOwn(value, key)) &&
      Object.entries(value).every(
        ([key, item]) => Object.hasOwn(rule.properties, key) && matches(rule.properties[key], item),
      )
    );
  }
  if (rule.type === 'array') {
    return (
      Array.isArray(value) &&
      value.length >= (rule.minItems ?? 0) &&
      value.length <= (rule.maxItems ?? Infinity) &&
      value.every((item) => matches(rule.items, item))
    );
  }
  if (rule.type === 'string') {
    return (
      typeof value === 'string' &&
      value.trim().length >= (rule.minLength ?? 0) &&
      value.length <= (rule.maxLength ?? Infinity) &&
      (!rule.pattern || new RegExp(rule.pattern).test(value))
    );
  }
  return (
    Number.isFinite(value) &&
    (rule.type !== 'integer' || Number.isInteger(value)) &&
    value >= (rule.minimum ?? -Infinity) &&
    value <= (rule.maximum ?? Infinity) &&
    value > (rule.exclusiveMinimum ?? -Infinity) &&
    value < (rule.exclusiveMaximum ?? Infinity)
  );
}

function defaultVoice(text, language) {
  if (language === 'Chinese,Yue') return 'Cantonese_GentleLady';
  if (language === 'Japanese' || /[\p{Script=Katakana}\p{Script=Hiragana}]/u.test(text))
    return 'Japanese_Whisper_Belle';
  if (language === 'Chinese' || /\p{Script=Han}/u.test(text)) return 'Chinese (Mandarin)_Lyrical_Voice';
  return 'English_Graceful_Lady';
}

export function normalizeMinimax(lines) {
  if (!Array.isArray(lines) || !lines.length || lines.length > minimaxLines.maxItems)
    throw new Error(msg.speech.count);
  let earliest = 0;
  return lines.map((line, index) => {
    const invalid = (field) => {
      throw new Error(msg.speech.invalidControl(index + 1, field));
    };
    if (!line?.text) invalid('text');
    for (const [key, value] of Object.entries(line)) {
      if (!Object.hasOwn(properties, key) || !matches(properties[key], value)) invalid(key);
    }
    const { start, gap, voice, timbre_weights } = line;
    if (start !== undefined && (gap !== undefined || (index && start <= earliest))) invalid('start / gap');
    earliest = start ?? earliest + (gap ?? 0);
    if (earliest >= 120) throw new Error(msg.speech.tooLong);
    if (voice && timbre_weights) invalid('timbre_weights');
    const text = line.text.trim();
    const parts = text.split(/<#(\d{1,2}(?:\.\d{1,2})?)#>/);
    if (parts.some((part, i) => (i % 2 ? Number(part) < 0.01 : !part.trim() || /[<>]/.test(part))))
      invalid('<#0.35#>');
    const spec = { ...line, text };
    if (!timbre_weights) spec.voice = voice?.trim() ?? defaultVoice(text, line.language_boost);
    return spec;
  });
}
