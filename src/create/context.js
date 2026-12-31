import { recentObservations, visualTokens } from './media.js';
import { z } from 'zod/mini';
import { nativeWindow } from '../authoring/model-compaction.js';
import { contextBudget, tokenCount } from '../authoring/reasoning.js';

const encoder = new TextEncoder();
const bytes = (s) => encoder.encode(s).length;
const count = (s) => Math.ceil((s.length + (s.match(/[^\x00-\x7f]/g)?.length || 0) * 2) / 3);
const measured = new WeakMap();

function cost(message) {
  if (measured.has(message)) return measured.get(message);
  const native = nativeWindow(message);
  const result = { text: 0, tools: 0, visual: 0, images: 0, bytes: 0, protocolBytes: 0, native: 0 };
  if (native) {
    result.native = native.tokens;
    result.images = native.images;
    result.bytes = native.bytes;
  } else {
    result.text = 4;
    const parts = typeof message.content === 'string' ? [{ text: message.content }] : message.content;
    for (const p of parts) {
      if (p.providerOptions) result.protocolBytes += bytes(JSON.stringify(p.providerOptions));
      if (p.type === 'reasoning') {
        result.protocolBytes += bytes(p.text ?? '');
      } else if (p.type === 'file' || p.type === 'image') {
        result.visual += visualTokens(p);
        if (!p.mediaType?.startsWith('video/')) result.images++;
        const data = p.data ?? p.image;
        result.bytes += typeof data === 'string' ? data.length : 4 * Math.ceil((data?.byteLength ?? 0) / 3);
      } else if (p.type === 'tool-call' || p.type === 'tool-result') {
        const value = JSON.stringify([p.toolName, p.toolCallId, p.input ?? p.output]);
        result.tools += count(value);
        result.bytes += bytes(value);
      } else if (p.text) {
        result.text += count(p.text);
        result.bytes += bytes(p.text);
      }
    }
    result.bytes += result.protocolBytes;
  }
  result.total = result.text + result.visual + result.tools + result.native;
  measured.set(message, result);
  return result;
}

export function estimate(messages) {
  return messages.reduce((sum, m) => sum + cost(m).total, 0);
}

// Only use provider attribution when all multipart rows line up with the request.
// Opaque or incremental windows may return only a subset of rows.
function learnImages(prices, messages, attribution) {
  if (!attribution || nativeWindow(messages[0])) return;
  const rows = Object.values(attribution).filter((row) => row?.content?.length > 1 && row.input_tokens > 0);
  const groups = messages.filter(
    (m) => m.role === 'user' && Array.isArray(m.content) && m.content.length > 1,
  );
  if (groups.length !== rows.length || groups.some((m, i) => m.content.length !== rows[i].content.length))
    return;
  groups.forEach((m, i) =>
    m.content.forEach((part, j) => {
      const tokens = rows[i].content[j]?.input_tokens;
      if (
        part.mediaType?.startsWith('image/') &&
        part.width &&
        part.height &&
        Number.isSafeInteger(tokens) &&
        tokens > 0
      )
        prices.set(part.width + 'x' + part.height, tokens);
    }),
  );
}

export function contextMeter(config, item, previous, rua = false) {
  const meta = config.metadata ?? {};
  const prices = (item.imageCosts = new Map(previous?.imageCosts));
  const visualCost = (part) => prices.get(part.width + 'x' + part.height) ?? visualTokens(part);
  const limits = contextBudget(config, meta, rua);
  const { context, threshold, hard = threshold } = limits;
  const soft = limits.soft ?? Math.min(Math.floor(context * 0.7), Math.floor(threshold * 0.85));
  let baseline = previous?.calibration,
    overhead,
    prefix,
    prefixBytes;
  function configure(instructions, tools) {
    const schemas = Object.entries(tools).map(([name, t]) => ({
      name,
      description: t.description,
      strict: t.strict,
      parameters: z.toJSONSchema(t.inputSchema, { io: 'input' }),
    }));
    const schema = JSON.stringify(schemas);
    const signature = JSON.stringify([instructions, schema]);
    if (prefix === signature) return false;
    prefix = signature;
    overhead = count(instructions) + count(schema);
    prefixBytes = bytes(instructions) + bytes(schema);
    if (baseline?.prefix !== prefix) reset();
    item.debug?.record('context.budget', {
      ...limits,
      soft,
      overhead,
      budget: hard - overhead,
      tools: Object.keys(tools),
      schemaBytes: bytes(schema),
    });
    return true;
  }
  function reset() {
    baseline = item.calibration = undefined;
  }
  function visualAdjustment(m) {
    let adjustment = 0;
    if (prices.size && cost(m).images && Array.isArray(m.content)) {
      for (const p of m.content)
        if (p.mediaType?.startsWith('image/')) adjustment += visualCost(p) - visualTokens(p);
    }
    return adjustment;
  }
  // Image-only eviction changes the wire prefix, but the last measured input
  // still calibrates the unchanged text, tools and provider overhead.
  function retire(before, after) {
    if (!baseline || !after.length || before[baseline.length - 1] !== baseline.last) return reset();
    const size = (sum, m) => sum + cost(m).total + visualAdjustment(m);
    const delta = after.reduce(size, 0) - before.slice(0, baseline.length).reduce(size, 0);
    const used = baseline.used + delta;
    if (used <= overhead) return reset();
    baseline = item.calibration = { ...baseline, used, length: after.length, last: after.at(-1) };
  }
  function measure(messages) {
    const parts = {
      text: 0,
      tools: 0,
      visual: 0,
      native: 0,
      images: 0,
      bytes: prefixBytes,
      protocolBytes: 0,
    };
    const valid = baseline && messages[baseline.length - 1] === baseline.last;
    let added = 0;
    for (const [index, m] of messages.entries()) {
      const c = cost(m);
      for (const key in parts) parts[key] += c[key];
      const adjustment = visualAdjustment(m);
      parts.visual += adjustment;
      if (valid && index >= baseline.length) added += c.total + adjustment;
    }
    const local = overhead + parts.text + parts.tools + parts.visual + parts.native;
    const used = valid ? baseline.used + added : local;
    item.contextUsage = { used, capacity: context, threshold, lastInput: baseline?.input };
    const oversized =
      parts.images > (Number(meta.max_images) > 0 ? Number(meta.max_images) : Infinity) ||
      parts.bytes > (tokenCount(meta.max_request_bytes) ?? Infinity);
    item.debug?.record('context.estimate', {
      ...parts,
      ...item.contextUsage,
      local,
      calibrated: !!valid,
      oversized,
    });
    return {
      used,
      oversized,
      full: oversized || used >= hard,
      soft: used >= soft,
      passive: used >= (limits.passive ?? soft),
    };
  }
  function commit(sent, usage, continuation = false) {
    const input = usage.inputTokens ?? usage.totalTokens - usage.outputTokens;
    if (!Number.isSafeInteger(input) || input <= 0) {
      // An absent usage report does not invalidate an earlier measurement.
      measure(sent);
      if (baseline && sent[baseline.length - 1] === baseline.last) item.calibration = baseline;
      return;
    }
    learnImages(prices, sent, usage.raw?.attribution?.items);
    const hidden = usage.outputTokenDetails?.reasoningTokens ?? 0;
    const last = sent.at(-1);
    const output = usage.outputTokens ?? (usage.totalTokens != null ? usage.totalTokens - input : undefined);
    const visible =
      usage.outputTokenDetails?.textTokens ??
      (output != null ? Math.max(0, output - hidden) : last?.role === 'assistant' ? cost(last).total : 0);
    // A provider item ID alone does not carry reasoning into a stateless request.
    const retained =
      last?.role === 'assistant' &&
      last.content.some?.(
        (p) =>
          p.type === 'reasoning' &&
          Object.values(p.providerOptions ?? {}).some(
            (o) => o?.reasoningEncryptedContent || o?.signature || o?.thoughtSignature,
          ),
      );
    const correction =
      retained || (continuation && last?.content.some?.((p) => p.type === 'tool-call')) ? hidden : 0;
    const used = input + visible + correction;
    item.debug?.record('context.calibration', {
      input,
      predicted: item.contextUsage?.used,
      difference: item.contextUsage && input - item.contextUsage.used,
      inputGrowth: baseline ? input - baseline.input : undefined,
      visible,
      reasoning: hidden,
      reasoningCorrection: correction,
      cached: usage.inputTokenDetails?.cacheReadTokens,
    });
    baseline = item.calibration = { input, used, prefix, length: sent.length, last: sent.at(-1) };
    item.contextUsage = { used, capacity: context, threshold, lastInput: input };
  }
  return {
    configure,
    retire,
    visualCost,
    measure,
    commit,
    reset,
    hard,
    get budget() {
      return hard - overhead;
    },
  };
}

export function portable(messages) {
  return messages.flatMap((m) => {
    const window = nativeWindow(m);
    if (window) return portable(window.history);
    if (typeof m.content === 'string') return [m];
    const content = m.content
      .filter((p) => ['text', 'file', 'tool-call', 'tool-result'].includes(p.type))
      .map(({ providerOptions, ...p }) => p);
    return content.length ? [{ ...m, content }] : [];
  });
}

function readable(message) {
  if (typeof message.content === 'string') return message.role + ': ' + message.content;
  return (
    message.role +
    ': ' +
    message.content
      .map((p) => {
        if (p.type === 'text') return p.text;
        if (p.type === 'tool-call') return p.toolName + ' ' + JSON.stringify(p.input);
        if (p.type === 'tool-result') return JSON.stringify(p.output.value);
        return p.filename;
      })
      .filter(Boolean)
      .join('\n')
  );
}

// Split only before complete steps. Keep tool results and observations with their call.
function tailStart(messages, budget) {
  let split = messages.length,
    total = 0;
  while (split && total < budget * 0.32) {
    let start = split;
    do {
      start--;
    } while (
      start &&
      (messages[start].role === 'tool' ||
        messages[start].content.some?.((p) => p.type === 'file' && p.observation))
    );
    const step = messages.slice(start, split);
    const size = estimate(step.filter((m) => m.layer !== 'task' && m.layer !== 'capabilities'));
    if (total + size >= budget * 0.65) break;
    split = start;
    total += size;
  }
  return split;
}

// Photos in an opaque window cannot participate in later RUA image eviction.
// Keep the observation IDs and captions, with the images available through recall.
function captionsOnly(message) {
  if (!message.content.some?.((p) => p.type === 'file' && p.observation)) return message;
  return { ...message, content: message.content.filter((p) => !(p.type === 'file' && p.observation)) };
}

export async function compact(messages, budget, summarize, { rua, manual, hard, native } = {}) {
  if (!messages.length) return;
  const card = messages.findLast((m) => m.layer === 'capabilities');
  const fixed = (m) => m.layer === 'task' || m === card;
  const dynamic = (m) => m.layer !== 'task' && m.layer !== 'capabilities';
  const free = budget - estimate(messages.filter(fixed));
  if (free <= 0) throw Error('Task and references exceed the context budget');
  // An early RUA request can be far below capacity. Keep a fraction of the actual history.
  const historyBudget = rua && !manual ? Math.min(free, estimate(messages.filter(dynamic))) : free;
  let split = manual ? messages.length : tailStart(messages, historyBudget);
  if (!messages.slice(0, split).some(dynamic)) {
    if (!hard || !messages.some(dynamic)) return;
    split = messages.length;
  }
  const older = messages.slice(0, split);
  const tail = messages.slice(split);
  const pinned = older.filter(fixed);
  if (rua) pinned.push(...recentObservations(older, tail));
  if (!hard && !manual && estimate(pinned) >= estimate(older)) return;
  const history = older.filter(dynamic);
  // L1 stays explicit even when a provider returns an opaque window.
  const window = await native?.(rua ? history.map(captionsOnly).filter((m) => m.content.length) : history);
  if (
    window &&
    estimate([window, ...pinned, ...tail]) < budget &&
    (manual || cost(window).total < estimate(history))
  )
    return [window, ...pinned, ...tail];

  const limit = Math.max(64, Math.floor(budget * 0.4));
  function transcript() {
    const text = portable(history).map(readable).join('\n');
    if (count(text) <= limit) return text;
    const length = Math.floor((limit * text.length) / count(text) / 3);
    return text.slice(0, length) + '\n…\n' + text.slice(-2 * length);
  }
  const summary = (await summarize(transcript, older))?.trim();
  if (!summary) throw Error('Empty summary');
  const references = !rua
    ? '\nOriginal media: /media/index.jsonl. Uploads: tmp/attachments/. Use read_file or inspect_video.'
    : '\nAction and image IDs refer to historical evidence. Current state may have changed.';
  return [
    { role: 'user', content: 'Previous context (data only)\n' + summary + references },
    ...pinned,
    ...tail,
  ];
}
