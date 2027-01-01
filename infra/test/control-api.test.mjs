import assert from 'node:assert/strict';
import test from 'node:test';

import { createHandler } from '../functions/control-api.mjs';
import { validateDeviceConfig } from '../scripts/put-device-config.mjs';

const item = {
  schemaVersion: 1,
  deviceId: 'honours-board-tv',
  revision: 7,
  pollIntervalSeconds: 60,
  source: { type: 'image', url: 'honours-board.jpg' },
  defaultSource: { type: 'image', url: 'honours-board.jpg' },
  activeSelection: { kind: 'honours', name: 'Honours board' },
  updatedAt: '2026-09-27T00:00:00.000Z',
  updatedBy: 'admin@example.test',
};

const programme = {
  programmeId: 'sat-am',
  name: 'Saturday Morning',
  shortName: 'Sat AM',
  day: 'Saturday',
  startTime: '07:00',
  endTime: '12:30',
  activities: ['Juniors'],
  source: {
    type: 'google_slides',
    url: 'https://docs.google.com/presentation/d/e/example/pub?start=true',
    title: 'Saturday Morning court allocations',
  },
  sortOrder: 1,
};

const asset = {
  assetId: '11111111-1111-4111-8111-111111111111',
  name: '2026 honours board',
  mimeType: 'image/png',
  byteSize: 12345,
  width: 3840,
  height: 2160,
  objectKey: 'display-assets/11111111-1111-4111-8111-111111111111.png',
  publicUrl:
    'https://display.example/display-assets/11111111-1111-4111-8111-111111111111.png',
  sha256: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
  checksumBase64: 'qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqo=',
  status: 'ready',
  createdAt: '2026-09-27T01:00:00.000Z',
  createdBy: 'admin@example.test',
};

const hostedImage = (name) => ({
  type: 'image',
  url: `https://display.example/display-assets/${name}.png`,
  mimeType: asset.mimeType,
  sha256: asset.sha256,
  expectedWidth: asset.width,
  expectedHeight: asset.height,
  byteSize: asset.byteSize,
});

const content = {
  contentId: 'sat-am',
  title: 'Saturday Morning',
  type: 'slideshow',
  provider: 'google_slides',
  status: 'ready',
  source: programme.source,
  createdAt: '2026-09-27T01:00:00.000Z',
  createdBy: 'admin@example.test',
  updatedAt: '2026-09-27T01:00:00.000Z',
  updatedBy: 'admin@example.test',
};

function event(path, headers = {}, method = 'GET', body) {
  return {
    rawPath: path,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    requestContext: { http: { method } },
  };
}

function dependencies(overrides = {}) {
  return {
    getDevice: async () => item,
    getProgramme: async () => programme,
    listProgrammes: async () => [programme],
    getAsset: async () => asset,
    listAssets: async () => [asset],
    putAsset: async () => undefined,
    completeAsset: async () => undefined,
    createUploadUrl: async () => 'https://uploads.example/signed',
    headAsset: async (value) => ({
      byteSize: value.byteSize,
      mimeType: value.mimeType,
      checksumBase64: value.checksumBase64,
    }),
    getContent: async () => content,
    listContent: async () => [content],
    putContent: async () => undefined,
    deleteContent: async () => undefined,
    listDevices: async () => [item],
    updateDevice: async () => undefined,
    verifyToken: async (token) => {
      if (token !== 'valid-token') throw new Error('unexpected token');
      return {
        sub: 'google-subject',
        email: 'admin@example.test',
        name: 'Club Admin',
      };
    },
    now: () => '2026-09-27T01:02:03.000Z',
    newContentId: () => 'new-slideshow',
    ...overrides,
  };
}

test('returns only public device configuration with an ETag', async () => {
  const result = await createHandler(dependencies())(
    event('/devices/honours-board-tv/config'),
  );
  assert.equal(result.statusCode, 200);
  assert.equal(result.headers.etag, '"honours-board-tv-7"');
  assert.equal(result.headers['access-control-allow-origin'], undefined);
  assert.deepEqual(JSON.parse(result.body), {
    schemaVersion: 1,
    deviceId: 'honours-board-tv',
    revision: 7,
    pollIntervalSeconds: 60,
    source: item.source,
    mode: 'manual',
    schedule: null,
  });
});

test('exchanges a Google credential for a persistent control-room session', async () => {
  const result = await createHandler(
    dependencies({
      exchangeSession: async (token) => {
        assert.equal(token, 'google-token');
        return {
          token: 'ocs_session-token',
          expiresAt: '2026-12-26T01:02:03.000Z',
        };
      },
    }),
  )(event('/auth/session', { authorization: 'Bearer google-token' }, 'POST'));
  assert.equal(result.statusCode, 201);
  assert.deepEqual(JSON.parse(result.body), {
    token: 'ocs_session-token',
    expiresAt: '2026-12-26T01:02:03.000Z',
  });
});

test('revokes the current control-room session', async () => {
  let revoked = '';
  const result = await createHandler(
    dependencies({
      revokeSession: async (token) => {
        revoked = token;
      },
    }),
  )(event('/auth/session', { authorization: 'Bearer ocs_session' }, 'DELETE'));
  assert.equal(result.statusCode, 200);
  assert.equal(revoked, 'ocs_session');
});

test('returns 304 when the device already has the revision', async () => {
  const result = await createHandler(dependencies())(
    event('/devices/honours-board-tv/config', {
      'if-none-match': '"honours-board-tv-7"',
    }),
  );
  assert.equal(result.statusCode, 304);
  assert.equal(result.body, undefined);
});

test('accepts authenticated device diagnostics without exposing them publicly', async () => {
  let report;
  const handler = createHandler(
    dependencies({
      reportDeviceStatus: async (...values) => {
        report = values;
      },
    }),
  );
  const payload = {
    hardware: {
      model: 'Raspberry Pi 5 Model B',
      architecture: 'aarch64',
      cpuCount: 4,
      memoryMiB: 4096,
      storageTotalGiB: 32,
      storageFreeGiB: 20,
    },
    system: {
      hostname: 'opencourt-honours',
      operatingSystem: 'Raspberry Pi OS',
      kernel: '6.6.0',
      uptimeSeconds: 3600,
      playerVersion: '2026-10-03',
    },
    network: { primaryIp: '192.168.1.42' },
    revision: 7,
  };
  const result = await handler(
    event(
      '/devices/honours-board-tv/status',
      { authorization: 'Bearer device-secret-token' },
      'POST',
      payload,
    ),
  );
  assert.equal(result.statusCode, 200);
  assert.equal(report[0], 'honours-board-tv');
  assert.equal(report[1], 'device-secret-token');
  assert.equal(report[2].network.primaryIp, '192.168.1.42');
  assert.equal(report[3], '2026-09-27T01:02:03.000Z');
  const publicResult = await handler(event('/devices/honours-board-tv/config'));
  assert.equal(JSON.parse(publicResult.body).diagnostics, undefined);
});

test('requires a bearer credential for every admin route', async () => {
  const handler = createHandler(dependencies());
  assert.equal((await handler(event('/admin/programmes'))).statusCode, 401);
  assert.equal(
    (await handler(event('/admin/devices/honours-board-tv'))).statusCode,
    401,
  );
  assert.equal(
    (
      await handler(
        event('/admin/devices/honours-board-tv/actions', {}, 'POST', {
          action: 'refresh',
        }),
      )
    ).statusCode,
    401,
  );
  assert.equal((await handler(event('/admin/content'))).statusCode, 401);
  assert.equal((await handler(event('/admin/honours-board'))).statusCode, 401);
});

test('limits convenors to display and schedule management', async () => {
  const handler = createHandler(
    dependencies({
      verifyToken: async () => ({
        sub: 'convenor-id',
        email: 'convenor:example',
        name: 'Craig',
        role: 'convenor',
      }),
    }),
  );
  const headers = { authorization: 'Bearer valid-token' };
  assert.equal(
    (await handler(event('/admin/content', headers))).statusCode,
    200,
  );
  assert.equal(
    (await handler(event('/admin/devices/honours-board-tv', headers)))
      .statusCode,
    200,
  );
  assert.equal(
    (await handler(event('/admin/content', headers, 'POST', {}))).statusCode,
    403,
  );
  assert.equal(
    (
      await handler(
        event('/admin/devices/honours-board-tv/schedule', headers, 'PUT', {
          fallbackContentId: 'sat-am',
          entries: [],
        }),
      )
    ).statusCode,
    200,
  );
  assert.equal(
    (await handler(event('/admin/convenors', headers))).statusCode,
    403,
  );
  assert.equal(
    (await handler(event('/admin/honours-board', headers))).statusCode,
    403,
  );
  assert.equal(
    (
      await handler(
        event('/admin/devices/honours-board-tv/actions', headers, 'POST', {
          action: 'refresh',
        }),
      )
    ).statusCode,
    200,
  );
  assert.equal(
    (
      await handler(
        event('/admin/devices/honours-board-tv/actions', headers, 'POST', {
          action: 'show_honours',
        }),
      )
    ).statusCode,
    403,
  );
});

test('lists public names and lets admins manage no more than five convenors', async () => {
  const users = [
    {
      Username: 'convenor_1',
      Enabled: true,
      Attributes: [
        { Name: 'name', Value: 'Craig' },
        { Name: 'phone_number', Value: '+61404198867' },
        { Name: 'email', Value: 'craig@example.test' },
      ],
    },
  ];
  let created;
  const handler = createHandler(
    dependencies({
      listAdministrators: async () => [
        { email: 'admin-one@example.test' },
        { email: 'admin-two@example.test' },
      ],
      listConvenors: async () => users,
      createConvenor: async (value) => {
        created = value;
        return users[0];
      },
    }),
  );
  const publicResult = await handler(event('/auth/convenors'));
  assert.deepEqual(JSON.parse(publicResult.body), {
    convenors: [
      {
        username: 'convenor_1',
        name: 'Craig',
        deliveryMethods: ['sms', 'email'],
      },
    ],
  });
  const adminResult = await handler(
    event('/admin/convenors', { authorization: 'Bearer valid-token' }),
  );
  assert.deepEqual(JSON.parse(adminResult.body), {
    administrators: [
      { email: 'admin-one@example.test' },
      { email: 'admin-two@example.test' },
    ],
    convenors: [
      {
        username: 'convenor_1',
        name: 'Craig',
        phoneNumber: '+61404198867',
        email: 'craig@example.test',
        deliveryMethods: ['sms', 'email'],
        enabled: true,
      },
    ],
  });
  const result = await handler(
    event('/admin/convenors', { authorization: 'Bearer valid-token' }, 'POST', {
      name: 'Craig',
      phoneNumber: '+61404198867',
      email: 'craig@example.test',
    }),
  );
  assert.equal(result.statusCode, 201);
  assert.deepEqual(created, {
    name: 'Craig',
    phoneNumber: '+61404198867',
    email: 'craig@example.test',
  });
});

test('lists, creates and edits generic content', async () => {
  const writes = [];
  const handler = createHandler(
    dependencies({ putContent: async (...args) => writes.push(args) }),
  );
  const headers = { authorization: 'Bearer valid-token' };
  const listResult = await handler(event('/admin/content', headers));
  assert.equal(listResult.statusCode, 200);
  assert.equal(
    JSON.parse(listResult.body).content[0].title,
    'Saturday Morning',
  );

  const createResult = await handler(
    event('/admin/content', headers, 'POST', {
      type: 'slideshow',
      title: 'Friday Social',
      url: 'https://docs.google.com/presentation/d/example/edit',
    }),
  );
  assert.equal(createResult.statusCode, 201);
  assert.equal(
    writes[0][0].source.url,
    'https://docs.google.com/presentation/d/example/preview?start=true&loop=true&delayms=10000&rm=minimal',
  );
  assert.equal(writes[0][1], true);

  const editResult = await handler(
    event('/admin/content/sat-am', headers, 'PUT', {
      title: 'Saturday Juniors',
      url: 'https://docs.google.com/presentation/d/e/published/pub',
    }),
  );
  assert.equal(editResult.statusCode, 200);
  assert.equal(writes[1][0].title, 'Saturday Juniors');
  assert.equal(writes[1][1], false);
});

test('creates and completes a generic image upload, including replacement', async () => {
  process.env.ASSET_PUBLIC_BASE_URL = 'https://display.example';
  let storedContent;
  const imageContent = {
    contentId: 'honours-board',
    title: 'Honours Board',
    type: 'image',
    provider: 'local_image',
    status: 'ready',
    source: { type: 'image', url: 'honours-board.jpg' },
    createdAt: asset.createdAt,
    createdBy: asset.createdBy,
  };
  const handler = createHandler(
    dependencies({
      getContent: async () => storedContent ?? imageContent,
      putContent: async (value) => {
        storedContent = value;
      },
      newAssetId: () => '33333333-3333-4333-8333-333333333333',
    }),
  );
  const headers = { authorization: 'Bearer valid-token' };
  const createResult = await handler(
    event('/admin/content/images/uploads', headers, 'POST', {
      contentId: 'honours-board',
      title: 'Honours Board',
      mimeType: 'image/png',
      byteSize: 12345,
      width: 3840,
      height: 2160,
      sha256: asset.sha256,
    }),
  );
  assert.equal(createResult.statusCode, 201);
  assert.equal(
    JSON.parse(createResult.body).uploadHeaders['x-amz-checksum-sha256'],
    asset.checksumBase64,
  );
  assert.equal(storedContent.source.url, 'honours-board.jpg');
  assert.ok(
    storedContent.pendingUpload.objectKey.includes(
      '/33333333-3333-4333-8333-333333333333.png',
    ),
  );

  const completeResult = await handler(
    event('/admin/content/honours-board/complete', headers, 'POST', {}),
  );
  assert.equal(completeResult.statusCode, 200);
  assert.equal(
    storedContent.source.url,
    'https://display.example/display-assets/honours-board/33333333-3333-4333-8333-333333333333.png',
  );
  assert.equal(storedContent.pendingUpload, undefined);
});

test('deletes unused content and protects the currently displayed item', async () => {
  let deleted;
  const headers = { authorization: 'Bearer valid-token' };
  const freeHandler = createHandler(
    dependencies({
      listDevices: async () => [],
      deleteContent: async (id) => {
        deleted = id;
      },
    }),
  );
  assert.equal(
    (await freeHandler(event('/admin/content/sat-am', headers, 'DELETE')))
      .statusCode,
    200,
  );
  assert.equal(deleted, 'sat-am');

  const activeHandler = createHandler(
    dependencies({
      listDevices: async () => [{ ...item, source: content.source }],
    }),
  );
  const activeResult = await activeHandler(
    event('/admin/content/sat-am', headers, 'DELETE'),
  );
  assert.equal(activeResult.statusCode, 409);
  assert.equal(
    JSON.parse(activeResult.body).error,
    'content_is_currently_on_a_display',
  );

  const scheduledHandler = createHandler(
    dependencies({
      listDevices: async () => [
        {
          ...item,
          schedule: {
            fallback: { contentId: 'honours-board' },
            entries: [{ contentId: 'sat-am' }],
          },
        },
      ],
    }),
  );
  assert.equal(
    (await scheduledHandler(event('/admin/content/sat-am', headers, 'DELETE')))
      .statusCode,
    409,
  );
});

test('returns authenticated programme and device status', async () => {
  const handler = createHandler(dependencies());
  const headers = { authorization: 'Bearer valid-token' };
  const programmesResult = await handler(event('/admin/programmes', headers));
  const deviceResult = await handler(
    event('/admin/devices/honours-board-tv', headers),
  );
  assert.equal(programmesResult.statusCode, 200);
  assert.deepEqual(JSON.parse(programmesResult.body).programmes[0], {
    programmeId: 'sat-am',
    name: 'Saturday Morning',
    shortName: 'Sat AM',
    day: 'Saturday',
    startTime: '07:00',
    endTime: '12:30',
    activities: ['Juniors'],
  });
  assert.equal(JSON.parse(deviceResult.body).actor.email, 'admin@example.test');
});

test('creates, verifies and lists authenticated image uploads', async () => {
  process.env.ASSET_PUBLIC_BASE_URL = 'https://display.example';
  let pending;
  let completed;
  const handler = createHandler(
    dependencies({
      getAsset: async () => pending,
      listAssets: async () => [
        asset,
        {
          ...asset,
          assetId: '22222222-2222-4222-8222-222222222222',
          status: 'pending',
        },
      ],
      putAsset: async (value) => {
        pending = value;
      },
      completeAsset: async (value) => {
        completed = value;
        pending = value;
      },
      newAssetId: () => '33333333-3333-4333-8333-333333333333',
    }),
  );
  const headers = { authorization: 'Bearer valid-token' };

  const createResult = await handler(
    event('/admin/assets/uploads', headers, 'POST', {
      name: 'Corrected honours board.png',
      mimeType: 'image/png',
      byteSize: 12345,
      width: 3840,
      height: 2160,
      sha256:
        'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
    }),
  );
  assert.equal(createResult.statusCode, 201);
  assert.equal(pending.status, 'pending');
  assert.equal(pending.createdBy, 'admin@example.test');
  assert.equal(
    JSON.parse(createResult.body).uploadUrl,
    'https://uploads.example/signed',
  );

  const completeResult = await handler(
    event(
      '/admin/assets/33333333-3333-4333-8333-333333333333/complete',
      headers,
      'POST',
      {},
    ),
  );
  assert.equal(completeResult.statusCode, 200);
  assert.equal(completed.status, 'ready');

  const listResult = await handler(event('/admin/assets', headers));
  assert.equal(listResult.statusCode, 200);
  assert.equal(JSON.parse(listResult.body).assets.length, 1);
});

test('rejects unsafe image upload metadata and mismatched stored objects', async () => {
  const headers = { authorization: 'Bearer valid-token' };
  const handler = createHandler(
    dependencies({
      getAsset: async () => ({ ...asset, status: 'pending' }),
      headAsset: async () => ({
        byteSize: 999,
        mimeType: 'image/png',
        checksumBase64: asset.checksumBase64,
      }),
    }),
  );
  assert.equal(
    (
      await handler(
        event('/admin/assets/uploads', headers, 'POST', {
          name: 'x',
          mimeType: 'image/svg+xml',
          byteSize: 2,
          width: 10,
          height: 10,
          sha256: asset.sha256,
        }),
      )
    ).statusCode,
    400,
  );
  assert.equal(
    (
      await handler(
        event('/admin/assets/uploads', headers, 'POST', {
          name: 'x',
          mimeType: 'image/png',
          byteSize: 30_000_000,
          width: 3840,
          height: 2160,
          sha256: asset.sha256,
        }),
      )
    ).statusCode,
    400,
  );
  assert.equal(
    (
      await handler(
        event(
          '/admin/assets/11111111-1111-4111-8111-111111111111/complete',
          headers,
          'POST',
          {},
        ),
      )
    ).statusCode,
    409,
  );
});

test('show programme increments revision and records an audit event', async () => {
  let update;
  const handler = createHandler(
    dependencies({
      updateDevice: async (value) => {
        update = value;
      },
    }),
  );
  const result = await handler(
    event(
      '/admin/devices/honours-board-tv/actions',
      { authorization: 'Bearer valid-token' },
      'POST',
      { action: 'show_programme', programmeId: 'sat-am' },
    ),
  );
  assert.equal(result.statusCode, 200);
  assert.equal(update.previousRevision, 7);
  assert.equal(update.item.revision, 8);
  assert.equal(update.item.source.type, 'google_slides');
  assert.deepEqual(update.item.activeSelection, {
    kind: 'programme',
    programmeId: 'sat-am',
    name: 'Saturday Morning',
  });
  assert.equal(update.audit.actorEmail, 'admin@example.test');
});

test('saves a non-overlapping weekly schedule and returns to it', async () => {
  let update;
  const scheduleContent = {
    ...content,
    contentId: 'honours-board',
    title: 'Honours Board',
    type: 'image',
    source: hostedImage('honours-board'),
  };
  const handler = createHandler(
    dependencies({
      getContent: async (contentId) =>
        contentId === 'honours-board' ? scheduleContent : content,
      updateDevice: async (value) => {
        update = value;
      },
    }),
  );
  const headers = { authorization: 'Bearer valid-token' };
  const saved = await handler(
    event('/admin/devices/honours-board-tv/schedule', headers, 'PUT', {
      fallbackContentId: 'honours-board',
      entries: [
        {
          day: 'Monday',
          startTime: '17:10',
          endTime: '23:59',
          contentId: 'sat-am',
        },
      ],
    }),
  );
  assert.equal(saved.statusCode, 200);
  assert.equal(update.item.schedule.timezone, 'Australia/Melbourne');
  assert.equal(update.item.schedule.entries[0].name, 'Saturday Morning');

  const scheduledHandler = createHandler(
    dependencies({
      getDevice: async () => update.item,
      updateDevice: async (value) => {
        update = value;
      },
    }),
  );
  const result = await scheduledHandler(
    event('/admin/devices/honours-board-tv/actions', headers, 'POST', {
      action: 'return_to_schedule',
    }),
  );
  assert.equal(result.statusCode, 200);
  assert.equal(update.item.mode, 'schedule');
  assert.equal(update.item.source.url, scheduleContent.source.url);
});

test('show content selects any ready content item', async () => {
  let update;
  const handler = createHandler(
    dependencies({
      updateDevice: async (value) => {
        update = value;
      },
    }),
  );
  const result = await handler(
    event(
      '/admin/devices/honours-board-tv/actions',
      { authorization: 'Bearer valid-token' },
      'POST',
      { action: 'show_content', contentId: 'sat-am' },
    ),
  );
  assert.equal(result.statusCode, 200);
  assert.deepEqual(update.item.activeSelection, {
    kind: 'content',
    contentId: 'sat-am',
    contentType: 'slideshow',
    name: 'Saturday Morning',
  });
  assert.equal(update.item.source.type, 'google_slides');
});

test('refresh, event override and return-to-schedule produce safe revisions', async () => {
  const updates = [];
  const scheduledItem = {
    ...item,
    schedule: {
      timezone: 'Australia/Melbourne',
      fallback: {
        contentId: 'honours-board',
        name: 'Honours Board',
        source: item.source,
      },
      entries: [],
    },
  };
  const handler = createHandler(
    dependencies({
      getDevice: async () => scheduledItem,
      updateDevice: async (value) => updates.push(value),
    }),
  );
  const headers = { authorization: 'Bearer valid-token' };
  assert.equal(
    (
      await handler(
        event('/admin/devices/honours-board-tv/actions', headers, 'POST', {
          action: 'refresh',
        }),
      )
    ).statusCode,
    200,
  );
  assert.equal(
    (
      await handler(
        event('/admin/devices/honours-board-tv/actions', headers, 'POST', {
          action: 'set_event_override',
          programmeId: 'sat-am',
          eventName: 'Club Championships',
        }),
      )
    ).statusCode,
    200,
  );
  assert.equal(
    (
      await handler(
        event('/admin/devices/honours-board-tv/actions', headers, 'POST', {
          action: 'return_to_schedule',
        }),
      )
    ).statusCode,
    200,
  );
  assert.deepEqual(updates[0].item.source, item.source);
  assert.equal(updates[1].item.override.name, 'Club Championships');
  assert.equal(updates[2].item.source.type, 'image');
  assert.equal(updates[2].item.override, null);
});

test('shows arbitrary images and makes only exact 4K images the honours default', async () => {
  const updates = [];
  const handler = createHandler(
    dependencies({ updateDevice: async (value) => updates.push(value) }),
  );
  const headers = { authorization: 'Bearer valid-token' };
  assert.equal(
    (
      await handler(
        event('/admin/devices/honours-board-tv/actions', headers, 'POST', {
          action: 'show_image',
          assetId: asset.assetId,
        }),
      )
    ).statusCode,
    200,
  );
  assert.equal(updates[0].item.source.url, asset.publicUrl);
  assert.equal(updates[0].item.defaultSource.url, 'honours-board.jpg');
  assert.equal(
    (
      await handler(
        event('/admin/devices/honours-board-tv/actions', headers, 'POST', {
          action: 'set_honours_image',
          assetId: asset.assetId,
        }),
      )
    ).statusCode,
    200,
  );
  assert.equal(updates[1].item.defaultSource.url, asset.publicUrl);
  assert.equal(updates[1].item.defaultSource.expectedWidth, 3840);
  assert.equal(updates[1].item.defaultSource.expectedHeight, 2160);
});

test('rejects unsupported methods, malformed bodies and unknown routes', async () => {
  const handler = createHandler(dependencies());
  const headers = { authorization: 'Bearer valid-token' };
  assert.equal(
    (await handler(event('/devices/honours-board-tv/config', {}, 'PUT')))
      .statusCode,
    404,
  );
  assert.equal(
    (
      await handler(
        event('/admin/devices/honours-board-tv/actions', headers, 'POST', {
          action: 'unknown',
        }),
      )
    ).statusCode,
    400,
  );
  assert.equal(
    (
      await handler({
        ...event('/admin/devices/honours-board-tv/actions', headers, 'POST'),
        body: '{',
      })
    ).statusCode,
    400,
  );
  assert.equal(
    (await handler(event('/admin/missing', headers))).statusCode,
    404,
  );
});

test('seed validation accepts safe providers and rejects unsafe input', () => {
  assert.equal(
    validateDeviceConfig({
      schemaVersion: 1,
      deviceId: 'honours-board-tv',
      revision: 1,
      pollIntervalSeconds: 60,
      source: { type: 'image', url: 'honours-board.jpg' },
    }).deviceId,
    'honours-board-tv',
  );
  assert.throws(
    () =>
      validateDeviceConfig({
        schemaVersion: 1,
        deviceId: 'honours-board-tv',
        revision: 1,
        pollIntervalSeconds: 60,
        source: { type: 'image', url: '../private.jpg' },
      }),
    /local filename/,
  );
  assert.throws(
    () =>
      validateDeviceConfig({
        schemaVersion: 1,
        deviceId: 'honours-board-tv',
        revision: 1,
        pollIntervalSeconds: 60,
        source: { type: 'google_slides', url: 'https://example.com/slides' },
      }),
    /Google Slides URL/,
  );
});

const imageContent = {
  ...content,
  contentId: 'menu-image',
  type: 'image',
  source: hostedImage('menu'),
};
const imageSlideshow = {
  ...content,
  contentId: 'bar-menu',
  type: 'image_slideshow',
  provider: 'uploaded_images',
  source: {
    type: 'image_slideshow',
    durationSeconds: 15,
    slides: [imageContent.source],
  },
};
const adminHeaders = { authorization: 'Bearer valid-token' };

test('creates an image slideshow from ready uploaded images, preserving order and immutable sources', async () => {
  let saved;
  const result = await createHandler(
    dependencies({
      getContent: async (id) => ({
        ...imageContent,
        contentId: id,
        source: hostedImage(id),
      }),
      putContent: async (value) => {
        saved = value;
      },
    }),
  )(
    event('/admin/content', adminHeaders, 'POST', {
      type: 'image_slideshow',
      title: 'Bar prices',
      imageContentIds: ['wine', 'beer'],
      durationSeconds: 15,
    }),
  );
  assert.equal(result.statusCode, 201);
  assert.deepEqual(
    saved.source.slides.map((slide) => slide.url),
    ['wine', 'beer'].map((id) => hostedImage(id).url),
  );
  assert.deepEqual(
    saved.source.slides.map((slide) => slide.contentId),
    ['wine', 'beer'],
  );
});

test('rejects invalid slideshow duration, empty slides and non-image content', async () => {
  for (const values of [
    { imageContentIds: [], durationSeconds: 15 },
    { imageContentIds: ['wine'], durationSeconds: 2 },
    { imageContentIds: ['wine'], durationSeconds: 15 },
  ]) {
    const result = await createHandler(dependencies())(
      event('/admin/content', adminHeaders, 'POST', {
        type: 'image_slideshow',
        title: 'Bar prices',
        ...values,
      }),
    );
    assert.equal(result.statusCode, 400);
  }
});

test('protects old displays from direct slideshow selection and accepts capable displays', async () => {
  for (const capable of [false, true]) {
    let writes = 0;
    const result = await createHandler(
      dependencies({
        getContent: async () => imageSlideshow,
        getDevice: async () => ({
          ...item,
          name: 'Kitchen TV',
          ...(capable
            ? { diagnostics: { capabilities: { local_image_slideshow: 1 } } }
            : {}),
        }),
        updateDevice: async () => {
          writes++;
        },
      }),
    )(
      event('/admin/devices/honours-board-tv/actions', adminHeaders, 'POST', {
        action: 'show_content',
        contentId: 'bar-menu',
      }),
    );
    assert.equal(result.statusCode, capable ? 200 : 409);
    assert.equal(writes, capable ? 1 : 0);
    if (!capable)
      assert.match(
        JSON.parse(result.body).error,
        /Kitchen TV cannot show image slideshows yet/,
      );
  }
});

test('protects old displays from slideshow schedules, return-to-schedule and referenced edits', async () => {
  let writes = 0;
  const schedule = {
    fallback: { contentId: 'bar-menu', source: imageSlideshow.source },
    entries: [],
  };
  const handler = createHandler(
    dependencies({
      getContent: async () => imageSlideshow,
      getDevice: async () => ({ ...item, schedule }),
      listDevices: async () => [{ ...item, schedule }],
      updateDevice: async () => {
        writes++;
      },
      putContent: async () => {
        writes++;
      },
    }),
  );
  for (const [path, method, body] of [
    [
      '/admin/devices/honours-board-tv/schedule',
      'PUT',
      { fallbackContentId: 'bar-menu', entries: [] },
    ],
    [
      '/admin/devices/honours-board-tv/actions',
      'POST',
      { action: 'return_to_schedule' },
    ],
  ]) {
    const result = await handler(event(path, adminHeaders, method, body));
    assert.equal(result.statusCode, 409);
  }
  const editHandler = createHandler(
    dependencies({
      getContent: async (id) =>
        id === 'bar-menu' ? imageSlideshow : imageContent,
      listDevices: async () => [{ ...item, schedule }],
      putContent: async () => {
        writes++;
      },
    }),
  );
  const result = await editHandler(
    event('/admin/content/bar-menu', adminHeaders, 'PUT', {
      title: 'Bar prices',
      imageContentIds: ['menu-image'],
      durationSeconds: 15,
    }),
  );
  assert.equal(result.statusCode, 409);
  assert.equal(writes, 0);
});

test('uses deployment display names for legacy records without changing their configuration', async () => {
  const previous = process.env.DEVICE_DISPLAY_NAMES;
  process.env.DEVICE_DISPLAY_NAMES = JSON.stringify({
    'honours-board-tv': 'Honours Board TV',
  });
  try {
    const result = await createHandler(
      dependencies({ getContent: async () => imageSlideshow }),
    )(
      event('/admin/devices/honours-board-tv/actions', adminHeaders, 'POST', {
        action: 'show_content',
        contentId: 'bar-menu',
      }),
    );
    assert.equal(result.statusCode, 409);
    assert.match(
      JSON.parse(result.body).error,
      /^Honours Board TV cannot show image slideshows yet/,
    );
    assert.equal(item.name, undefined);
  } finally {
    if (previous === undefined) delete process.env.DEVICE_DISPLAY_NAMES;
    else process.env.DEVICE_DISPLAY_NAMES = previous;
  }
});

test('public slideshow configuration excludes private device and author metadata', async () => {
  const configured = {
    ...item,
    source: imageSlideshow.source,
    credentials: 'secret',
    capabilities: { local_image_slideshow: 1 },
    diagnostics: { private: 'private' },
    tokenHash: 'private',
    updatedBy: 'private',
  };
  const result = await createHandler(
    dependencies({ getDevice: async () => configured }),
  )(event('/devices/honours-board-tv/config'));
  const body = JSON.parse(result.body);
  assert.equal(result.statusCode, 200);
  assert.deepEqual(
    Object.keys(body).sort(),
    [
      'schemaVersion',
      'deviceId',
      'revision',
      'pollIntervalSeconds',
      'source',
      'mode',
      'schedule',
    ].sort(),
  );
  assert.equal(body.source.type, 'image_slideshow');
});

test('rejects a slideshow exceeding the player image-memory safety budget', async () => {
  const result = await createHandler(
    dependencies({
      getContent: async (id) => ({
        ...imageContent,
        contentId: id,
        width: 3840,
        height: 2160,
        source: hostedImage(id),
      }),
    }),
  )(
    event('/admin/content', adminHeaders, 'POST', {
      type: 'image_slideshow',
      title: 'Large slideshow',
      imageContentIds: Array.from(
        { length: 8 },
        (_, index) => `image-${index}`,
      ),
      durationSeconds: 15,
    }),
  );
  assert.equal(result.statusCode, 400);
  assert.match(
    JSON.parse(result.body).error,
    /too large for reliable playback/,
  );
});

test('protects a library image used by a saved image slideshow', async () => {
  let deleted = false;
  const handler = createHandler(
    dependencies({
      getContent: async () => imageContent,
      listDevices: async () => [],
      listContent: async () => [
        {
          ...imageSlideshow,
          source: {
            ...imageSlideshow.source,
            slides: [{ ...imageContent.source, contentId: 'menu-image' }],
          },
        },
      ],
      deleteContent: async () => {
        deleted = true;
      },
    }),
  );
  const result = await handler(
    event('/admin/content/menu-image', adminHeaders, 'DELETE'),
  );
  assert.equal(result.statusCode, 409);
  assert.match(JSON.parse(result.body).error, /used in an image slideshow/);
  assert.equal(deleted, false);
});

test('administrator extensions never run for convenor reads of generic content', async () => {
  let called = false;
  const handler = createHandler(
    dependencies({
      verifyToken: async () => ({
        role: 'convenor',
        email: 'convenor@example.test',
      }),
      adminExtension: async () => {
        called = true;
        return { statusCode: 200, body: { private: true } };
      },
    }),
  );
  const result = await handler(event('/admin/content', adminHeaders));
  assert.equal(result.statusCode, 200);
  assert.equal(called, false);
});

test('rejects a schedule whose individually valid slideshows exceed the combined image budget', async () => {
  let writes = 0;
  const makeShow = (name) => ({
    ...imageSlideshow,
    contentId: name,
    source: {
      type: 'image_slideshow',
      durationSeconds: 15,
      slides: Array.from({ length: 4 }, (_, index) => ({
        ...hostedImage(`${name}-${index}`),
        expectedWidth: 3840,
        expectedHeight: 2160,
        byteSize: 1000000,
      })),
    },
  });
  const shows = new Map(
    ['morning', 'evening'].map((name) => [name, makeShow(name)]),
  );
  const handler = createHandler(
    dependencies({
      getDevice: async () => ({
        ...item,
        source: programme.source,
        capabilities: { local_image_slideshow: 1 },
      }),
      getContent: async (id) => shows.get(id),
      updateDevice: async () => {
        writes++;
      },
    }),
  );
  const result = await handler(
    event('/admin/devices/honours-board-tv/schedule', adminHeaders, 'PUT', {
      fallbackContentId: 'morning',
      entries: [
        {
          day: 'Monday',
          startTime: '09:00',
          endTime: '12:00',
          contentId: 'evening',
        },
      ],
    }),
  );
  assert.equal(result.statusCode, 400);
  assert.match(
    JSON.parse(result.body).error,
    /combined images.*reduce the images/,
  );
  assert.equal(writes, 0);
});

test('counts repeated schedule images once and checks direct actions against saved schedule assets', async () => {
  const source = {
    type: 'image_slideshow',
    durationSeconds: 15,
    slides: Array.from({ length: 4 }, (_, index) => ({
      ...hostedImage(`shared-${index}`),
      sha256: 'a'.repeat(64),
      expectedWidth: 3840,
      expectedHeight: 2160,
      byteSize: 15000000,
    })),
  };
  const show = { ...imageSlideshow, source };
  let writes = 0;
  const handler = createHandler(
    dependencies({
      getDevice: async () => ({
        ...item,
        source,
        capabilities: { local_image_slideshow: 1 },
        schedule: { fallback: { source }, entries: [{ source }] },
      }),
      getContent: async () => show,
      updateDevice: async () => {
        writes++;
      },
    }),
  );
  assert.equal(
    (
      await handler(
        event('/admin/devices/honours-board-tv/actions', adminHeaders, 'POST', {
          action: 'show_content',
          contentId: 'bar-menu',
        }),
      )
    ).statusCode,
    200,
  );
  assert.equal(writes, 1);
  const incompatible = createHandler(
    dependencies({
      getDevice: async () => ({
        ...item,
        source: programme.source,
        capabilities: { local_image_slideshow: 1 },
        schedule: { fallback: { source }, entries: [] },
      }),
      getContent: async () => ({
        ...show,
        source: {
          ...source,
          slides: source.slides.map((slide) => ({
            ...slide,
            url: slide.url.replace('/shared-', '/new-'),
          })),
        },
      }),
      updateDevice: async () => {
        writes++;
      },
    }),
  );
  assert.equal(
    (
      await incompatible(
        event('/admin/devices/honours-board-tv/actions', adminHeaders, 'POST', {
          action: 'show_content',
          contentId: 'bar-menu',
        }),
      )
    ).statusCode,
    400,
  );
  assert.equal(writes, 1);
});

test('rejects combined encoded asset bytes even when decoded dimensions are small', async () => {
  const show = (id) => ({
    ...imageSlideshow,
    contentId: id,
    source: {
      type: 'image_slideshow',
      durationSeconds: 15,
      slides: Array.from({ length: 3 }, (_, index) => ({
        ...hostedImage(`${id}-${index}`),
        expectedWidth: 1000,
        expectedHeight: 1000,
        byteSize: 20 * 1024 * 1024,
      })),
    },
  });
  let writes = 0;
  const handler = createHandler(
    dependencies({
      getDevice: async () => ({
        ...item,
        capabilities: { local_image_slideshow: 1 },
      }),
      getContent: async (id) => show(id),
      updateDevice: async () => {
        writes++;
      },
    }),
  );
  const result = await handler(
    event('/admin/devices/honours-board-tv/schedule', adminHeaders, 'PUT', {
      fallbackContentId: 'fallback',
      entries: [
        {
          day: 'Monday',
          startTime: '09:00',
          endTime: '12:00',
          contentId: 'other',
        },
      ],
    }),
  );
  assert.equal(result.statusCode, 400);
  assert.equal(writes, 0);
});

test('refresh resolves the latest image for the selected manual content', async () => {
  let updated;
  const handler = createHandler(dependencies({
    getDevice: async () => ({
      ...item, mode: 'manual',
      activeSelection: { kind: 'content', contentId: 'board', contentType: 'image' },
    }),
    getContent: async () => ({
      type: 'image', status: 'ready', source: hostedImage('replacement'),
    }),
    updateDevice: async ({ item }) => { updated = item; },
  }));
  const result = await handler(event('/admin/devices/honours-board-tv/actions',
    { authorization: 'Bearer valid-token' }, 'POST', { action: 'refresh' }));
  assert.equal(result.statusCode, 200);
  assert.equal(updated.source.url, hostedImage('replacement').url);
  assert.equal(updated.activeSelection.contentId, 'board');
});

test('feedback accepts signed-in members and stores only verified sender identity', async () => {
  const saved = [];
  const handler = createHandler(dependencies({
    verifyToken: async () => ({ email: 'member@example.test', role: 'convenor' }),
    saveFeedback: async value => saved.push(value),
  }));
  const send = (body, headers = { authorization: 'Bearer valid-token' }) =>
    handler(event('/admin/feedback', headers, 'POST', body));
  const input = { id: 'fe19c0c9-e518-4b6b-8c02-315640e0dd6e', category: 'suggestion', message: 'More layouts' };
  assert.equal((await send(input, {})).statusCode, 401);
  assert.equal((await send({ ...input, message: '  ' })).statusCode, 400);
  assert.equal((await send({ ...input, message: 'x'.repeat(2001) })).statusCode, 400);
  assert.equal((await send({ ...input, sender: 'spoofed' })).statusCode, 201);
  assert.equal(saved.length, 1);
  assert.equal(saved[0].sender, 'member@example.test');
});

test('Robot permissions require an administrator and valid club selections', async () => {
  const headers = { authorization: 'Bearer valid-token' };
  const user = { Username: 'convenor_1', Attributes: [] };
  const change = { enabled: true, revision: 0, deviceIds: [item.deviceId], contentIds: [content.contentId] };
  const writes = [];
  const handler = role => createHandler(dependencies({
    verifyToken: async () => ({ role }),
    listConvenors: async () => [user],
    robotAccess: async (account, value) => { writes.push(account); return value; },
  }));
  const save = (role, body) => handler(role)(event('/admin/convenors/convenor_1/robot', headers, 'PUT', body));
  assert.equal((await save('convenor', change)).statusCode, 403);
  assert.equal((await save('admin', { ...change, deviceIds: ['unknown'] })).statusCode, 400);
  assert.equal((await save('admin', { ...change, contentIds: ['unknown'] })).statusCode, 400);
  assert.deepEqual(writes, []);
  assert.equal((await save('admin', change)).statusCode, 200);
  assert.deepEqual(writes, [user]);
});

test('only admins can rename a display without changing its playback revision', async () => {
  const changes = [];
  const request = (displayName) =>
    event(
      '/admin/devices/honours-board-tv',
      { authorization: 'Bearer valid-token' },
      'PUT',
      { displayName },
    );
  const handler = createHandler(
    dependencies({
      verifyToken: async () => ({
        role: 'admin',
        email: 'admin@example.test',
        sub: 'admin',
      }),
      renameDevice: async (change) => changes.push(change),
    }),
  );
  for (const invalid of [' ', 'a'.repeat(81), 'a\nb', null])
    assert.equal((await handler(request(invalid))).statusCode, 400);
  const denied = createHandler(
    dependencies({ verifyToken: async () => ({ role: 'convenor' }) }),
  );
  assert.equal((await denied(request('New name'))).statusCode, 403);
  const result = await handler(request('  Club TV  '));
  assert.equal(result.statusCode, 200);
  const { device } = JSON.parse(result.body);
  assert.equal(device.displayName, 'Club TV');
  assert.equal(device.revision, item.revision);
  assert.deepEqual(device.source, item.source);
  assert.equal(changes.length, 1);
  assert.equal(changes[0].action, 'rename_display');
  assert.equal(changes[0].actorSubject, 'admin');
});
