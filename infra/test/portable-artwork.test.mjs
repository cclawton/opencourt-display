import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { createHandler } from '../functions/control-api.mjs';

const contentId = 'legacy-image';
const local = { type: 'image', url: 'poster.png' };
const legacy = { contentId, type: 'image', provider: 'image', status: 'ready', title: 'Poster', source: local, createdAt: '2026-01-01' };
const deviceId = 'fixture-tv';
const devicePath = `/admin/devices/${deviceId}`;
const device = { deviceId, revision: 3, schemaVersion: 1, source: local, defaultSource: local, mode: 'manual' };
const image = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGOQDOwBAAF9APfUDX6LAAAAAElFTkSuQmCC', 'base64');
const digest = createHash('sha256').update(image).digest('hex');
const upload = { contentId, title: 'Poster', mimeType: 'image/png', byteSize: image.length, width: 1, height: 1, sha256: digest };
const schedule = { fallbackContentId: contentId, entries: [{ day: 'Monday', startTime: '12:00', endTime: '13:00', contentId }] };
const hosted = { type: 'image', url: 'https://assets.example.test/poster.png', mimeType: 'image/png', expectedWidth: 1, expectedHeight: 1, byteSize: image.length, sha256: digest };

function fixture(initial = legacy) {
  let savedContent = initial;
  let savedDevice = device;
  let objectMatches = false;
  const updates = [];
  const handler = createHandler({
    getDevice: async () => savedDevice,
    getContent: async (id) => id === contentId ? savedContent : undefined,
    listContent: async () => [savedContent],
    putContent: async (record) => { savedContent = record; },
    updateDevice: async ({ item }) => { updates.push(item); savedDevice = item; },
    createUploadUrl: async () => 'https://upload.example.test/signed',
    headAsset: async ({ mimeType, byteSize, checksumBase64 }) => ({ mimeType, byteSize, checksumBase64: objectMatches ? checksumBase64 : 'wrong' }),
    reportDeviceStatus: async (_id, _token, diagnostics) => { savedDevice = { ...savedDevice, diagnostics }; },
    verifyToken: async () => ({ email: 'admin@example.test', sub: 'test', role: 'admin' }),
  });
  const request = (rawPath, method = 'GET', body, token = 'fixture-admin') => handler({
    rawPath, requestContext: { http: { method } }, headers: { authorization: `Bearer ${token}` },
    body: body && JSON.stringify(body),
  });
  return { request, updates, verifyUpload: () => { objectMatches = true; } };
}

const bodyOf = (result) => JSON.parse(result.body);
const show = { action: 'show_content', contentId };

test('blocks newly sharing local or unverified images but keeps device-provisioned fallback', async () => {
  for (const source of [local, { ...hosted, sha256: undefined }, { ...hosted, expectedHeight: undefined }, { ...hosted, byteSize: 0 }]) {
    const { request, updates } = fixture({ ...legacy, source });
    const library = await request('/admin/content');
    assert.equal(bodyOf(library).content[0].requiresImageReplacement, true);
    assert.equal((await request(`${devicePath}/actions`, 'POST', show)).statusCode, 409);
    assert.equal((await request(`${devicePath}/schedule`, 'PUT', schedule)).statusCode, 409);
    assert.equal((await request('/admin/content', 'POST', { title: 'Fixture show', type: 'image_slideshow', imageContentIds: [contentId], durationSeconds: 10 })).statusCode, 409);
    assert.deepEqual(updates, []);
    assert.equal((await request(`${devicePath}/actions`, 'POST', { action: 'show_honours' })).statusCode, 200);
    assert.deepEqual(updates[0].source, local);
  }
});

test('only verified replacement makes the same library ID portable for selection and schedules', async (t) => {
  const oldBase = process.env.ASSET_PUBLIC_BASE_URL;
  process.env.ASSET_PUBLIC_BASE_URL = 'https://assets.example.test';
  t.after(() => {
    if (oldBase === undefined) delete process.env.ASSET_PUBLIC_BASE_URL;
    else process.env.ASSET_PUBLIC_BASE_URL = oldBase;
  });
  const { request, updates, verifyUpload } = fixture();
  const pending = await request('/admin/content/images/uploads', 'POST', upload);
  assert.equal(pending.statusCode, 201);
  assert.deepEqual(bodyOf(pending).content.source, local);
  assert.equal(bodyOf(pending).content.provider, legacy.provider);
  assert.equal((await request(`/admin/content/${contentId}/complete`, 'POST')).statusCode, 409);
  assert.equal((await request(`${devicePath}/actions`, 'POST', show)).statusCode, 409);
  assert.deepEqual(updates, []);
  verifyUpload();
  const completed = await request(`/admin/content/${contentId}/complete`, 'POST');
  assert.equal(completed.statusCode, 200);
  const migrated = bodyOf(completed).content;
  assert.equal(migrated.contentId, contentId);
  assert.equal(migrated.createdAt, legacy.createdAt);
  assert.equal(migrated.requiresImageReplacement, false);
  assert.match(migrated.source.url, /^https:\/\/assets\.example\.test\/display-assets\/legacy-image\/.+\.png$/);
  assert.deepEqual(migrated.source, { ...hosted, url: migrated.source.url });
  assert.equal((await request(`${devicePath}/actions`, 'POST', show)).statusCode, 200);
  assert.deepEqual(bodyOf(await request(`/devices/${deviceId}/config`)).source, migrated.source);
  assert.deepEqual(updates[0].defaultSource, local);
  assert.equal((await request(`${devicePath}/schedule`, 'PUT', schedule)).statusCode, 200);
  assert.deepEqual(updates[1].schedule.entries[0], { ...schedule.entries[0], name: legacy.title, source: migrated.source });
});

test('older verified uploads with item-level size still work without replacement', async () => {
  const { request, updates } = fixture({ ...legacy, provider: 'uploaded_image', byteSize: hosted.byteSize,
    source: { ...hosted, byteSize: undefined } });
  assert.equal(bodyOf(await request('/admin/content')).content[0].requiresImageReplacement, false);
  assert.equal((await request(`${devicePath}/actions`, 'POST', show)).statusCode, 200);
  assert.deepEqual(updates[0].source, hosted);
});

test('authenticated heartbeat can report a specific rejected revision without changing desired config', async () => {
  const statusToken = 'fixture-player';
  const tokenHash = createHash('sha256').update(statusToken).digest('hex');
  const record = { ...device, statusTokenHash: tokenHash };
  let report;
  const handler = createHandler({
    getDevice: async () => ({ ...record, diagnostics: report }),
    verifyToken: async () => ({ email: 'admin@example.test', role: 'admin' }),
    reportDeviceStatus: async (id, token, diagnostics) => {
      assert.equal(id, deviceId);
      assert.equal(token, statusToken);
      report = diagnostics;
    },
  });
  const request = (rawPath, method, token, value) => handler({ rawPath, requestContext: { http: { method } }, headers: { authorization: `Bearer ${token}` }, body: value && JSON.stringify(value) });
  const path = `/devices/${deviceId}/status`;
  assert.equal((await request(path, 'POST', statusToken, { revision: 2, rejectedRevision: 3, rawError: 'private file path' })).statusCode, 200);
  const admin = bodyOf(await request(devicePath, 'GET', 'admin')).device;
  assert.equal(admin.revision, 3);
  assert.equal(admin.diagnostics.revision, 2);
  assert.equal(admin.diagnostics.rejectedRevision, 3);
  assert.equal(admin.diagnostics.rawError, undefined);
  assert.equal(bodyOf(await request(`/devices/${deviceId}/config`, 'GET', 'unused')).diagnostics, undefined);
  await request(path, 'POST', statusToken, { revision: 3, rejectedRevision: '<invalid>' });
  assert.equal(report.rejectedRevision, undefined);
});
