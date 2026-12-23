import { handlePhysicsMessage } from './physics.js';
self.onmessage = (event) => {
  if (event.data.type === 'load') self.postMessage({ type: 'started', id: event.data.id });
  return handlePhysicsMessage(event);
};
