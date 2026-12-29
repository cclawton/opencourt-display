import test from 'node:test';
import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createReadServer } from '../functions/robot-read.mjs';

test('MCP reads enforce grants, project safe fields and recheck revocation', async t => {
  const grant = { subject: 'person', club: 'Example', role: 'convenor',
    scopes: ['opencourt/read'], deviceIds: ['screen-one'], contentIds: ['poster'] };
  const device = { deviceId: 'screen-one', revision: 8, statusTokenHash: 'secret',
    activeSelection: { contentId: 'other', name: 'private title' },
    diagnostics: { revision: 7, network: { primaryIp: 'private' } } };
  let reads = 0;
  const server = createReadServer({
    authorize: async () => grant,
    listDevices: async () => [device, { deviceId: 'screen-two' }],
    getDevice: async () => { reads++; return device; },
    listContent: async () => [
      { contentId: 'poster', title: 'Poster', status: 'ready', source: { url: 'secret' } },
      { contentId: 'other', status: 'ready' },
    ],
  });
  const client = new Client({ name: 'test', version: '1' });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  await client.connect(b);
  t.after(async () => { await client.close(); await server.close(); });
  const tools = (await client.listTools()).tools;
  assert.equal(tools.length, 4);
  assert.ok(tools.every(tool => tool.annotations.readOnlyHint));
  const call = (name, args = {}) => client.callTool({ name, arguments: args });
  const result = await call('list_displays');
  assert.equal(result.structuredContent.displays.length, 1);
  assert.equal(result.structuredContent.displays[0].reportedRevision, 7);
  assert.equal(result.structuredContent.displays[0].visualStatus, 'unverified');
  assert.doesNotMatch(JSON.stringify(result), /secret|private|screen-two/);
  assert.equal((await call('get_display_status', { deviceId: 'screen-two' })).isError, true);
  assert.equal(reads, 0);
  assert.equal((await call('get_display_status', { deviceId: 'screen-one' })).structuredContent.display.desiredRevision, 8);
  assert.equal((await call('list_content')).structuredContent.items.length, 1);
  assert.equal((await call('list_content', { url: 'https://example.org' })).isError, true);
  grant.scopes = [];
  assert.equal((await call('list_displays')).isError, true);
});
