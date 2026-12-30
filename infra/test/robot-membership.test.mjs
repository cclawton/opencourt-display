import test from 'node:test';
import assert from 'node:assert/strict';
import { createMembershipLookup } from '../functions/robot-membership.mjs';

test('Robot reads only the current club grant and immediately honours removal', async () => {
  const grant = { enabled: true, role: 'convenor', deviceIds: ['court'], contentIds: [] };
  let item = { ...grant, privateField: 'excluded' };
  const client = { send: async ({ input }) => {
    assert.deepEqual(input.Key, { subject: 'member' });
    assert.equal(input.ConsistentRead, true);
    assert.equal(input.ProjectionExpression, 'enabled, #role, deviceIds, contentIds');
    return { Item: item };
  }};
  const lookup = createMembershipLookup({ client, tableName: 'grants', club: 'club' });
  assert.deepEqual(await lookup('member'), { ...grant, club: 'club' });
  for (item of [{ ...grant, enabled: false }, { ...grant, deviceIds: null }, undefined])
    assert.equal(await lookup('member'), undefined);
});

test('only an enabled administrator can receive access to future library items', async () => {
  const grant = { enabled: true, role: 'admin', allContent: true, deviceIds: [], contentIds: [] };
  const lookup = createMembershipLookup({
    client: { send: async () => ({ Item: grant }) }, tableName: 'grants', club: 'club',
    currentConvenor: async () => true,
  });
  assert.equal((await lookup('member')).allContent, true);
  grant.role = 'convenor';
  assert.equal((await lookup('member')).allContent, undefined);
  grant.enabled = false;
  assert.equal(await lookup('member'), undefined);
});
