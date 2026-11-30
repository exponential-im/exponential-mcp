import { test } from 'node:test';
import assert from 'node:assert/strict';
import { callTool, listTools } from 'exponential-mcp/tools';

function fakeClient() {
  const calls = [];
  const rec = (name, result) => async (...args) => { calls.push([name, ...args]); return result; };
  return {
    calls,
    databases: {
      addProperty: rec('addProperty', { property: { id: 'rel1', type: 'relation' } }),
      updateProperty: rec('updateProperty', { property: { id: 'p1' } }),
      searchTargets: rec('searchTargets', [{ kind: 'TICKET', id: 't1', title: 'Fix login' }]),
      createRow: rec('createRow', { id: 'r1' }),
      updateRow: rec('updateRow', { id: 'r1' }),
    },
  };
}

test('add_property accepts a relation with its target and forwards it', async () => {
  const client = fakeClient();
  const res = await callTool(client, 'databases', {
    operation: 'add_property',
    params: { id: 'db1', name: 'Tickets', type: 'relation', relation: { targetKind: 'TICKET', many: true } },
  });
  assert.equal(res.isError, undefined, res.content?.[0]?.text);
  assert.deepEqual(client.calls, [
    ['addProperty', { id: 'db1', name: 'Tickets', type: 'relation', relation: { targetKind: 'TICKET', many: true } }],
  ]);
});

test('add_property relates rows of another database', async () => {
  const client = fakeClient();
  await callTool(client, 'databases', {
    operation: 'add_property',
    params: { id: 'db1', name: 'Rooms', type: 'relation', relation: { targetKind: 'ROW', targetDatabaseId: 'db2' } },
  });
  assert.deepEqual(client.calls[0][1].relation, { targetKind: 'ROW', targetDatabaseId: 'db2' });
});

test('update_property refuses changing a type to relation', async () => {
  const res = await callTool(fakeClient(), 'databases', {
    operation: 'update_property',
    params: { id: 'db1', propertyId: 'p1', type: 'relation' },
  });
  assert.equal(res.isError, true);
});

test('search_targets finds relation targets', async () => {
  const client = fakeClient();
  const res = await callTool(client, 'databases', {
    operation: 'search_targets',
    params: { id: 'db1', propertyId: 'Tickets', query: 'login', limit: 5 },
  });
  assert.equal(res.isError, undefined, res.content?.[0]?.text);
  assert.deepEqual(client.calls, [['searchTargets', 'db1', 'Tickets', { query: 'login', limit: 5 }]]);
});

test('relation cells are written as id lists through add_row and update_row', async () => {
  const client = fakeClient();
  await callTool(client, 'databases', {
    operation: 'add_row',
    params: { id: 'db1', values: { Name: 'Hinges', Tickets: ['t1', 't2'] } },
  });
  await callTool(client, 'databases', {
    operation: 'update_row',
    params: { rowId: 'r1', values: { Tickets: [] } },
  });
  assert.deepEqual(client.calls[0][2], { Name: 'Hinges', Tickets: ['t1', 't2'] });
  assert.deepEqual(client.calls[1][2], { Tickets: [] });
});

test('no tool description mentions V3', () => {
  for (const tool of listTools()) {
    assert.doesNotMatch(JSON.stringify(tool), /\bV3\b/, tool.name);
  }
});
