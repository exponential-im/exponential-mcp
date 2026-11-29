import { test } from 'node:test';
import assert from 'node:assert/strict';
import { callTool } from 'exponential-mcp/tools';

function fakeClient() {
  const calls = [];
  return {
    calls,
    projects: {
      create: async (input) => { calls.push(['create', input]); return { id: 'p1', name: input.name }; },
    },
  };
}

test('projects domain tool offers create', async () => {
  const client = fakeClient();
  const res = await callTool(client, 'projects', {
    operation: 'create',
    params: { name: 'Launch', workspaceId: 'ws1', priority: 'HIGH' },
  });
  assert.equal(res.isError, undefined, res.content?.[0]?.text);
  assert.deepEqual(client.calls, [['create', { name: 'Launch', workspaceId: 'ws1', priority: 'HIGH' }]]);
});

test('projects create rejects a missing name', async () => {
  const res = await callTool(fakeClient(), 'projects', { operation: 'create', params: {} });
  assert.equal(res.isError, true);
});

test('create_project tool creates and reports the new id', async () => {
  const client = fakeClient();
  const res = await callTool(client, 'create_project', { name: 'Launch' });
  assert.equal(res.isError, undefined, res.content?.[0]?.text);
  assert.equal(client.calls[0][1].name, 'Launch');
  assert.match(res.content[0].text, /ID: p1/);
});
