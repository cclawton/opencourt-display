import { googleAdminEmail } from './club-identity.mjs';

export async function handler(event) {
  if (event.triggerSource === 'PreSignUp_AdminCreateUser') return event;
  if (event.triggerSource !== 'PreSignUp_ExternalProvider' || !event.userName?.startsWith('Google_'))
    throw new Error('Registration unavailable');
  const attrs = event.request.userAttributes;
  if (!googleAdminEmail({ ...attrs, sub: event.userName, email_verified: attrs.email_verified === 'true' }, process.env))
    throw new Error('Account not authorised');
  return event;
}
