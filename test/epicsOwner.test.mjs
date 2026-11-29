import { test } from 'node:test';
import assert from 'node:assert/strict';
import { callTool } from 'exponential-mcp/tools';

function fakeClient() {
  const calls = [];
  return {
    calls,
    epics: {
      update: async (input) => { calls.push(['update', input]); return { id: input.id, ownerId: input.ownerId }; },
    },
  };
}

test('epics update hands the epic to a new owner', async () => {
  const client = fakeClient();
  const res = await callTool(client, 'epics', { operation: 'update', params: { id: 'e1', ownerId: 'u2' } });
  assert.equal(res.isError, undefined, res.content?.[0]?.text);
  assert.deepEqual(client.calls, [['update', { id: 'e1', ownerId: 'u2' }]]);
});

test('epics update rejects a null owner (an epic always has one)', async () => {
  const client = fakeClient();
  const res = await callTool(client, 'epics', { operation: 'update', params: { id: 'e1', ownerId: null } });
  assert.equal(res.isError, true);
  assert.deepEqual(client.calls, []);
});

test('epics describe lists ownerId on update', async () => {
  const res = await callTool({}, 'epics', { operation: 'describe', params: { operation: 'update' } });
  assert.match(res.content[0].text, /ownerId/);
  assert.match(res.content[0].text, /must be a workspace member/);
});
