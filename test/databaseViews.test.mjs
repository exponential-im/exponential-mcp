import { test } from 'node:test';
import assert from 'node:assert/strict';
import { callTool } from 'exponential-mcp/tools';

function fakeClient() {
  const calls = [];
  const rec = (name, result) => async (...args) => { calls.push([name, ...args]); return result; };
  const database = { id: 'db1', pageId: 'page1', name: 'Kitchen' };
  return {
    calls,
    databases: {
      listRows: rec('listRows', { rows: [], nextCursor: null, columns: [] }),
      addProperty: rec('addProperty', { property: { id: 'pt', name: 'Total', type: 'formula' } }),
      updateProperty: rec('updateProperty', { property: { id: 'pt', name: 'Total', type: 'formula' } }),
      views: {
        add: rec('views.add', {
          view: { id: 'v2', name: 'Sinks', layout: 'table' },
          marker: '<!-- database:db1 view:v2 -->',
          database,
        }),
        update: rec('views.update', { view: { id: 'v2' }, database }),
        remove: rec('views.remove', database),
        reorder: rec('views.reorder', database),
      },
    },
    pages: {
      get: rec('pages.get', { id: 'page1', body: '# Kitchen\n\n<!-- database:db1 -->\n', docVersion: 3 }),
      update: rec('pages.update', { id: 'page1' }),
    },
  };
}

test('databases add_view adds a view and returns its marker without touching the page', async () => {
  const client = fakeClient();
  const res = await callTool(client, 'databases', {
    operation: 'add_view',
    params: { id: 'db1', name: 'Sinks', view: { filters: [{ propertyId: 'pcat', op: 'eq', value: 'Sink' }] } },
  });
  assert.equal(res.isError, undefined, res.content?.[0]?.text);
  assert.deepEqual(client.calls, [
    ['views.add', { id: 'db1', name: 'Sinks', view: { filters: [{ propertyId: 'pcat', op: 'eq', value: 'Sink' }] } }],
  ]);
  assert.match(res.content[0].text, /database:db1 view:v2/);
});

test('databases add_view with place appends the block to the holding page', async () => {
  const client = fakeClient();
  const res = await callTool(client, 'databases', {
    operation: 'add_view',
    params: { id: 'db1', name: 'Sinks', copyFrom: 'v1', place: true },
  });
  assert.equal(res.isError, undefined, res.content?.[0]?.text);
  assert.deepEqual(client.calls.at(-1), [
    'pages.update',
    { id: 'page1', body: '# Kitchen\n\n<!-- database:db1 -->\n\n<!-- database:db1 view:v2 -->', baseVersion: 3, note: 'Show the Sinks view of Kitchen' },
  ]);
});

test('databases add_view refuses a board layout until boards ship', async () => {
  const client = fakeClient();
  const res = await callTool(client, 'databases', { operation: 'add_view', params: { id: 'db1', name: 'B', layout: 'board' } });
  assert.equal(res.isError, true);
  assert.deepEqual(client.calls, []);
});

test('databases list_rows passes viewId through', async () => {
  const client = fakeClient();
  const res = await callTool(client, 'databases', { operation: 'list_rows', params: { id: 'db1', viewId: 'v2' } });
  assert.equal(res.isError, undefined, res.content?.[0]?.text);
  assert.deepEqual(client.calls, [['listRows', 'db1', { viewId: 'v2' }]]);
});

test('databases describe lists add_view with its marker and viewId on list_rows', async () => {
  const res = await callTool(fakeClient(), 'databases', { operation: 'describe' });
  const text = res.content[0].text;
  for (const needle of ['add_view', 'marker', 'viewId', 'copyFrom', 'Wins over viewId']) {
    assert.ok(text.includes(needle), `${needle} missing from describe`);
  }
});

test('databases update_view sends a patch for one view; sort null clears', async () => {
  const client = fakeClient();
  const res = await callTool(client, 'databases', {
    operation: 'update_view',
    params: { id: 'db1', viewId: 'v2', patch: { name: 'Basins', sort: null } },
  });
  assert.equal(res.isError, undefined, res.content?.[0]?.text);
  assert.deepEqual(client.calls, [['views.update', { id: 'db1', viewId: 'v2', patch: { name: 'Basins', sort: null } }]]);
});

test('databases remove_view and reorder_views name the database and the views', async () => {
  const client = fakeClient();
  let res = await callTool(client, 'databases', { operation: 'remove_view', params: { id: 'db1', viewId: 'v2' } });
  assert.equal(res.isError, undefined, res.content?.[0]?.text);
  res = await callTool(client, 'databases', { operation: 'reorder_views', params: { id: 'db1', viewIds: ['v2', 'v1'] } });
  assert.equal(res.isError, undefined, res.content?.[0]?.text);
  assert.deepEqual(client.calls, [
    ['views.remove', 'db1', 'v2'],
    ['views.reorder', 'db1', ['v2', 'v1']],
  ]);
});

test('databases reorder_views refuses an empty list', async () => {
  const client = fakeClient();
  const res = await callTool(client, 'databases', { operation: 'reorder_views', params: { id: 'db1', viewIds: [] } });
  assert.equal(res.isError, true);
  assert.deepEqual(client.calls, []);
});

test('databases add_property creates a formula with its text; update_property changes it', async () => {
  const client = fakeClient();
  let res = await callTool(client, 'databases', {
    operation: 'add_property',
    params: { id: 'db1', name: 'Total', type: 'formula', formula: 'prop("Price") * prop("Qty")' },
  });
  assert.equal(res.isError, undefined, res.content?.[0]?.text);
  res = await callTool(client, 'databases', {
    operation: 'update_property',
    params: { id: 'db1', propertyId: 'Total', formula: 'prop("Price") * 2' },
  });
  assert.equal(res.isError, undefined, res.content?.[0]?.text);
  assert.deepEqual(client.calls, [
    ['addProperty', { id: 'db1', name: 'Total', type: 'formula', formula: 'prop("Price") * prop("Qty")' }],
    ['updateProperty', { id: 'db1', propertyId: 'Total', formula: 'prop("Price") * 2' }],
  ]);
});

test('databases update_property cannot retype a property to formula', async () => {
  const client = fakeClient();
  const res = await callTool(client, 'databases', { operation: 'update_property', params: { id: 'db1', propertyId: 'Price', type: 'formula' } });
  assert.equal(res.isError, true);
  assert.deepEqual(client.calls, []);
});

test('databases update_view sets column totals; an unknown function is refused', async () => {
  const client = fakeClient();
  let res = await callTool(client, 'databases', {
    operation: 'update_view',
    params: { id: 'db1', viewId: 'v1', patch: { totals: { pt: 'sum', pname: 'count' } } },
  });
  assert.equal(res.isError, undefined, res.content?.[0]?.text);
  assert.deepEqual(client.calls, [['views.update', { id: 'db1', viewId: 'v1', patch: { totals: { pt: 'sum', pname: 'count' } } }]]);
  res = await callTool(client, 'databases', { operation: 'update_view', params: { id: 'db1', viewId: 'v1', patch: { totals: { pt: 'median' } } } });
  assert.equal(res.isError, true);
});

test('databases describe explains the formula grammar and totals', async () => {
  const res = await callTool(fakeClient(), 'databases', { operation: 'describe' });
  const text = res.content[0].text;
  for (const needle of ['prop(\\"Name\\")', 'Division by zero', 'Column totals by property ID']) {
    assert.ok(text.includes(needle), `${needle} missing from describe`);
  }
});
