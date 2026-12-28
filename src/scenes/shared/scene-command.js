export function panelCommands(actions) {
  return {
    description: Object.entries(actions)
      .map(([key, label]) => key + ' — ' + label)
      .join('. '),
    schema: (z) => ({ action: z.enum(Object.keys(actions)) }),
    message: ({ action }) => (action === 'objects' ? { type: 'reset', objectsOnly: true } : { type: action }),
  };
}
