import test from 'node:test';
import assert from 'node:assert/strict';
import { generateText } from 'ai';
import { languageModel } from '../../src/authoring/language-model.js';
import { prepareVideos, rejectsInlineVideo, videoMode } from '../../src/create/video.js';

const file = {
  type: 'file',
  data: new Uint8Array([0, 1, 2, 3]),
  mediaType: 'video/mp4',
  filename: 'clip.mp4',
};
const messages = [{ role: 'user', content: [file] }];

test('Native video input respects the configured protocol and declared modalities', async () => {
  assert.equal(videoMode({ protocol: 'responses' }), 'reader');
  assert.equal(videoMode({ protocol: 'anthropic' }), 'frames');
  assert.equal(
    videoMode({ protocol: 'chat', metadata: { architecture: { input_modalities: ['text', 'image'] } } }),
    'frames',
  );
  assert.equal(videoMode({ protocol: 'chat', metadata: { input_modalities: ['video'] } }), 'inline');
  assert.ok(rejectsInlineVideo({ statusCode: 400, message: 'Unsupported video_url' }));
  assert.ok(!rejectsInlineVideo({ statusCode: 401, message: 'video service' }));
  assert.ok(!rejectsInlineVideo({ statusCode: 422, message: 'invalid tool' }));
});

for (const protocol of ['chat', 'google', 'interactions']) {
  test('Native video is carried in the actual ' + protocol + ' request', async () => {
    let request;
    const config = { protocol, model: 'test', apiKey: 'test', baseUrl: 'https://example.test/v1' };
    const input = await prepareVideos(messages, config, new AbortController().signal, {});
    const adapter = await languageModel(config, async (_, init) => {
      request = JSON.parse(init.body);
      return Response.json({ error: { message: 'mock stop' } }, { status: 400 });
    });
    await assert.rejects(generateText({ ...adapter, messages: input, maxRetries: 0 }));
    if (protocol === 'chat') {
      assert.equal(request.messages[0].content[0].video_url.url, 'data:video/mp4;base64,AAECAw==');
    } else if (protocol === 'google') {
      const { mimeType, data } = request.contents[0].parts[0].inlineData;
      assert.equal(mimeType, file.mediaType);
      assert.equal(data, 'AAECAw==');
    } else {
      assert.match(JSON.stringify(request), /video\/mp4/);
      assert.match(JSON.stringify(request), /AAECAw==/);
    }
  });
}
