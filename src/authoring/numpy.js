const encoder = new TextEncoder(),
  decoder = new TextDecoder();

export function arrayFile(dtype, shape, values) {
  const dims = shape.join(', ') + (shape.length === 1 ? ',' : '');
  const header = "{'descr': '" + dtype + "', 'fortran_order': False, 'shape': (" + dims + '), }';
  const start = Math.ceil((header.length + 11) / 64) * 64;
  const bytes = new Uint8Array(start + values.byteLength);
  bytes.set([147, 78, 85, 77, 80, 89, 1, 0]);
  new DataView(bytes.buffer).setUint16(8, start - 10, true);
  bytes.set(encoder.encode(header.padEnd(start - 11) + '\n'), 10);
  bytes.set(new Uint8Array(values.buffer, values.byteOffset, values.byteLength), start);
  return bytes;
}

export function stringArray(value) {
  const list = Array.isArray(value) ? value : [value];
  const width = Math.max(...list.map((v) => v.length));
  const data = new Uint32Array(width * list.length);
  list.forEach((v, i) =>
    data.set(
      Array.from(v, (c) => c.codePointAt(0)),
      i * width,
    ),
  );
  return arrayFile('<U' + width, Array.isArray(value) ? [list.length] : [], data);
}

export function readArray(bytes, dimensions) {
  if (!bytes || bytes[0] !== 147 || decoder.decode(bytes.subarray(1, 6)) !== 'NUMPY' || bytes[6] !== 1)
    throw Error('Invalid NPY');
  const start = 10 + new DataView(bytes.buffer, bytes.byteOffset).getUint16(8, true);
  const header = decoder.decode(bytes.subarray(10, start));
  const dtype = /'descr': '([^']+)'/.exec(header)?.[1];
  const shape = /'shape': \(([\d, ]*)\)/
    .exec(header)?.[1]
    .split(',')
    .filter((s) => s.trim())
    .map(Number);
  const size = shape?.reduce((a, b) => a * b, 1);
  if (
    !header.includes("'fortran_order': False") ||
    shape?.length !== dimensions.length ||
    dimensions.some((d, i) => d != null && shape[i] !== d) ||
    !size
  )
    throw Error('Invalid array shape');
  const width = /^<U(\d+)$/.exec(dtype)?.[1];
  const Type = width ? Uint32Array : dtype === '<f4' ? Float32Array : dtype === '<f8' ? Float64Array : null;
  if (!Type || bytes.length - start !== size * (width || 1) * Type.BYTES_PER_ELEMENT)
    throw Error('Invalid array data');
  const data = new Type(bytes.buffer, bytes.byteOffset + start, size * (width || 1));
  if (!width) return data;
  if (width > 256) throw Error('Invalid string width');
  return Array.from({ length: size }, (_, i) =>
    String.fromCodePoint(...data.subarray(i * width, (i + 1) * width)).replace(/\0+$/, ''),
  );
}
