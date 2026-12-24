import assert from 'node:assert/strict';
import test from 'node:test';
import { teams, conversations, syncRua, resetChat, ruaId } from '../../src/create/storage.js';

const robots = ['Cyan', 'Amber', 'Violet'].map((id) => ({ id, identity: id }));
const team = teams.sim;
const robot = (id, backend) => conversations.get(ruaId(id, backend)).binding;
const connect = (id, signal = new AbortController().signal) => team.connect(robot(id), signal);

test('Only dedicated robot chats participate, even while a general Agent uses RUA on the same robot', (t) => {
  const agent = Object.assign([], { task: {}, robots: new Map([['Cyan', robots[0]]]) });
  conversations.set('general', agent);
  t.after(() => conversations.delete('general'));
  for (const backend of ['sim', 'real']) {
    syncRua('multi', { sim: robots, real: robots });
    const team = teams[backend],
      connect = (id) => team.connect(robot(id, backend), new AbortController().signal);
    const cyan = robot('Cyan', backend);
    const amber = connect('Amber');
    amber.request({ op: 'broadcast', text: 'board' });
    amber.request({ op: 'send', peer: 'Cyan', text: 'private' });
    assert.equal(amber.request({ op: 'peers' }).find((p) => p.id === 'Cyan').active, false);
    for (const candidate of [agent.binding, agent.robots.get('Cyan'), { ...cyan }]) {
      assert.equal(team.available(candidate), false);
      assert.equal(team.connect(candidate, new AbortController().signal), undefined);
      assert.throws(() => team.history(candidate, null), /unavailable/);
      assert.throws(() => team.history(candidate, 'Amber'), /unavailable/);
    }
    assert.deepEqual(
      connect('Cyan')
        .receive()
        .data.latest.map((m) => m.text),
      ['board', 'private'],
    );
  }
});

test('RUA board discovers peers, routes private replies and keeps idle mail across turns', async () => {
  syncRua('A', { sim: robots.slice(0, 1) });
  assert.equal(connect('Cyan'), undefined);
  syncRua('A', { sim: robots });
  const a = connect('Cyan'),
    b = connect('Amber'),
    c = connect('Violet');
  assert.deepEqual(a.request({ op: 'peers' }), [
    { id: 'Amber', active: false, last_direct_id: null },
    { id: 'Violet', active: false, last_direct_id: null },
  ]);
  const id = a.request({ op: 'broadcast', text: 'Left ready', from: 'Violet' });
  const wait = a.request({ op: 'wait_for', peer: 'Amber', after: id, timeout: 1 });
  c.request({ op: 'send', peer: 'Cyan', text: 'Other thread' });
  b.request({ op: 'send', peer: 'Cyan', text: 'Confirmed' });
  const reply = await wait;
  assert.equal(reply.text, 'Confirmed');
  assert.equal(a.request({ op: 'peers' })[0].last_direct_id, reply.id);
  assert.equal(c.request({ op: 'peers' }).find((p) => p.id === 'Amber').last_direct_id, null);
  assert.deepEqual(
    c.request({ op: 'history' }).map((m) => m.from),
    ['Cyan'],
  );
  assert.equal(c.request({ op: 'history', peer: 'Amber' }).length, 0);
  assert.deepEqual(
    c.receive().data.latest.map((m) => m.text),
    ['Left ready'],
  );
  const next = connect('Cyan').receive();
  assert.deepEqual(
    next.data.latest.map((m) => m.text),
    ['Other thread', 'Confirmed'],
  );
  b.request({ op: 'broadcast', text: 'New during delivery' });
  next.acknowledge();
  assert.deepEqual(
    a.receive().data.latest.map((m) => m.text),
    ['New during delivery'],
  );
  a.receive().acknowledge();
  assert.equal(a.receive(), undefined);
  assert.throws(() => a.request({ op: 'send', peer: 'Cyan', text: 'test' }));
  assert.throws(() => a.request({ op: 'send', peer: 'missing', text: 'test' }));
  assert.throws(() => a.request({ op: 'send', text: 'test' }));
  assert.throws(() => a.request({ op: 'broadcast', text: ' ' }));
  assert.throws(() => a.request({ op: 'broadcast', text: 'x'.repeat(1001) }));
});

test('Waits cancel, private threads end with either identity, and backend boards are isolated until the scene changes', async () => {
  syncRua('B', { sim: robots });
  const controller = new AbortController(),
    a = connect('Cyan'),
    b = connect('Amber', controller.signal);
  assert.deepEqual(a.request({ op: 'history' }), []);
  assert.equal(await a.request({ op: 'wait_for', after: 0, timeout: 0.01 }), null);
  const pending = b.request({ op: 'wait_for', after: 0, timeout: 30 });
  controller.abort();
  await assert.rejects(pending, { name: 'AbortError' });
  const id = a.request({ op: 'send', peer: 'Amber', text: 'handoff' });
  const waiting = a.request({ op: 'wait_for', peer: 'Amber', after: id, timeout: 30 });
  resetChat(ruaId('Amber'));
  await assert.rejects(waiting, /peer changed/);
  assert.throws(() => a.request({ op: 'send', peer: 'Amber', text: 'stale' }), /peer changed/);
  assert.equal(connect('Amber').receive(), undefined);
  a.request({ op: 'peers' });
  assert.deepEqual(a.request({ op: 'history', peer: 'Amber' }), []);
  a.request({ op: 'send', peer: 'Amber', text: 'new' });
  syncRua('B', { sim: [robots[0], { ...robots[1], identity: 'replacement' }] });
  assert.equal(connect('Amber').receive(), undefined);
  for (let i = 0; i < 80; i++) a.request({ op: 'broadcast', text: String(i) });
  assert.equal(team.history(robot('Cyan')).length, 64);
  const latest = a.request({ op: 'history' });
  assert.equal(latest.length, 12);
  assert.equal(a.request({ op: 'history', before: latest[0].id }).at(-1).text, '67');
  assert.equal(connect('Amber').receive().data.latest.length, 8);
  syncRua('B', { sim: robots, real: robots });
  const real = teams.real.connect(robot('Amber', 'real'), new AbortController().signal);
  assert.deepEqual(real.request({ op: 'history' }), []);
  real.request({ op: 'broadcast', text: 'real' });
  assert.equal(a.request({ op: 'history' }).at(-1).text, '79');
  assert.equal(teams.real.available(robot('Amber')), false);
  syncRua('C', { sim: robots });
  assert.throws(() => real.request({ op: 'broadcast', text: 'stale' }), /unavailable/);
  assert.equal(connect('Cyan').receive(), undefined);
});

test('Wake targets a peer conversation and ordinary photos stay out of JSON logs', () => {
  syncRua('photos', { sim: robots, real: [] });
  const cyan = team.connect(robot('Cyan'), new AbortController().signal, (input, sender) => ({
    input,
    sender,
  }));
  const photo = 'data:image/jpeg;base64,AA==';
  const input = { peer: 'Amber', text: 'inspect', photo };
  assert.deepEqual(cyan.request({ ...input, op: 'wake' }), {
    input: { action: 'send', robot: 'Amber', text: 'inspect', photo },
    sender: 'RUA · Cyan',
  });
  assert.throws(() => cyan.request({ ...input, op: 'wake', peer: 'Cyan' }));
  cyan.request({ ...input, op: 'send' });
  const message = connect('Amber').receive().data.latest[0];
  assert.equal(message.photo, photo);
  assert.equal(JSON.stringify(message).includes(photo), false);
});
