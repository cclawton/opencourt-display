import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, GetCommand, paginateScan } from '@aws-sdk/lib-dynamodb';
import { CognitoJwtVerifier } from 'aws-jwt-verify';
import { createMembershipLookup } from './robot-membership.mjs';
import { createRobotHandler } from './robot-http.mjs';

import { CognitoIdentityProviderClient } from '@aws-sdk/client-cognito-identity-provider';
import { currentConvenor } from './robot-convenor.mjs';

const { CONVENOR_POOL, CLUB, GRANTS, DEVICES, CONTENT, POOL, CLIENT, CHATGPT_CLIENT, AWS_REGION } = process.env;
const client = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const cognito = new CognitoIdentityProviderClient({});
const membership = createMembershipLookup({ client, tableName: GRANTS, club: CLUB,
  currentConvenor: binding => currentConvenor(cognito, CONVENOR_POOL, binding),
});
const issuer = 'https://cognito-idp.' + AWS_REGION + '.amazonaws.com/' + POOL;
const verifier = CognitoJwtVerifier.create({ userPoolId: POOL, clientId: [CLIENT, CHATGPT_CLIENT], tokenUse: 'access' });
async function read(TableName, Key) {
  return (await client.send(new GetCommand({ TableName, Key, ConsistentRead: true }))).Item;
}
const labels = JSON.parse(process.env.DISPLAY_NAMES ?? '{}');
async function getDevice(deviceId) {
  const device = await read(DEVICES, { deviceId });
  if (!device) return;
  const label = labels[deviceId];
  return typeof label === 'string' && label.trim() ? { ...device, name: label.trim() } : device;
}
async function listContent(grant) {
  if (!grant.allContent)
    return (await Promise.all(grant.contentIds.map(contentId => read(CONTENT, { contentId })))).filter(Boolean);
  const items = [];
  for await (const page of paginateScan({ client }, {
    TableName: CONTENT, ProjectionExpression: 'contentId, title, #type, #status',
    ExpressionAttributeNames: { '#type': 'type', '#status': 'status' },
    FilterExpression: '#status = :ready', ExpressionAttributeValues: { ':ready': 'ready' },
  })) items.push(...(page.Items ?? []));
  return items;
}
export async function handler(event) {
  const origin = 'https://' + event.requestContext.domainName;
  const handle = createRobotHandler({
    resource: origin + '/mcp', issuer, membership, dedicatedClientId: [CLIENT, CHATGPT_CLIENT],
    verifyAccessToken: token => verifier.verify(token),
    getDevice,
    listDevices: grant => Promise.all(grant.deviceIds.map(getDevice)).then(rows => rows.filter(Boolean)),
    listContent,
  });
  const response = await handle(new Request(origin + event.rawPath, {
    method: event.requestContext.http.method, headers: event.headers,
    body: event.isBase64Encoded ? Buffer.from(event.body, 'base64') : event.body,
  }));
  return { statusCode: response.status, headers: Object.fromEntries(response.headers), body: await response.text() };
}
