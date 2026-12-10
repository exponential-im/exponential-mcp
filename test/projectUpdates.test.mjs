import { test } from 'node:test';
import assert from 'node:assert/strict';
import { callTool } from 'exponential-mcp/tools';

function fakeClient() {
  const calls = [];
  return {
    calls,
    projectUpdates: {
      list: async (...args) => { calls.push(['list', ...args]); return [{ id: 'u1' }]; },
      add: async (input) => { calls.push(['add', input]); return { id: 'u2', ...input }; },
      delete: async (updateId) => { calls.push(['delete', updateId]); return { id: updateId }; },
    },
  };
}

test('projects list_updates passes the project id and limit', async () => {
  const client = fakeClient();
  const res = await callTool(client, 'projects', {
    operation: 'list_updates',
    params: { projectId: 'p1', limit: 3 },
  });
  assert.equal(res.isError, undefined, res.content?.[0]?.text);
  assert.deepEqual(client.calls, [['list', 'p1', { limit: 3 }]]);
});

test('projects add_update posts the trimmed content with its health', async () => {
  const client = fakeClient();
  const res = await callTool(client, 'projects', {
    operation: 'add_update',
    params: { projectId: 'p1', content: '  Waiting on the written yes.  ', health: 'at-risk' },
  });
  assert.equal(res.isError, undefined, res.content?.[0]?.text);
  assert.deepEqual(client.calls, [
    ['add', { projectId: 'p1', content: 'Waiting on the written yes.', health: 'at-risk' }],
  ]);
});

test('projects add_update rejects an unknown health and empty content', async () => {
  const client = fakeClient();
  const badHealth = await callTool(client, 'projects', {
    operation: 'add_update',
    params: { projectId: 'p1', content: 'Fine', health: 'great' },
  });
  const empty = await callTool(client, 'projects', {
    operation: 'add_update',
    params: { projectId: 'p1', content: '   ', health: 'on-track' },
  });
  assert.equal(badHealth.isError, true);
  assert.equal(empty.isError, true);
  assert.deepEqual(client.calls, []);
});

test('projects delete_update deletes by update id', async () => {
  const client = fakeClient();
  const res = await callTool(client, 'projects', {
    operation: 'delete_update',
    params: { updateId: 'u1' },
  });
  assert.equal(res.isError, undefined, res.content?.[0]?.text);
  assert.deepEqual(client.calls, [['delete', 'u1']]);
});
