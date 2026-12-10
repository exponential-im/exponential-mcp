import { test } from 'node:test';
import assert from 'node:assert/strict';
import { callTool } from 'exponential-mcp/tools';

function fakeClient() {
  const calls = [];
  const record = (name, result) => async (input) => {
    calls.push([name, input]);
    return result;
  };
  return {
    calls,
    decisionComments: {
      list: record('list', [{ id: 'c1', decisionId: 'dec1', body: 'hi' }]),
      create: record('create', { id: 'c1' }),
      update: record('update', { id: 'c1' }),
      delete: record('delete', { success: true }),
    },
    pageComments: {
      list: record('page.list', []),
    },
  };
}

const call = (client, operation, params) => callTool(client, 'comments', { operation, params });

test('comments list on a decision sends the workspace and passes a D-label through', async () => {
  const client = fakeClient();
  const res = await call(client, 'list', { target: 'decision', targetId: 'D-0042', workspaceId: 'ws1' });
  assert.equal(res.isError, undefined, res.content?.[0]?.text);
  assert.deepEqual(client.calls, [['list', { workspaceId: 'ws1', decisionId: 'D-0042' }]]);
  assert.match(res.content[0].text, /"c1"/);
});

test('comments add on a decision posts the body', async () => {
  const client = fakeClient();
  const res = await call(client, 'add', {
    target: 'decision',
    targetId: 'dec1',
    workspaceId: 'ws1',
    body: 'Agreed @[Andi](u1)',
  });
  assert.equal(res.isError, undefined, res.content?.[0]?.text);
  assert.deepEqual(client.calls, [
    ['create', { workspaceId: 'ws1', decisionId: 'dec1', body: 'Agreed @[Andi](u1)' }],
  ]);
});

test('comments list and add on a decision refuse a missing workspaceId before calling the API', async () => {
  const client = fakeClient();
  for (const [operation, extra] of [['list', {}], ['add', { body: 'hi' }]]) {
    const res = await call(client, operation, { target: 'decision', targetId: 'dec1', ...extra });
    assert.equal(res.isError, true);
    assert.match(res.content[0].text, /needs workspaceId/);
  }
  assert.deepEqual(client.calls, []);
});

test('comments update and delete on a decision need only the comment id', async () => {
  const client = fakeClient();
  const updated = await call(client, 'update', { target: 'decision', commentId: 'c1', body: 'edited' });
  const deleted = await call(client, 'delete', { target: 'decision', commentId: 'c1' });
  assert.equal(updated.isError, undefined, updated.content?.[0]?.text);
  assert.equal(deleted.isError, undefined, deleted.content?.[0]?.text);
  assert.deepEqual(client.calls, [
    ['update', { commentId: 'c1', body: 'edited' }],
    ['delete', 'c1'],
  ]);
});

test('a decision has no replies or anchored threads', async () => {
  const client = fakeClient();
  const reply = await call(client, 'reply', { target: 'decision', commentId: 'c1', body: 'hi' });
  const resolve = await call(client, 'resolve', { target: 'decision', targetId: 'dec1', threadId: 't1' });
  assert.equal(reply.isError, true);
  assert.match(reply.content[0].text, /not supported for target "decision"/);
  assert.equal(resolve.isError, true);
  assert.deepEqual(client.calls, []);
});

test('workspaceId is refused on other targets, and quotedText on a decision', async () => {
  const client = fakeClient();
  const page = await call(client, 'list', { target: 'page', targetId: 'p1', workspaceId: 'ws1' });
  assert.equal(page.isError, true);
  assert.match(page.content[0].text, /workspaceId can only be used with target "decision"/);
  const quoted = await call(client, 'add', {
    target: 'decision',
    targetId: 'dec1',
    workspaceId: 'ws1',
    body: 'hi',
    quotedText: 'x',
  });
  assert.equal(quoted.isError, true);
  assert.deepEqual(client.calls, []);
});
