import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';

const identifier = z.string().regex(/^[a-z0-9][a-z0-9-]{1,63}$/);
const empty = z.strictObject({});
const readOnly = { readOnlyHint: true, destructiveHint: false, openWorldHint: false };

function describeDisplay(device, grant) {
  const selection = device.activeSelection;
  const visible = grant.contentIds.includes(selection?.contentId);
  return {
    id: device.deviceId,
    name: device.name ?? device.displayName ?? device.deviceId,
    mode: device.mode ?? 'unknown',
    desiredRevision: device.revision,
    desiredContentId: visible ? selection.contentId : null,
    desiredTitle: visible ? selection.name ?? null : null,
    lastConnectedAt: device.lastConnectedAt ?? null,
    reportedRevision: device.diagnostics?.revision ?? null,
    visualStatus: 'unverified',
  };
}

// The host must verify a fresh, audience-bound grant on every call.
export function createReadServer({ authorize, listDevices, getDevice, listContent, oauthScope = 'opencourt/read' }) {
  const server = new McpServer({ name: 'OpenCourt', version: '0.1.0' });
  function register(name, description, inputSchema, read) {
    const securitySchemes = [{ type: 'oauth2', scopes: [oauthScope] }];
    server.registerTool(name, { description, inputSchema, annotations: readOnly,
      _meta: { securitySchemes } }, async input => {
      try {
        const grant = await authorize();
        if (!grant?.subject || !grant.club || !Array.isArray(grant.scopes) || !grant.scopes.includes('opencourt/read') ||
            !['admin', 'convenor'].includes(grant.role) ||
            !Array.isArray(grant.deviceIds) || !Array.isArray(grant.contentIds))
          return failure('Access denied');
        const data = await read(grant, input);
        if (!data) return failure('Display unavailable');
        const result = { asOf: new Date().toISOString(), ...data };
        return { structuredContent: result, content: [{ type: 'text', text: JSON.stringify(result) }] };
      } catch {
        return failure('Unable to read OpenCourt. Try again.');
      }
    });
  }
  function failure(text) {
    return { isError: true, content: [{ type: 'text', text }] };
  }
  register('get_connection', 'Identify the connected club and permissions.', empty,
    grant => ({ club: grant.club, role: grant.role, access: 'read-only' }));
  register('list_displays', 'List authorised displays and their intended content. A heartbeat does not verify the screen.', empty,
    async grant => ({ displays: (await listDevices(grant))
      .filter(device => grant.deviceIds.includes(device.deviceId))
      .map(device => describeDisplay(device, grant)).sort((a, b) => a.id.localeCompare(b.id)) }));
  register('get_display_status', 'Compare desired and reported revisions for a display. Physical output is unverified.',
    z.strictObject({ deviceId: identifier }), async (grant, { deviceId }) => {
      if (!grant.deviceIds.includes(deviceId)) return;
      const device = await getDevice(deviceId);
      if (device?.deviceId === deviceId) return { display: describeDisplay(device, grant) };
    });
  register('list_content', 'List authorised, ready library items without source URLs.', empty,
    async grant => ({ items: (await listContent(grant))
      .filter(item => item.status === 'ready' && grant.contentIds.includes(item.contentId))
      .map(item => ({ id: item.contentId, title: item.title, type: item.type }))
      .sort((a, b) => a.id.localeCompare(b.id)) }));
  return server;
}
