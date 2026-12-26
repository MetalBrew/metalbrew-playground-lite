import assert from 'node:assert/strict';
import test from 'node:test';
import { middleware } from '../../middleware.js';

test('The bridge install guide is public without opening other protected routes', async () => {
  const request = (method, path) =>
    middleware({
      request: new Request('https://playground.metalbrew.ai' + path, { method }),
      env: { PLAYGROUND_PASSWORD: 'test' },
      next: () => new Response('guide'),
    });
  for (const method of ['GET', 'HEAD']) {
    const guide = await request(method, '/bridge.md');
    assert.equal(guide.status, 200);
    assert.match(guide.headers.get('Content-Type'), /^text\/markdown/);
  }
  assert.equal((await request('POST', '/bridge.md')).status, 401);
  assert.equal((await request('GET', '/bridge.md/')).status, 401);
  assert.equal((await request('GET', '/')).status, 401);
});
