import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chooseChat, conversations, resetChat, ruaId, syncRua, turns } from '../../src/create/storage.js';
import { mountAgent, readyRuntime, reloadWorkspace } from '../../src/create/host.js';

test('a SIM reload preserves the running chat and gates tools until the new runtime is ready', async () => {
  let stops = 0,
    chats = 0;
  const session = {
    node: { hidden: false, remove() {} },
    refresh() {},
    stop() {
      stops++;
    },
    newChat() {
      chats++;
    },
  };
  const mount = (id, backend = 'sim') =>
    mountAgent(
      {
        project: { id },
        status: () => ({ backend }),
        permission: { revoke() {} },
        detail: {
          before(node) {
            assert.equal(node, session.node);
          },
        },
      },
      null,
      null,
      () => session,
    );
  const { signal } = new AbortController();
  const original = mount('A');
  const before = await readyRuntime('A', signal);
  const gate = Promise.withResolvers();
  const reload = reloadWorkspace('A', async () => {
    original.detach();
    await gate.promise;
    return mount('A');
  });
  const second = reloadWorkspace('A', () => assert.fail('duplicate rebuild'));
  let resumed = false;
  const waiting = readyRuntime('A', signal).then((ctx) => {
    resumed = true;
    return ctx;
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(resumed, false);
  gate.resolve();
  const next = await reload;
  assert.equal(await second, next);
  assert.notEqual(await waiting, before);
  assert.equal(next.restoreChat, true);
  assert.equal(stops, 0);
  assert.equal(chats, 0);

  await assert.rejects(
    reloadWorkspace('A', () => {
      throw Error('invalid model');
    }),
    /invalid model/,
  );
  assert.equal(await readyRuntime('A', signal), await waiting);
  const chat = {};
  const oldScope = await readyRuntime('A', signal, chat);
  const sceneCommand = { description: 'new command' };
  next.renew(sceneCommand);
  const freshScope = await readyRuntime('A', signal, chat);
  assert.notEqual(freshScope, oldScope);
  assert.equal(freshScope.sceneCommand, sceneCommand);
  assert.equal(freshScope.project, oldScope.project);
  assert.equal(stops, 0);
  next.detach();
  const real = mount('B', 'real');
  assert.equal(stops, 1);
  assert.equal(chats, 1);
  await assert.rejects(readyRuntime('A', signal), /Scene changed/);
  await reloadWorkspace('B', () => real.detach());
  assert.equal(stops, 2);
  const isolated = mount('B');
  syncRua('B', { sim: [{ id: 'Cyan', identity: '1' }] });
  chooseChat(ruaId('Cyan'), 'B');
  await reloadWorkspace('B', () => isolated.detach());
  assert.equal(stops, 3);
});

test('RUA keeps REAL history across projects and isolates SIM, robots and backends', () => {
  chooseChat('agent', 'A');
  const agent = turns();
  agent.push({ prompt: 'Keep this' });
  const cyan = ruaId('Cyan'),
    amber = ruaId('Amber');
  const robots = [
    { id: 'Cyan', identity: '1' },
    { id: 'Amber', identity: '2' },
  ];
  const sim = { sim: robots };
  syncRua('A', sim);
  const first = conversations.get(cyan);
  first.push({ prompt: 'Hello' });
  let stopped = 0;
  conversations.get(amber).task = {
    item: { capabilities: { team: false } },
    stop() {
      stopped++;
    },
  };
  syncRua('A', sim);
  assert.equal(conversations.get(cyan), first);
  resetChat(amber);
  assert.equal(stopped, 1);
  assert.equal(conversations.get(amber).binding.id, 'Amber');
  assert.equal(first.length, 1);
  syncRua('A', { sim: [{ id: 'Cyan', identity: '3' }] });
  assert.equal(conversations.has(amber), false);
  assert.equal(conversations.get(cyan).length, 0);
  conversations.get(cyan).push({ prompt: 'SIM only' });
  const real = ruaId('Cyan', 'real');
  syncRua('A', { sim: [{ id: 'Cyan', identity: '3' }], real: robots });
  assert.equal(conversations.get(cyan).length, 1);
  assert.equal(conversations.get(real).length, 0);
  conversations.get(real).push({ prompt: 'A only' });
  syncRua('B', { real: robots });
  assert.equal(conversations.has(cyan), false);
  assert.equal(conversations.get(real)[0].prompt, 'A only');
  assert.equal(conversations.get(real).binding.project, 'B');
  assert.equal(turns(), agent);
  assert.equal(agent.length, 1);
});
