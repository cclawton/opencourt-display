import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, GetCommand } from '@aws-sdk/lib-dynamodb';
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
export async function handler(event) {
  const origin = 'https://' + event.requestContext.domainName;
  const handle = createRobotHandler({
    resource: origin + '/mcp', issuer, membership, dedicatedClientId: [CLIENT, CHATGPT_CLIENT],
    verifyAccessToken: token => verifier.verify(token),
    getDevice: deviceId => read(DEVICES, { deviceId }),
    listDevices: grant => Promise.all(grant.deviceIds.map(deviceId => read(DEVICES, { deviceId }))).then(rows => rows.filter(Boolean)),
    listContent: grant => Promise.all(grant.contentIds.map(contentId => read(CONTENT, { contentId }))).then(rows => rows.filter(Boolean)),
  });
  const response = await handle(new Request(origin + event.rawPath, {
    method: event.requestContext.http.method, headers: event.headers,
    body: event.isBase64Encoded ? Buffer.from(event.body, 'base64') : event.body,
  }));
  return { statusCode: response.status, headers: Object.fromEntries(response.headers), body: await response.text() };
}
