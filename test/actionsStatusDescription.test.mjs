import { test } from 'node:test';
import assert from 'node:assert/strict';
import { callTool } from 'exponential-mcp/tools';

test('actions update description no longer calls status COMPLETED and kanbanStatus DONE equivalent', async () => {
  const res = await callTool({}, 'actions', { operation: 'describe', params: { operation: 'update' } });
  const text = res.content[0].text;
  assert.doesNotMatch(text, /status COMPLETED or kanbanStatus DONE/);
  assert.match(text, /moves to Done/);
  assert.match(text, /To do/);
});
