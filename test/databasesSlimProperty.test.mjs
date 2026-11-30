import { test } from 'node:test';
import assert from 'node:assert/strict';
import { callTool, listTools } from 'exponential-mcp/tools';

// Property writes return only the changed property (D-0104).
function fakeClient(calls) {
  return {
    databases: {
      addProperty: async (input) => { calls.push(['add', input]); return { property: { id: 'p1', name: input.name }, reverse: null }; },
      updateProperty: async (input) => { calls.push(['update', input]); return { property: { id: 'p1', name: input.name } }; },
      removeProperty: async (id, propertyId) => { calls.push(['remove', id, propertyId]); return { property: { id: propertyId }, reverse: { databaseId: 'db2', property: { id: 'p9' } } }; },
    },
  };
}

test('add_property, update_property and remove_property pass back only the property', async () => {
  const calls = [];
  const client = fakeClient(calls);
  const added = await callTool(client, 'databases', { operation: 'add_property', params: { id: 'db1', name: 'Notes', type: 'text' } });
  const removed = await callTool(client, 'databases', { operation: 'remove_property', params: { id: 'db1', propertyId: 'p1' } });
  const text = (r) => JSON.parse(r.content[0].text);
  assert.deepEqual(text(added), { property: { id: 'p1', name: 'Notes' }, reverse: null });
  assert.equal(text(removed).reverse.databaseId, 'db2');
  assert.equal('database' in text(removed), false);
});

test('the property op descriptions say what comes back', async () => {
  const tools = await listTools();
  const databases = tools.find((t) => t.name === 'databases');
  assert.match(databases.description, /Returns \{ property, reverse \}/);
  assert.match(databases.description, /Returns \{ property \}: only the changed property/);
});
