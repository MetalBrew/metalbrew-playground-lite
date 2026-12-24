import { parse } from 'acorn';
import {
  Part,
  Signal,
  Notation,
  song,
  note,
  sound,
  chord,
  degree,
  stack,
  seq,
  cat,
  weight,
  rest,
  euclid,
  sine,
  saw,
  tri,
  square,
  rand,
  perlin,
  curve,
} from 'walzerjs';

const library = {
  song,
  note,
  sound,
  chord,
  degree,
  stack,
  seq,
  cat,
  weight,
  rest,
  euclid,
  sine,
  saw,
  tri,
  square,
  rand,
  perlin,
  curve,
};
const arithmetic = {
  '+': (a, b) => a + b,
  '-': (a, b) => a - b,
  '*': (a, b) => a * b,
  '/': (a, b) => a / b,
  '%': (a, b) => a % b,
};
export function musicProgram(source) {
  if (typeof source !== 'string' || source.length > 100000)
    throw new Error('Expected a .music.js module up to 100 KB');
  const { body } = parse(source, { sourceType: 'module', ecmaVersion: 2024, locations: true });
  const globals = new Map(Object.entries(library));
  globals.set('Math', Math);
  const records = new WeakSet();
  let remaining = 200000;
  function fail(node) {
    throw new Error('Unsupported Walzer expression at line ' + (node?.loc.start.line ?? 1));
  }
  function read(node, env) {
    if (!node || --remaining < 0) fail(node);
    const get = (n) => read(n, env);
    switch (node.type) {
      case 'Literal':
        return node.value;
      case 'Identifier':
        if (env.has(node.name)) return env.get(node.name);
        break;
      case 'ArrayExpression':
        return node.elements.map(get);
      case 'ObjectExpression': {
        const object = Object.create(null);
        records.add(object);
        for (const p of node.properties) {
          if (p.type !== 'Property' || p.kind !== 'init' || p.computed) fail(p);
          const key = p.key.name ?? p.key.value;
          if (key === '__proto__') fail(p);
          object[key] = get(p.value);
        }
        return object;
      }
      case 'UnaryExpression':
        if (node.operator === '-') return -get(node.argument);
        break;
      case 'BinaryExpression':
        if (Object.hasOwn(arithmetic, node.operator))
          return arithmetic[node.operator](get(node.left), get(node.right));
        break;
      case 'ConditionalExpression':
        return get(node.test) ? get(node.consequent) : get(node.alternate);
      case 'TemplateLiteral':
        return node.quasis
          .map((q, i) => q.value.cooked + (i < node.expressions.length ? get(node.expressions[i]) : ''))
          .join('');
      case 'ArrowFunctionExpression':
        return (...args) => {
          const scope = new Map(env);
          node.params.forEach((param, i) => {
            const id = param.left ?? param;
            if (id.type !== 'Identifier') fail(id);
            scope.set(id.name, args[i] === undefined && param.right ? get(param.right) : args[i]);
          });
          return read(node.body, scope);
        };
      case 'MemberExpression': {
        const target = get(node.object);
        const key = node.computed ? get(node.property) : node.property.name;
        if (records.has(target) && Object.hasOwn(target, key)) return target[key];
        break;
      }
      case 'CallExpression': {
        const callee = node.callee,
          args = node.arguments.map(get);
        if (callee.type === 'Identifier') {
          const fn = get(callee);
          if (typeof fn === 'function') return fn(...args);
        } else if (callee.type === 'MemberExpression' && !callee.computed) {
          const target = get(callee.object),
            method = callee.property.name;
          if (target === Math && ['min', 'max', 'round', 'abs', 'floor', 'ceil'].includes(method))
            return Math[method](...args);
          if (typeof target === 'string' && method === 'replace') return target.replace(...args);
          if (
            (target instanceof Part || target instanceof Signal || target instanceof Notation) &&
            method !== 'constructor' &&
            Object.hasOwn(Object.getPrototypeOf(target), method) &&
            typeof target[method] === 'function'
          )
            return target[method](...args);
        }
      }
    }
    fail(node);
  }
  for (const node of body) {
    if (node.type === 'ImportDeclaration' && node.source.value === 'walzerjs') {
      for (const part of node.specifiers) {
        if (!Object.hasOwn(library, part.imported?.name)) fail(part);
        globals.set(part.local.name, library[part.imported.name]);
      }
    } else if (node.type === 'VariableDeclaration' && node.kind === 'const') {
      for (const { id, init } of node.declarations) {
        if (id.type !== 'Identifier') fail(id);
        globals.set(id.name, read(init, globals));
      }
    } else if (node.type === 'ExportDefaultDeclaration' && node === body.at(-1))
      return read(node.declaration, globals);
    else fail(node);
  }
  throw new Error('Expected export default song(options, tracks)');
}
