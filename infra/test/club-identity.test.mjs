import test from 'node:test';
import assert from 'node:assert/strict';
import { createClubMembership } from '../functions/club-identity.mjs';

test('club identity and current scoped grant must agree', async () => {
  const config = { COMMITTEE_ADMIN_EMAILS: 'admin@example.org', GOOGLE_HOSTED_DOMAIN: 'example.org' };
  const google = { provider: 'google', sub: 'g', email: 'ADMIN@example.org', email_verified: true, hd: 'example.org' };
  const convenor = { provider: 'convenor', sub: 'c' };
  let active = true;
  const membership = createClubMembership({
    config, lookup: async sub => ({ role: sub === 'g' ? 'admin' : 'convenor' }),
    currentConvenor: async sub => active && sub === 'c',
  });
  assert.equal((await membership(google)).role, 'admin');
  assert.equal((await membership(convenor)).role, 'convenor');
  active = false;
  for (const identity of [convenor, { ...google, email_verified: false }, { ...google, hd: 'other.org' },
    { ...google, email: 'other@example.org' }, { ...google, sub: 'c' }, { ...convenor, sub: 'g' }])
    assert.equal(await membership(identity), undefined);
});
