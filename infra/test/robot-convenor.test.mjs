import test from 'node:test';
import assert from 'node:assert/strict';
import { currentConvenor } from '../functions/robot-convenor.mjs';

test('a convenor grant requires the original verified account and live group membership', async () => {
  const binding = { username: 'member', subject: 'original', email: 'member@example.org' };
  const user = { Enabled: true, UserStatus: 'CONFIRMED', UserAttributes: [
    { Name: 'sub', Value: binding.subject }, { Name: 'email', Value: binding.email },
    { Name: 'email_verified', Value: 'true' },
  ] };
  const groups = { Groups: [{ GroupName: 'convenors' }] };
  const client = { send: async command => command.constructor.name === 'AdminGetUserCommand' ? user : groups };
  const check = grant => currentConvenor(client, 'pool', grant);
  assert.equal(await check(binding), true);
  assert.equal(await check({ ...binding, subject: 'other' }), false);
  assert.equal(await check({ ...binding, email: 'other@example.org' }), false);
  user.Enabled = false;
  assert.equal(await check(binding), false);
  user.Enabled = true;
  groups.Groups = [];
  assert.equal(await check(binding), false);
});
