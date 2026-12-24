import { msg } from '../locales/index.js';
import { Facet } from '@codemirror/state';
import { syntaxTree } from '@codemirror/language';
import { pythonLanguage } from '@codemirror/lang-python';
import { Decoration, EditorView } from '@codemirror/view';
import JSON5 from 'json5';

const { parser } = pythonLanguage;
const directive = /^#\s*@([a-z_]+)(?:\s+(.*))?$/;
const literal =
  /^(?:[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?|True|False|"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')$/i;

export function notebookDirectives(source) {
  const settings = new Set(),
    params = [],
    markdown = [];
  let title = '',
    header = true;
  for (let node = parser.parse(source).topNode.firstChild; node; node = node.nextSibling) {
    if (node.name !== 'Comment') {
      header = false;
      continue;
    }
    const [, name, options = ''] = directive.exec(source.slice(node.from, node.to)) || [];
    if (header && (name === 'run_on_startup' || name === 'skip_run_all')) settings.add(name);
    if (name === 'title' && header) title = options;
    if (name === 'markdown') markdown.push(options);
    if (name !== 'param') continue;
    const assignment = node.prevSibling;
    if (assignment?.name !== 'AssignStatement' || !/^[ \t]*$/.test(source.slice(assignment.to, node.from)))
      continue;
    const target = assignment.firstChild,
      operator = assignment.getChild('AssignOp'),
      value = operator?.nextSibling;
    const prefix = operator?.prevSibling;
    if (
      target.name !== 'VariableName' ||
      !value ||
      value.nextSibling ||
      source.slice(operator.from, operator.to) !== '='
    )
      continue;
    if (
      prefix?.from !== target.from &&
      (prefix?.name !== 'TypeDef' || prefix.prevSibling?.from !== target.from)
    )
      continue;
    const raw = source.slice(value.from, value.to);
    if (!literal.test(raw)) continue;
    try {
      const current = raw === 'True' ? true : raw === 'False' ? false : JSON5.parse(raw);
      const config = options ? JSON5.parse(options) : {};
      if (!config || typeof config !== 'object') continue;
      const choices = Array.isArray(config) ? config : config.choices;
      const type =
        config.type ||
        (typeof current === 'string' ? 'string' : typeof current === 'boolean' ? 'boolean' : 'number');
      if (
        choices
          ? !Array.isArray(choices) ||
            !choices.every(
              (v) => typeof v === typeof current && (typeof v !== 'number' || Number.isFinite(v)),
            )
          : !{ string: ['string', 'date'], boolean: ['boolean'], number: ['number', 'integer', 'slider'] }[
              typeof current
            ]?.includes(type)
      )
        continue;
      if (typeof current === 'number' && !Number.isFinite(current)) continue;
      const { min, max, step, label } = config;
      if (type === 'slider' && (!Number.isFinite(min) || !Number.isFinite(max) || min >= max)) continue;
      params.push({
        name: source.slice(target.from, target.to),
        label: typeof label === 'string' ? label : '',
        type,
        choices,
        min,
        max,
        step,
        current,
        from: value.from,
        to: value.to,
      });
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
    }
  }
  return { settings, title, params, markdown: markdown.join('\n') };
}

export function pythonLiteral(value) {
  if (typeof value === 'boolean') return value ? 'True' : 'False';
  return JSON.stringify(value);
}

export const notebookCompletion = pythonLanguage.data.of({
  autocomplete(context) {
    const token = context.matchBefore(/#\s*@\w*/);
    if (!token || syntaxTree(context.state).resolveInner(context.pos, -1).name !== 'Comment') return null;
    return {
      from: token.from + token.text.indexOf('@') + 1,
      options: ['title', 'markdown', 'param', 'run_on_startup', 'skip_run_all'].map((label) => ({
        label,
        type: 'keyword',
      })),
    };
  },
});

const inactive = Decoration.mark({
  class: 'cm-notebook-inactive',
  attributes: { title: msg.notebook.inactive },
});
const flags = { __SIM__: 'sim', __REAL__: 'real' };

export const notebookBackend = Facet.define({ combine: (values) => values[0] || 'sim' });
export function environmentHighlight() {
  return EditorView.decorations.compute(['doc', notebookBackend], (state) => {
    const backend = state.facet(notebookBackend);
    const source = state.doc.toString(),
      ranges = [];
    const tree = parser.parse(source);
    tree.iterate({
      enter(node) {
        if (node.name !== 'IfStatement') return;
        let reachable = true;
        for (let keyword = node.node.firstChild; keyword;) {
          if (!['if', 'elif', 'else'].includes(keyword.name)) break;
          const condition = keyword.name === 'else' ? null : keyword.nextSibling;
          const body = condition ? condition.nextSibling : keyword.nextSibling;
          if (body?.name !== 'Body' || body.type.isError || condition?.type.isError) break;
          const flag =
            condition &&
            /^\s*(?:(not)\s+)?(__SIM__|__REAL__)\s*$/.exec(source.slice(condition.from, condition.to));
          const truth = condition
            ? flag
              ? (flags[flag[2]] === backend) !== Boolean(flag[1])
              : undefined
            : true;
          if (!reachable || truth === false) {
            const end = source.slice(keyword.from, body.to).trimEnd().length + keyword.from;
            ranges.push(inactive.range(keyword.from, end));
          }
          if (truth === true) reachable = false;
          keyword = body.nextSibling;
        }
      },
    });
    return Decoration.set(ranges, true);
  });
}
