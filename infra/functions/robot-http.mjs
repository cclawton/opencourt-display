import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { createReadServer } from './robot-read.mjs';

// The deployment supplies the token verifier and current membership lookup.
// Never accept a browser session or a grant supplied in an MCP argument.
export function createRobotHandler({ resource, issuer, verifyAccessToken, membership, ...reads }) {
  const endpoint = new URL(resource);
  const metadata = new URL('/.well-known/oauth-protected-resource' + endpoint.pathname, endpoint);
  const challenge = 'Bearer resource_metadata="' + metadata.href + '", scope="opencourt:read"';
  return async function handle(request) {
    const url = new URL(request.url);
    if (url.origin !== endpoint.origin || request.headers.has('origin'))
      return new Response(null, { status: 403 });
    if (request.method === 'GET' && url.pathname === metadata.pathname)
      return Response.json({ resource, authorization_servers: [issuer], scopes_supported: ['opencourt:read'] });
    if (url.pathname !== endpoint.pathname) return new Response(null, { status: 404 });
    if (request.method !== 'POST') return new Response(null, { status: 405, headers: { Allow: 'POST' } });
    const token = request.headers.get('authorization')?.match(/^Bearer ([^\s]+)$/i)?.[1];
    const deny = () => new Response(null, { status: 401, headers: { 'WWW-Authenticate': challenge } });
    if (!token) return deny();
    async function authorize() {
      const claims = await verifyAccessToken(token);
      if (claims.iss !== issuer || claims.aud !== resource || !claims.sub ||
          !Number.isSafeInteger(claims.exp) || claims.exp <= Date.now() / 1000 ||
          !claims.scope?.split(' ').includes('opencourt:read')) return;
      const member = await membership(claims.sub);
      if (!member?.enabled || !['admin', 'convenor'].includes(member.role)) return;
      return { ...member, subject: claims.sub, scopes: ['opencourt:read'] };
    }
    try {
      if (!await authorize()) return deny();
    } catch {
      return deny();
    }
    const server = createReadServer({ ...reads, authorize });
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
