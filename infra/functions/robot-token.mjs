import { createRemoteJWKSet, jwtVerify } from 'jose';

export function createAccessVerifier({ issuer, resource, jwksUri }) {
  for (const value of [issuer, resource, jwksUri]) {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password)
      throw new Error('Expected a trusted HTTPS endpoint');
  }
  const keys = createRemoteJWKSet(new URL(jwksUri));
  return async token => {
    const { payload } = await jwtVerify(token, keys, {
      issuer, audience: resource, algorithms: ['RS256'],
      typ: 'at+jwt', requiredClaims: ['sub', 'exp', 'iat'],
      maxTokenAge: '15m',
    });
    return payload;
  };
}
