import { test } from 'node:test';
import assert from 'node:assert/strict';
import { callTool } from 'exponential-mcp/tools';

const STAGES = {
  default: [{ id: 's-lead', name: 'Lead' }],
  p2: [{ id: 's2-lead', name: 'Lead' }, { id: 's2-won', name: 'Won' }],
};

function fakeClient() {
  const calls = [];
  const record = (name, result) => async (...args) => { calls.push([name, ...args]); return result(...args); };
  return {
    calls,
    pipelines: {
      list: record('list', () => [{ id: 'default', name: 'Sales' }, { id: 'p2', name: 'Partners' }]),
      create: record('create', (_ws, name) => ({ id: 'p3', name })),
      get: record('get', (_ws, pipelineId) => ({ id: pipelineId ?? 'default' })),
      getStages: record('getStages', (_ws, pipelineId) => STAGES[pipelineId ?? 'default']),
      listDeals: record('listDeals', () => []),
      getDeal: record('getDeal', (id) => ({ id, workspaceId: 'ws1' })),
      createDeal: record('createDeal', (input) => ({ id: 'd1', ...input })),
      moveDeal: record('moveDeal', (input) => ({ ...input })),
    },
  };
}

const call = (client, operation, params) => callTool(client, 'deals', { operation, params });
const ok = (res) => assert.equal(res.isError, undefined, res.content?.[0]?.text);

test('list_pipelines and create_pipeline', async () => {
  const client = fakeClient();
  ok(await call(client, 'list_pipelines', { workspaceId: 'ws1' }));
  ok(await call(client, 'create_pipeline', { workspaceId: 'ws1', name: 'Partners' }));
  assert.deepEqual(client.calls, [['list', 'ws1'], ['create', 'ws1', 'Partners']]);
});

test('create_pipeline rejects an empty name', async () => {
  const res = await call(fakeClient(), 'create_pipeline', { workspaceId: 'ws1', name: '' });
  assert.equal(res.isError, true);
});

test('pipeline, stages and list pass pipelineId through, or nothing for the default', async () => {
  const client = fakeClient();
  ok(await call(client, 'pipeline', { workspaceId: 'ws1', pipelineId: 'p2' }));
  ok(await call(client, 'stages', { workspaceId: 'ws1', pipelineId: 'p2' }));
  ok(await call(client, 'list', { workspaceId: 'ws1' }));
  assert.deepEqual(client.calls, [
    ['get', 'ws1', 'p2'],
    ['getStages', 'ws1', 'p2'],
    ['listDeals', 'ws1', undefined],
  ]);
});

test('create without pipelineId goes straight to the default pipeline', async () => {
  const client = fakeClient();
  ok(await call(client, 'create', { workspaceId: 'ws1', stageId: 's-lead', title: 'Acme' }));
  assert.deepEqual(client.calls, [['createDeal', { workspaceId: 'ws1', stageId: 's-lead', title: 'Acme' }]]);
});

test('create with pipelineId checks the stage is on that pipeline', async () => {
  const client = fakeClient();
  ok(await call(client, 'create', { workspaceId: 'ws1', pipelineId: 'p2', stageId: 's2-lead', title: 'Acme' }));
  assert.deepEqual(client.calls.at(-1), ['createDeal', { workspaceId: 'ws1', pipelineId: 'p2', stageId: 's2-lead', title: 'Acme' }]);

  const wrong = fakeClient();
  const res = await call(wrong, 'create', { workspaceId: 'ws1', pipelineId: 'p2', stageId: 's-lead', title: 'Acme' });
  assert.equal(res.isError, true);
  assert.match(res.content[0].text, /not on pipeline p2/);
  assert.ok(!wrong.calls.some(([name]) => name === 'createDeal'), 'deal created on the wrong board');
});

test('move without pipelineId keeps the deal on its pipeline', async () => {
  const client = fakeClient();
  ok(await call(client, 'move', { id: 'd1', stageId: 's-lead', stageOrder: 0 }));
  assert.deepEqual(client.calls, [['moveDeal', { id: 'd1', stageId: 's-lead', stageOrder: 0 }]]);
});

test('move with pipelineId moves the deal to that pipeline after checking the stage', async () => {
  const client = fakeClient();
  ok(await call(client, 'move', { id: 'd1', stageId: 's2-won', stageOrder: 2, pipelineId: 'p2' }));
  assert.deepEqual(client.calls, [
    ['getDeal', 'd1'],
    ['getStages', 'ws1', 'p2'],
    ['moveDeal', { id: 'd1', stageId: 's2-won', stageOrder: 2, pipelineId: 'p2' }],
  ]);

  const wrong = fakeClient();
  const res = await call(wrong, 'move', { id: 'd1', stageId: 's-lead', stageOrder: 0, pipelineId: 'p2' });
  assert.equal(res.isError, true);
  assert.ok(!wrong.calls.some(([name]) => name === 'moveDeal'));
});

test('deals describe shows the pipeline ops and pipelineId', async () => {
  const res = await callTool({}, 'deals', { operation: 'describe' });
  const text = res.content[0].text;
  for (const key of ['list_pipelines', 'create_pipeline', 'pipelineId']) {
    assert.ok(text.includes(key), `${key} missing from describe`);
  }
});
