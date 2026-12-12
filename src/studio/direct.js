export function formatDirect({ duration, loop, tracks }) {
  const fields = JSON.stringify({ duration, loop, tracks }, null, 2);
  return fields.replace(/\[\n +(-?[\d.eE+-]+),\n +(-?[\d.eE+-]+)\n +\]/g, '[$1, $2]');
}

function trackWindow(draft, joint, start, end) {
  if (!draft.tracks || typeof draft.tracks !== 'object' || Array.isArray(draft.tracks) || !Number.isFinite(draft.duration)) {
    throw new Error('草稿缺少有效的总时长或轨道对象，请重新提交');
  }
  if (typeof joint !== 'string' || !joint || !Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start > end || end > draft.duration ||
    [start, end].some((time) => Math.abs(time * 100 - Math.round(time * 100)) > 1e-7)) {
    throw new Error('时间范围须在动作时长内，精确到 0.01 秒');
  }
  const track = Object.hasOwn(draft.tracks, joint) ? draft.tracks[joint] : [];
  if (!Array.isArray(track) || track.some((sample) => !Array.isArray(sample) || !Number.isFinite(sample[0]))) {
    throw new Error(`轨道 ${joint} 的时间数据无法定位，请重新提交完整轨道数据`);
  }
  return track;
}

export function readDirectTrack(draft, { joint, start, end }) {
  const track = trackWindow(draft, joint, start, end);
  const samples = track.filter(([time]) => time >= start && time <= end);
  if (samples.length > 120) throw new Error('选中超过 120 个采样，请缩小时间范围');
  return {
    joint, start, end, samples,
    before: track.findLast(([time]) => time < start) ?? null,
    after: track.find(([time]) => time > end) ?? null,
  };
}

export function patchDirectTracks(draft, edits, jointNames) {
  if (!Array.isArray(edits) || !edits.length) throw new Error('至少提供一处轨道修改');
  const tracks = Object.assign(Object.create(null), draft.tracks);
  const edited = new Map();
  for (const { joint, start, end, samples } of edits) {
    const track = trackWindow({ ...draft, tracks }, joint, start, end);
    const windows = edited.get(joint) ?? [];
    if (windows.some(([first, last]) => start <= last && end >= first)) throw new Error(`轨道 ${joint} 的替换区间不能重叠`);
    if (!jointNames.includes(joint) && (!Object.hasOwn(draft.tracks, joint) || samples?.length !== 0)) throw new Error(`未知关节：${joint}`);
    if (!Array.isArray(samples) || samples.some((sample, i) => {
      if (!Array.isArray(sample) || sample.length !== 2) return true;
      const [time, angle] = sample;
      return !Number.isFinite(time) || !Number.isFinite(angle) || time < start || time > end ||
        Math.abs(time * 100 - Math.round(time * 100)) > 1e-7 || (i > 0 && time <= samples[i - 1][0]);
    })) throw new Error(`轨道 ${joint} 的新采样须在指定范围内，时间精确到 0.01 秒并严格递增`);
    const updated = [...track.filter(([time]) => time < start), ...samples, ...track.filter(([time]) => time > end)];
    if (updated.length) tracks[joint] = updated;
    else delete tracks[joint];
    windows.push([start, end]);
    edited.set(joint, windows);
  }
  return { ...draft, tracks };
}

const number = '-?(?:0|[1-9]\\d*)(?:\\.\\d+)?(?:[eE][+-]?\\d+)?';
const row = new RegExp(`^\\[\\s*${number}\\s*,\\s*${number}\\s*\\]$`);

export function countDirectRows(source, progress) {
  for (; progress.offset < source.length; progress.offset++) {
    const char = source[progress.offset];
    if (progress.quoted) {
      if (progress.escaped) progress.escaped = false;
      else if (char === '\\') progress.escaped = true;
      else if (char === '"') progress.quoted = false;
    } else if (char === '"') progress.quoted = true;
    else if (char === '[') {
      if (++progress.depth === 2) progress.row = progress.offset;
    } else if (char === ']') {
      if (progress.depth-- === 2 && row.test(source.slice(progress.row, progress.offset + 1))) progress.rows++;
    }
  }
  return progress.rows;
}
