const n = args.people;
if (state.open || !Number.isInteger(n) || n < 1 || n > 4 || n > state.left)
  throw Error('Gate busy or capacity exceeded');
const patch = { open: true, left: state.left - n, last: n, entries: [...state.entries, n] };
return {
  patch,
  result: { admitted: n, remaining: patch.left, group: patch.entries.length },
  motion: [['nod', 'usher']],
};
