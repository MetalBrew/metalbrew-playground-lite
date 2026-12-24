import { msg } from './messages.js';
import { bindStatusPanel, setStatusData, setStatusText } from '@lite/shared/status-panel.js';

export const demoPanel = true;

export const observe = bindStatusPanel(
  '.printing-status',
  'printing',
  ['plate', 'spool', 'door', 'lid', 'result'],
  (_, nodes) =>
    ({ printing }) => {
      if (!printing) return;
      setStatusData(nodes.plate, 'active', printing.plate === 'blank');
      setStatusData(nodes.spool, 'active', printing.spoolReplaced);
      setStatusData(nodes.door, 'active', !printing.doorOpen);
      setStatusData(nodes.lid, 'active', !printing.lidOpen);
      setStatusText(nodes.result, printing.done ? msg.printer.complete : msg.printer.ready);
    },
);
