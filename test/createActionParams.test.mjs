import { test } from 'node:test';
import assert from 'node:assert/strict';
import { callTool, listTools } from 'exponential-mcp/tools';

function fakeClient(project = null) {
  const calls = [];
  return {
    calls,
    client: {
      action: {
        quickCreate: {
          mutate: async (input) => {
            calls.push(input);
            return {
              success: true,
              url: 'https://example.test/actions?actionId=a1',
              action: { id: 'a1', name: 'Buy hinges', project },
            };
          },
        },
      },
    },
  };
}

test('create_action forwards workspaceId and projectId to quickCreate', async () => {
  const client = fakeClient({ id: 'p1', name: 'Kitchen' });
  const res = await callTool(client, 'create_action', {
    text: 'buy hinges for kitchen project',
    workspaceId: 'ws1',
    projectId: 'p1',
  });
  assert.equal(res.isError, undefined, res.content?.[0]?.text);
  assert.deepEqual(client.calls, [{ name: 'buy hinges for kitchen project', workspaceId: 'ws1', projectId: 'p1' }]);
  assert.match(res.content[0].text, /Project: Kitchen \(ID: p1\)/);
});

test('create_action sends only the text when no workspace or project is given', async () => {
  const client = fakeClient();
  await callTool(client, 'create_action', { text: 'buy hinges' });
  assert.deepEqual(client.calls, [{ name: 'buy hinges' }]);
});

test('create_action advertises workspaceId and projectId', () => {
  const tool = listTools().find((t) => t.name === 'create_action');
  assert.ok(tool.inputSchema.properties.workspaceId);
  assert.ok(tool.inputSchema.properties.projectId);
  assert.match(tool.description, /ONE workspace/);
});
