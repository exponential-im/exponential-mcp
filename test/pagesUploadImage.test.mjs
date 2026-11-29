import { test } from 'node:test';
import assert from 'node:assert/strict';
import { callTool } from 'exponential-mcp/tools';

function fakeClient() {
  const calls = [];
  return {
    calls,
    pages: {
      uploadImage: async (...args) => { calls.push(args); return { url: 'https://blob.test/a.png' }; },
    },
  };
}

test('pages upload_image forwards base64 and mimeType and returns the url', async () => {
  const client = fakeClient();
  const res = await callTool(client, 'pages', {
    operation: 'upload_image',
    params: { id: 'pg1', base64: 'iVBORw0K', mimeType: 'image/png' },
  });
  assert.equal(res.isError, undefined, res.content?.[0]?.text);
  assert.deepEqual(client.calls, [['pg1', { base64: 'iVBORw0K', mimeType: 'image/png' }]]);
  assert.equal(JSON.parse(res.content[0].text).url, 'https://blob.test/a.png');
});

test('pages upload_image tells agents to embed the url as ![](url)', async () => {
  const res = await callTool({}, 'pages', { operation: 'describe', params: { operation: 'upload_image' } });
  assert.match(res.content[0].text, /!\[alt text\]\(url\)/);
});

test('pages upload_image can send a public link instead of a file', async () => {
  const client = fakeClient();
  const res = await callTool(client, 'pages', {
    operation: 'upload_image',
    params: { id: 'pg1', url: 'https://images.example/cat.gif' },
  });
  assert.equal(res.isError, undefined, res.content?.[0]?.text);
  assert.deepEqual(client.calls, [['pg1', { url: 'https://images.example/cat.gif' }]]);
});

test('pages upload_image takes exactly one of base64 or url', async () => {
  const both = await callTool(fakeClient(), 'pages', {
    operation: 'upload_image',
    params: { id: 'pg1', base64: 'iVBORw0K', url: 'https://images.example/cat.gif' },
  });
  assert.equal(both.isError, true);
  const neither = await callTool(fakeClient(), 'pages', { operation: 'upload_image', params: { id: 'pg1' } });
  assert.equal(neither.isError, true);
});
