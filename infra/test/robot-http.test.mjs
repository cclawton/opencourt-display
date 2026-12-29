import test from 'node:test';
import assert from 'node:assert/strict';
import { createRobotHandler } from '../functions/robot-http.mjs';

test('remote MCP rejects wrong audiences, expired tokens and revoked members', async () => {
  const resource = 'https://example.test/mcp';
  const issuer = 'https://login.example.test';
  const claims = { iss: issuer, aud: resource, sub: 'member', scope: 'opencourt/read', exp: Math.floor(Date.now()/1000)+60 };
  const member = { enabled: true, role: 'admin', club: 'Example', deviceIds: [], contentIds: [] };
  const handle = createRobotHandler({ resource, issuer, dedicatedClientId: ["robot", "chatgpt"], verifyAccessToken: async () => claims, membership: async () => member });
  const call = () => handle(new Request(resource, {
    method: 'POST', headers: { authorization: 'Bearer fixture', 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'get_connection', arguments: {} } }),
  }));
  const response = await call();
  assert.equal(response.status, 200);
  assert.equal((await response.json()).result.structuredContent.club, 'Example');
  delete claims.aud;
  assert.equal((await call()).status, 401);
  claims.client_id = 'robot';
  claims.token_use = 'access';
  assert.equal((await call()).status, 200);
  claims.client_id = 'other';
  assert.equal((await call()).status, 401);
  claims.client_id = 'robot';
  claims.aud = resource;
  claims.scope = resource + "/read";
  assert.equal((await call()).status, 200);
  delete claims.aud;
  assert.equal((await call()).status, 401);
  claims.scope = "opencourt/read";
  claims.aud = issuer;
  assert.equal((await call()).status, 401);
  claims.aud = resource;
  const expiry = claims.exp;
  claims.exp = 0;
  assert.equal((await call()).status, 401);
  claims.exp = expiry;
  member.enabled = false;
  assert.equal((await call()).status, 401);
});
