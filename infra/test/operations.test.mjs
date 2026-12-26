import test from 'node:test';
import assert from 'node:assert/strict';
import { overdue, reconcile, checkConfig } from '../operations/monitor.mjs';

test('24 hours is normal, one millisecond more triggers an incident', () => {
  const time = '2026-01-01T00:00:00Z';
  assert.equal(overdue(time, Date.parse(time) + 86400000), false);
  assert.equal(overdue(time, Date.parse(time) + 86400001), true);
  assert.throws(() => overdue(undefined, Date.parse(time)));
});

test('only new problems alert and recovery resets eligibility', async () => {
  const state = new Map();
  const store = {read: id => state.get(id), save: (id, value) => state.set(id, value), clear: id => state.delete(id)};
  const alerts = [];
  for (const problem of [undefined,'offline','offline',undefined,'offline']) {
    await reconcile('Screen', problem, store, message => alerts.push(message));
  }
  assert.deepEqual(alerts, ['OpenCourt Screen offline','OpenCourt Screen offline']);
});

test('configuration polling requires the returned ETag and a 304 response', async () => {
  const request = async (_, options) => options.headers?.['If-None-Match'] === '"v1"'
    ? new Response(null, {status:304})
    : new Response('{}', {headers:{etag:'"v1"'}});
  assert.equal(await checkConfig('https://example.org', request), true);
  assert.equal(await checkConfig('https://example.org', async () => new Response('{}')), false);
});

