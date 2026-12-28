import assert from 'node:assert/strict';
import test from 'node:test';
import { middleware } from '../../middleware.js';

test('Only the bridge guide and its two downloads are public for GET and HEAD', async () => {
  const request = (method, path) =>
    middleware({
      request: new Request('https://playground.metalbrew.ai' + path, { method }),
      env: { PLAYGROUND_PASSWORD: 'test' },
      next: () => new Response('guide'),
    });
  for (const path of ['/bridge.md', '/bridge/bridge.mjs', '/bridge/SKILL.md']) {
    for (const method of ['GET', 'HEAD']) {
      const response = await request(method, path);
      assert.equal(response.status, 200);
      assert.equal(response.headers.get('X-Content-Type-Options'), 'nosniff');
      assert.equal(
        response.headers.get('Content-Type'),
        path.endsWith('.md') ? 'text/markdown; charset=utf-8' : 'text/plain; charset=utf-8',
      );
    }
    assert.equal((await request('POST', path)).status, 401);
  }
  for (const path of ['/', '/bridge.md/', '/bridge/', '/bridge/package.json', '/bridge/other.mjs'])
    assert.equal((await request('GET', path)).status, 401);
});
