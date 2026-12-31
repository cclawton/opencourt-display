import test from 'node:test';
import assert from 'node:assert/strict';
import { createRobotAccess } from '../functions/robot-access.mjs';
import { createMembershipLookup } from '../functions/robot-membership.mjs';

test('provision once, check membership, reject stale edits and revoke immediately', async () => {
  const attrs = sub => Object.entries({ sub, email: 'member@example.org', email_verified: 'true' })
    .map(([Name, Value]) => ({ Name, Value }));
  const member = { Username: 'member', Attributes: attrs('club-id') };
  let provisioned = false;
  const cognito = { send: async ({ input }) => {
    if (input.MessageAction) {
      assert.equal(input.MessageAction, 'SUPPRESS');
      assert.equal(input.TemporaryPassword, undefined);
      assert.equal(provisioned, false);
      provisioned = true;
    }
    if (input.UserPoolId === 'robot' && !provisioned)
      throw Object.assign(new Error(), { name: 'UserNotFoundException' });
    return { Enabled: true, UserStatus: 'CONFIRMED', Groups: [{ GroupName: 'convenors' }],
      UserAttributes: attrs(input.UserPoolId === 'robot' ? 'robot-id' : 'club-id') };
  }};
  let grant;
  const db = { send: async ({ input }) => {
    if (input.Item) grant = input.Item;
    return { Item: grant };
  }};
  const access = createRobotAccess({ cognito, db, pool: 'robot', clubPool: 'club', table: 'grants' });
  const lookup = createMembershipLookup({ client: db, tableName: 'grants', club: 'club', currentConvenor: async () => true });
  const change = { enabled: true, revision: 0, deviceIds: ['court'], contentIds: ['item'] };
  assert.equal((await access(member)).enabled, false);
  await access(member, change);
  assert.deepEqual((await lookup('robot-id')).deviceIds, ['court']);
  await assert.rejects(access(member, change));
  await access(member, { ...change, enabled: false, revision: 1 });
  assert.equal(await lookup('robot-id'), undefined);
  assert.deepEqual(grant.contentIds, []);
  await access(member, { ...change, revision: 2 });
  assert.equal((await access(member)).enabled, true);
});
