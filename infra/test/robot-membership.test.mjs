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
