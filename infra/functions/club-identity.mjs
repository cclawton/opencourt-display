// Only call with claims from a verified Google ID token or a trusted
// Google federation mapping. The domain is Google's hd claim.
export function googleAdminEmail(payload, config) {
  if (!payload?.sub || payload.email_verified !== true || typeof payload.email !== 'string') return;
  const email = payload.email.toLowerCase();
  const domain = (config.GOOGLE_HOSTED_DOMAIN ?? '').trim().toLowerCase();
  if (domain && payload.hd?.toLowerCase() !== domain) return;
  const allowed = (config.COMMITTEE_ADMIN_EMAILS ?? '').split(',')
    .map(value => value.trim().toLowerCase()).filter(Boolean);
  if (allowed.includes(email)) return email;
}

// The subject must come from the verified identity, never a model argument.
// Read current convenor status independently of cached token group claims.
export function createClubMembership({ lookup, currentConvenor, config }) {
  return async identity => {
    if (!identity?.sub) return;
    const grant = await lookup(identity.sub);
    if (!grant) return;
    if (identity.provider === 'google' && grant.role === 'admin' && googleAdminEmail(identity, config))
      return grant;
    if (identity.provider === 'convenor' && grant.role === 'convenor' &&
        await currentConvenor(identity.sub)) return grant;
  };
}
