import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { createReadServer } from './robot-read.mjs';

// The deployment supplies the token verifier and current membership lookup.
// Never accept a browser session or a grant supplied in an MCP argument.
export function createRobotHandler({ resource, issuer, dedicatedClientId = [], verifyAccessToken, membership, ...reads }) {
  const endpoint = new URL(resource);
  const metadata = new URL('/.well-known/oauth-protected-resource' + endpoint.pathname, endpoint);
  const boundScope = resource + '/read';
  const challenge = 'Bearer resource_metadata="' + metadata.href + '", scope="' + boundScope + '"';
  return async function handle(request) {
    const url = new URL(request.url);
    if (url.origin !== endpoint.origin || request.headers.has('origin'))
      return new Response(null, { status: 403 });
    if (request.method === 'GET' && [metadata.pathname, '/.well-known/oauth-protected-resource'].includes(url.pathname))
      return Response.json({ resource, authorization_servers: [issuer], scopes_supported: [boundScope] });
    if (url.pathname !== endpoint.pathname) return new Response(null, { status: 404 });
    if (request.method !== 'POST') return new Response(null, { status: 405, headers: { Allow: 'POST' } });
    const token = request.headers.get('authorization')?.match(/^Bearer ([^\s]+)$/i)?.[1];
    const deny = () => new Response(null, { status: 401, headers: { 'WWW-Authenticate': challenge } });
    function reject(reason) {
      console.warn('Robot authorization rejected:', reason);
      return deny();
    }
    if (!token) return reject('missing bearer');
    function rejected(reason) {
      console.warn('Robot grant rejected:', reason);
      return undefined;
    }
    async function authorize() {
      const claims = await verifyAccessToken(token);
      // Cognito can omit aud. Only the dedicated, verified OAuth client may
      // use its exclusive read scope as the resource binding in that case.
      const dedicated = claims.aud === undefined && Array.isArray(dedicatedClientId) &&
        dedicatedClientId.includes(claims.client_id) && claims.token_use === 'access' &&
        claims.scope === 'opencourt/read';
      if (claims.aud !== resource && !dedicated) return rejected('audience mismatch');
      if (claims.iss !== issuer || !claims.sub ||
          !Number.isSafeInteger(claims.exp) || claims.exp <= Date.now() / 1000 ||
          ![boundScope, 'opencourt/read'].includes(claims.scope)) return rejected('claims');
      const member = await membership(claims.sub);
      if (!member?.enabled || !['admin', 'convenor'].includes(member.role)) return rejected('membership');
      return { ...member, subject: claims.sub, scopes: ['opencourt/read'], oauthScope: claims.scope };
    }
    let grant;
    try {
      grant = await authorize();
      if (!grant) return deny();
    } catch {
      return reject('verification or lookup failed');
    }
    const server = createReadServer({ ...reads, authorize, oauthScope: grant.oauthScope });
    const transport = new WebStandardStreamableHTTPServerTransport({ enableJsonResponse: true });
    try {
      await server.connect(transport);
      const response = await transport.handleRequest(request);
      response.headers.set('Cache-Control', 'no-store');
      return response;
    } finally {
      await server.close();
    }
  };
}
