import test from 'node:test';
import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

test('MCP stdio handshake, query constraints and logged-out state without starting Chrome', async t => {
  const client = new Client({ name: 'mail-test', version: '1' });
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [fileURLToPath(new URL('../server.mjs', import.meta.url))],
    cwd: tmpdir(), // MCP clients can start the server from outside the checkout.
  });
  t.after(() => client.close());
  await client.connect(transport);
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map(tool => tool.name).sort(),
    ['buaa_mail_close', 'buaa_mail_compose', 'buaa_mail_connect', 'buaa_mail_list', 'buaa_mail_open', 'buaa_mail_read',
      'buaa_mail_read_status', 'buaa_mail_send']);
  const send = tools.find(t => t.name === 'buaa_mail_send');
  assert.ok(send.annotations.destructiveHint);
  assert.equal(send.annotations.idempotentHint, false);
  for (const tool of tools) {
    assert.equal(tool.inputSchema.additionalProperties, false);
    assert.doesNotMatch(Object.keys(tool.inputSchema.properties).join(','), /token|password|approve|confirm|html|host/i);
  }
  const check = args => client.callTool({ name: 'buaa_mail_read_status', arguments: args });
  for (const args of [{}, { subject: ' ' }, { recipient: 'teacher' },
    { page: 0, subject: 'test' }, { limit: 21, subject: 'test' }, { subject: 'test', url: 'ignored' }]) {
    assert.equal((await check(args)).isError, true);
  }
  const result = await check({ subject: '答辩' });
  assert.equal(result.isError, true);
  assert.match(result.structuredContent.error, /buaa_mail_open/);
  for (const [name, args] of [['buaa_mail_read', { message_id: 'latest' }], ['buaa_mail_list', {}],
    ['buaa_mail_send', { recipient: 'test@example.org', subject: 'demo', body: 'hello' }]]) {
    const response = await client.callTool({ name, arguments: args });
    assert.equal(response.isError, true);
    assert.match(response.structuredContent.error, /buaa_mail_connect/);
  }
  const extra = await client.callTool({ name: 'buaa_mail_connect', arguments: { password: 'test-only' } });
  assert.ok(extra.isError);
  assert.doesNotMatch(JSON.stringify(extra), /test-only/);
  for (const args of [{}, { subject: 'test' }, { draft_id: 'f'.repeat(32), body: 'modified' }]) {
    const rejected = await client.callTool({ name: 'buaa_mail_send', arguments: args });
    assert.match(rejected.structuredContent.error, /草稿编号/);
  }
  assert.equal((await client.callTool({ name: 'buaa_mail_close', arguments: {} })).isError, false);
});
