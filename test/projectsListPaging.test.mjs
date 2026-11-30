import { test } from 'node:test';
import assert from 'node:assert/strict';
import { callTool } from 'exponential-mcp/tools';

function fakeClient() {
  const calls = [];
  return {
    calls,
    projects: {
      list: async (input) => { calls.push(['list', input]); return [{ id: 'p1', name: 'Kitchen' }]; },
      page: async (input) => { calls.push(['page', input]); return { items: [{ id: 'p1', name: 'Kitchen' }], nextCursor: 'p1' }; },
    },
  };
}

test('projects list with query/limit/cursor pages through projects.page', async () => {
  const client = fakeClient();
  const res = await callTool(client, 'projects', {
    operation: 'list',
    params: { workspaceId: 'ws1', query: 'kitchen', limit: 5, cursor: 'p0' },
  });
  assert.equal(res.isError, undefined, res.content?.[0]?.text);
  assert.deepEqual(client.calls, [['page', { workspaceId: 'ws1', query: 'kitchen', limit: 5, cursor: 'p0' }]]);
  assert.equal(JSON.parse(res.content[0].text).nextCursor, 'p1');
});

test('projects list without paging params keeps the full array', async () => {
  const client = fakeClient();
  await callTool(client, 'projects', { operation: 'list', params: { workspaceId: 'ws1' } });
  assert.deepEqual(client.calls, [['list', { workspaceId: 'ws1', includeActions: undefined }]]);
});

test('projects list caps limit at 100', async () => {
  const res = await callTool(fakeClient(), 'projects', { operation: 'list', params: { limit: 101 } });
  assert.equal(res.isError, true);
});
