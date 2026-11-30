import { test } from 'node:test';
import assert from 'node:assert/strict';
import { listTools } from 'exponential-mcp/tools';

test('the pages tool tells agents every page carries its web url', () => {
  const tool = listTools().find((t) => t.name === 'pages');
  assert.match(tool.description, /carries `url`/);
});
