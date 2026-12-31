import test from 'node:test';
import assert from 'node:assert/strict';
import { handler } from '../functions/robot-signup.mjs';

test('only verified Google admins can register for Robot access', async () => {
  process.env.COMMITTEE_ADMIN_EMAILS = 'admin@example.org';
  const event = { triggerSource: 'PreSignUp_ExternalProvider', userName: 'Google_123',
    request: { userAttributes: { email: 'admin@example.org', email_verified: 'true' } } };
  assert.equal(await handler(event), event);
  await assert.rejects(handler({ ...event, userName: 'Other_123' }));
  for (const change of [{ email_verified: 'false' }, { email: 'other@example.org' }])
    await assert.rejects(handler({ ...event, request: { userAttributes: { ...event.request.userAttributes, ...change } } }));
});
