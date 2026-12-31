if (!Number.isInteger(args.count) || args.count < 1 || args.count > 6) throw Error('1–6 bouquets');
const ticket = state.ticket + 1;
const receipt = { ticket, flower: state.flower, count: args.count, total: args.count * 68 };
return {
  patch: { ticket, receipt },
  result: { ...receipt, currency: 'CNY', simulation: true },
  motion: [['bow']],
};
