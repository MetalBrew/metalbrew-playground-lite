if (!state.open) throw Error('Gate already closed');
return { patch: { open: false }, result: 'Closed', motion: [['nod']] };
