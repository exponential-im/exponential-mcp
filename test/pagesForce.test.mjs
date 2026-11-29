import { test } from 'node:test';
import assert from 'node:assert/strict';
import { callTool } from 'exponential-mcp/tools';

function fakeClient() {
  const calls = [];
  return {
    calls,
    pages: {
      update: async (input) => { calls.push(['update', input]); return { id: input.id, docVersion: 2 }; },
    },
  };
}

test('pages update forwards force and baseVersion to the client', async () => {
  const client = fakeClient();
  const res = await callTool(client, 'pages', {
    operation: 'update',
    params: { id: 'pg1', body: '# New', baseVersion: 1, force: true },
  });
  assert.equal(res.isError, undefined, res.content?.[0]?.text);
  assert.deepEqual(client.calls, [['update', { id: 'pg1', body: '# New', baseVersion: 1, force: true }]]);
});

test('pages update rejects a non-boolean force', async () => {
  const res = await callTool(fakeClient(), 'pages', {
    operation: 'update',
    params: { id: 'pg1', force: 'yes' },
  });
  assert.equal(res.isError, true);
});

test('the pages update force description says it does not override baseVersion', async () => {
  const res = await callTool(fakeClient(), 'pages', { operation: 'describe', params: { operation: 'update' } });
  assert.match(res.content[0].text, /force/);
  assert.match(res.content[0].text, /never baseVersion/);
});
