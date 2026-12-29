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
  assert.match(result.content[0].text, /Display \| Mode \| Assigned content/);
  assert.match(result.content[0].text, /screen-one \| unknown \| not_authorised/);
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

test('Melbourne schedule uses inclusive start, exclusive end, and hides ungranted titles', async () => {
  const { describeDisplay } = await import('../functions/robot-read.mjs');
  const device = { mode: 'schedule', schedule: {
    timezone: 'Australia/Melbourne',
    fallback: { contentId: 'fallback', name: 'Fallback' },
    entries: [{ day: 'Wednesday', startTime: '18:00', endTime: '21:15',
      contentId: 'night', name: 'Night', source: { url: 'private' } }],
  }};
  const at = (time, contentIds) => describeDisplay(device, { contentIds }, new Date('2026-12-30T' + time + ':00+11:00'));
  assert.equal(at('17:59', ['fallback']).desiredTitle, 'Fallback');
  assert.equal(at('18:00', ['night']).desiredTitle, 'Night');
  assert.equal(at('21:15', ['fallback']).assignment, 'schedule_fallback');
  const hidden = at('19:00', []);
  assert.equal(hidden.contentStatus, 'not_authorised');
  assert.equal(hidden.desiredTitle, null);
  assert.doesNotMatch(JSON.stringify(hidden), /private|Night|night/);
});
