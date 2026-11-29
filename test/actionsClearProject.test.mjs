import { test } from 'node:test';
import assert from 'node:assert/strict';
import { callTool } from 'exponential-mcp/tools';

function fakeClient() {
  const calls = [];
  return {
    calls,
    actions: {
      update: async (input) => { calls.push(['update', input]); return { id: input.id, name: 'Buy hinges' }; },
    },
  };
}

test('actions update forwards projectId null to take the action out of its project', async () => {
  const client = fakeClient();
  const res = await callTool(client, 'actions', { operation: 'update', params: { id: 'a1', projectId: null } });
  assert.equal(res.isError, undefined, res.content?.[0]?.text);
  assert.deepEqual(client.calls, [['update', { id: 'a1', projectId: null }]]);
});

test('update_action forwards projectId null too', async () => {
  const client = fakeClient();
  const res = await callTool(client, 'update_action', { id: 'a1', projectId: null });
  assert.equal(res.isError, undefined, res.content?.[0]?.text);
  assert.equal(client.calls[0][1].projectId, null);
});
