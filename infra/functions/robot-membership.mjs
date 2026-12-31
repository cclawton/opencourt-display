import { GetCommand } from '@aws-sdk/lib-dynamodb';

// A dedicated grant table belongs to one club and one trusted issuer.
// Read on each tool invocation so removal takes effect during a session.
export function createMembershipLookup({ client, tableName, club, currentConvenor }) {
  if (!tableName || !club) throw new Error('Missing Robot membership configuration');
  return async subject => {
    if (typeof subject !== 'string' || !subject.trim()) return;
    const { Item: grant } = await client.send(new GetCommand({
      TableName: tableName,
      Key: { subject },
      ConsistentRead: true,
      ProjectionExpression: 'enabled, #role, deviceIds, contentIds' + (currentConvenor ? ', convenor, allContent' : ''),
      ExpressionAttributeNames: { '#role': 'role' },
    }));
    if (grant?.enabled !== true || !['admin', 'convenor'].includes(grant.role)) return;
    if (grant.role === 'convenor' && currentConvenor && !await currentConvenor(grant.convenor)) return;
    for (const ids of [grant.deviceIds, grant.contentIds]) {
      if (!Array.isArray(ids) || !ids.every(id => typeof id === 'string' && id.trim())) return;
    }
    return { club, enabled: true, role: grant.role,
      ...(grant.role === "admin" && grant.allContent === true && { allContent: true }), deviceIds: grant.deviceIds, contentIds: grant.contentIds };
  };
}
