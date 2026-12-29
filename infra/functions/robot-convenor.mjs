import { AdminGetUserCommand, AdminListGroupsForUserCommand } from '@aws-sdk/client-cognito-identity-provider';

export async function currentConvenor(client, pool, binding) {
  if (!pool || !binding?.username || !binding.subject || !binding.email) return false;
  const key = { UserPoolId: pool, Username: binding.username };
  const user = await client.send(new AdminGetUserCommand(key));
  const attrs = Object.fromEntries(user.UserAttributes.map(a => [a.Name, a.Value]));
  if (!user.Enabled || user.UserStatus !== 'CONFIRMED' || attrs.sub !== binding.subject ||
      attrs.email_verified !== 'true' || attrs.email !== binding.email) return false;
  const { Groups } = await client.send(new AdminListGroupsForUserCommand(key));
  return Groups.some(group => group.GroupName === 'convenors');
}
