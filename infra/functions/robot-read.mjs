import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';

const identifier = z.string().regex(/^[a-z0-9][a-z0-9-]{1,63}$/);
const empty = z.strictObject({});
const readOnly = { readOnlyHint: true, destructiveHint: false, openWorldHint: false };

function displaySummary(displays) {
  const cell = value => String(value).replace(/[|\r\n]/g, ' ');
  const rows = displays.map(display => {
    const mode = display.assignment === 'schedule_fallback' ? 'Schedule (fallback)' :
      display.assignment === 'schedule_slot' ? 'Schedule (active slot)' :
      display.mode === 'manual' ? 'Manual' : display.mode;
    return [display.name, mode, display.desiredTitle ?? display.contentStatus, display.lastConnectedAt ?? 'Unknown']
      .map(cell).join(' | ');
  });
  return ['Display | Mode | Assigned content | Last connected (UTC)', '--- | --- | --- | ---', ...rows,
    'Configured assignments only. Physical output is unverified.'].join('\n');
}

function resolveSelection(device, now) {
  if (device.mode !== 'schedule') return { selection: device.activeSelection, assignment: 'manual' };
  const schedule = device.schedule;
  if (!schedule?.timezone || !Array.isArray(schedule.entries)) return { assignment: 'schedule_unavailable' };
  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: schedule.timezone, weekday: 'long', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    }).formatToParts(now);
    const { weekday, hour, minute } = Object.fromEntries(parts.map(part => [part.type, part.value]));
    const time = hour + ':' + minute;
    const slot = schedule.entries.find(entry => entry.day === weekday &&
      entry.startTime <= time && time < entry.endTime);
    return {
      selection: slot ?? schedule.fallback,
      assignment: slot ? 'schedule_slot' : 'schedule_fallback',
      ...(slot && { slot: { day: weekday, startTime: slot.startTime, endTime: slot.endTime } }),
      timezone: schedule.timezone,
    };
  } catch {
    return { assignment: 'schedule_unavailable' };
  }
}

export function describeDisplay(device, grant, now = new Date()) {
  const { selection, ...schedule } = resolveSelection(device, now);
  const visible = Boolean(selection?.contentId && (grant.allContent || grant.contentIds.includes(selection.contentId)));
  return {
    id: device.deviceId,
    name: device.displayName ?? device.name ?? device.deviceId,
    mode: device.mode ?? 'unknown',
    desiredRevision: device.revision,
    ...schedule,
    contentStatus: !selection ? 'assignment_unavailable' :
      !selection.contentId ? 'no_library_id' : !visible ? 'not_authorised' :
      selection.name ? 'assigned' : 'title_unavailable',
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
        return { structuredContent: result, content: [{ type: 'text', text: result.displays ? displaySummary(result.displays) : JSON.stringify(result) }] };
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
  register('list_displays', 'Show each display by name with Mode, assigned content and last connection in the same table. Distinguish scheduled slots from fallback content.', empty,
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
      .filter(item => item.status === 'ready' && (grant.allContent || grant.contentIds.includes(item.contentId)))
      .map(item => ({ id: item.contentId, title: item.title, type: item.type }))
      .sort((a, b) => a.id.localeCompare(b.id)) }));
  return server;
}
