import { AdminCreateUserCommand, AdminGetUserCommand } from '@aws-sdk/client-cognito-identity-provider';
import { GetCommand, PutCommand } from '@aws-sdk/lib-dynamodb';
import { currentConvenor } from './robot-convenor.mjs';

const attributes = user => Object.fromEntries((user.UserAttributes ?? user.Attributes).map(a => [a.Name, a.Value]));
const denied = () => Object.assign(new Error('Robot access unavailable for this account.'), { name: 'RobotAccessError', statusCode: 409 });

export function createRobotAccess({ cognito, db, pool, table, clubPool }) {
  if (!pool || !table) return;
  return async function access(user, change) {
    const { email, sub, email_verified } = attributes(user);
    const empty = { enabled: false, deviceIds: [], contentIds: [], revision: 0 };
    if (!email || !sub || email_verified !== 'true') {
      if (change) throw denied();
      return null;
    }
    const identity = { UserPoolId: pool, Username: email };
    const get = async () => {
      try {
        return await cognito.send(new AdminGetUserCommand(identity));
      } catch (error) {
        if (error.name !== 'UserNotFoundException') throw error;
      }
    };
    let robot = await get();
    const convenor = { username: user.Username, subject: sub, email };
    if (change?.enabled && !await currentConvenor(cognito, clubPool, convenor)) throw denied();
    if (!robot && change?.enabled) {
      try {
        await cognito.send(new AdminCreateUserCommand({
          ...identity, MessageAction: 'SUPPRESS',
          UserAttributes: [{ Name: 'email', Value: email }, { Name: 'email_verified', Value: 'true' }],
        }));
      } catch (error) {
        if (error.name !== 'UsernameExistsException') throw error;
      }
      robot = await get();
    }
    if (!robot) {
      if (change?.enabled) throw denied();
      return empty;
    }
    const account = attributes(robot);
    if (!account.sub || account.email !== email || account.email_verified !== 'true' ||
        robot.UserStatus !== 'CONFIRMED' || !robot.Enabled) {
      if (change) throw denied();
      return null;
    }
    const Key = { subject: account.sub };
    const { Item: grant } = await db.send(new GetCommand({ TableName: table, Key, ConsistentRead: true }));
    if (grant && (grant.role !== 'convenor' || grant.convenor?.subject !== sub)) {
      if (change) throw denied();
      return null;
    }
    const revision = grant?.revision ?? 0;
    if (!change) return grant ? { enabled: grant.enabled, deviceIds: grant.deviceIds,
      contentIds: grant.contentIds, revision } : empty;
    if (change.revision !== revision) throw denied();
    const next = { enabled: change.enabled, deviceIds: change.enabled ? change.deviceIds : [],
      contentIds: change.enabled ? change.contentIds : [], revision: revision + 1 };
    await db.send(new PutCommand({
      TableName: table, Item: { ...Key, ...next, role: 'convenor', convenor },
      ConditionExpression: grant ? 'convenor.subject = :sub AND ' +
        (grant.revision === undefined ? 'attribute_not_exists(revision)' : 'revision = :revision') : 'attribute_not_exists(subject)',
      ...(grant && { ExpressionAttributeValues: { ':sub': sub, ...(grant.revision !== undefined && { ':revision': revision }) } }),
    }));
    return next;
  };
}
