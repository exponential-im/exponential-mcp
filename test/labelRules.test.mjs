import { test } from 'node:test';
import assert from 'node:assert/strict';
import { callTool } from 'exponential-mcp/tools';

function rule(id, kind, match, tagId) {
  return { id, kind, match, createdAt: new Date(), tag: { id: tagId, name: tagId } };
}

function fakeClient(existing = []) {
  const calls = [];
  const rec = (name, fn) => async (...args) => { calls.push([name, ...args]); return fn(...args); };
  return {
    calls,
    labels: {
      listRules: rec('listRules', () => existing),
      createRule: rec('createRule', (input) => rule(`new-${input.match}`, input.kind, input.match, input.tagId)),
      deleteRule: rec('deleteRule', (id) => ({ id })),
    },
  };
}

const forbidden = () => Object.assign(new Error('FORBIDDEN'), { data: { code: 'FORBIDDEN' } });

test('labels list_rules reads a workspace', async () => {
  const client = fakeClient([rule('r1', 'TYPE', 'BUG', 't-bug')]);
  const res = await callTool(client, 'labels', { operation: 'list_rules', params: { workspaceId: 'ws1' } });
  assert.equal(res.isError, undefined, res.content?.[0]?.text);
  assert.deepEqual(client.calls, [['listRules', 'ws1']]);
});

test('labels create_rule and delete_rule pass the server fields', async () => {
  const client = fakeClient();
  await callTool(client, 'labels', {
    operation: 'create_rule',
    params: { workspaceId: 'ws1', kind: 'REPO', match: 'O/N', tagId: 't1' },
  });
  await callTool(client, 'labels', { operation: 'delete_rule', params: { id: 'r1' } });
  assert.deepEqual(client.calls, [
    ['createRule', { workspaceId: 'ws1', kind: 'REPO', match: 'O/N', tagId: 't1' }],
    ['deleteRule', 'r1'],
  ]);
});

test('labels create_rule rejects an unknown kind', async () => {
  const res = await callTool(fakeClient(), 'labels', {
    operation: 'create_rule',
    params: { workspaceId: 'ws1', kind: 'BRANCH', match: 'x', tagId: 't1' },
  });
  assert.equal(res.isError, true);
});

test('labels create_rule explains a 403', async () => {
  const client = fakeClient();
  client.labels.createRule = async () => { throw forbidden(); };
  const res = await callTool(client, 'labels', {
    operation: 'create_rule',
    params: { workspaceId: 'ws1', kind: 'TYPE', match: 'bug', tagId: 't1' },
  });
  assert.equal(res.isError, true);
  assert.match(res.content[0].text, /Only workspace owners and admins can change label rules\./);
});

const RULES = [
  { kind: 'REPO', match: 'https://github.com/O/N', tagId: 't-api' },
  { kind: 'TYPE', match: 'bug', tagId: 't-bug' },
  { kind: 'TYPE', match: 'BUG', tagId: 't-bug' },
];

async function apply(client, extra = {}) {
  const res = await callTool(client, 'labels', {
    operation: 'apply_rules',
    params: { workspaceId: 'ws1', rules: RULES, ...extra },
  });
  assert.equal(res.isError, undefined, res.content?.[0]?.text);
  return JSON.parse(res.content[0].text);
}

test('labels apply_rules adds missing rules, keeps existing ones and never deletes without prune', async () => {
  const client = fakeClient([rule('r1', 'TYPE', 'BUG', 't-bug'), rule('r2', 'REPO', 'o/old', 't-api')]);
  const out = await apply(client);
  assert.deepEqual(
    client.calls.filter(([name]) => name !== 'listRules'),
    [['createRule', { workspaceId: 'ws1', kind: 'REPO', match: 'o/n', tagId: 't-api' }]],
  );
  assert.equal(out.added.length, 1);
  assert.equal(out.kept.length, 1);
  assert.equal(out.notInList.length, 1);
  assert.equal(out.deleted.length, 0);
});

test('labels apply_rules prunes, and dryRun writes nothing', async () => {
  const dry = fakeClient([rule('r2', 'REPO', 'o/old', 't-api')]);
  const preview = await apply(dry, { dryRun: true, prune: true });
  assert.deepEqual(dry.calls.map(([name]) => name), ['listRules']);
  assert.equal(preview.added.length, 2);
  assert.equal(preview.deleted.length, 1);

  const real = fakeClient([rule('r2', 'REPO', 'o/old', 't-api')]);
  await apply(real, { prune: true });
  assert.ok(real.calls.some(([name, id]) => name === 'deleteRule' && id === 'r2'));
});

test('labels apply_rules keeps a stored rule whose match is not normalised', async () => {
  const client = fakeClient([rule('r1', 'REPO', 'https://github.com/O/N', 't-api'), rule('r2', 'TYPE', 'bug', 't-bug')]);
  const out = await apply(client, { prune: true });
  assert.deepEqual(client.calls.map(([name]) => name), ['listRules']);
  assert.equal(out.kept.length, 2);
  assert.equal(out.deleted.length, 0);
});
