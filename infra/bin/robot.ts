import * as cdk from 'aws-cdk-lib';
import * as auth from 'aws-cdk-lib/aws-cognito';
import * as db from 'aws-cdk-lib/aws-dynamodb';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import { NodejsFunction } from 'aws-cdk-lib/aws-lambda-nodejs';
import { PolicyStatement } from 'aws-cdk-lib/aws-iam';

const stack = new cdk.Stack(new cdk.App(), 'OpenCourtRobot', {
  env: { account: process.env.CDK_DEFAULT_ACCOUNT, region: 'ap-southeast-2' },
  terminationProtection: true,
});
const club = new cdk.CfnParameter(stack, 'Club');
const owner = new cdk.CfnParameter(stack, 'Owner');
for (const [key, value] of Object.entries({
  Application: 'OpenCourt Display', Club: club.valueAsString, OperationalOwner: owner.valueAsString,
  DeploymentStage: 'pilot', ManagedBy: 'AWS CDK', MigrationTarget: 'club-owned-aws-account',
  Repository: 'github.com/cclawton/opencourt-display', DataClassification: 'private-member-grants',
})) cdk.Tags.of(stack).add(key, value, { excludeResourceTypes: ['aws:cdk:stack'] });

const sender = new cdk.CfnParameter(stack, 'OtpSender', { noEcho: true });
const convenors = new cdk.CfnParameter(stack, 'ConvenorPool');
const pool = new auth.UserPool(stack, 'Members', {
  selfSignUpEnabled: false, signInAliases: { email: true }, deletionProtection: true,
  mfa: auth.Mfa.OFF,
  signInPolicy: { allowedFirstAuthFactors: { password: true, emailOtp: true } },
  email: auth.UserPoolEmail.withSES({ fromEmail: sender.valueAsString, fromName: 'OpenCourt' }),
  removalPolicy: cdk.RemovalPolicy.RETAIN,
});
const googleId = new cdk.CfnParameter(stack, 'GoogleClientId', {
  allowedPattern: '[a-zA-Z0-9_-]+[.]apps[.]googleusercontent[.]com',
});
const adminEmails = new cdk.CfnParameter(stack, 'AdminEmails', { noEcho: true });
const hostedDomain = new cdk.CfnParameter(stack, 'HostedDomain', { default: '' });
const signup = new NodejsFunction(stack, 'GoogleSignup', {
  entry: 'functions/robot-signup.mjs', runtime: lambda.Runtime.NODEJS_22_X,
  timeout: cdk.Duration.seconds(5), reservedConcurrentExecutions: 2,
  logGroup: new cdk.aws_logs.LogGroup(stack, 'SignupLogs', { retention: cdk.aws_logs.RetentionDays.ONE_WEEK }),
  environment: { COMMITTEE_ADMIN_EMAILS: adminEmails.valueAsString, GOOGLE_HOSTED_DOMAIN: hostedDomain.valueAsString },
});
pool.addTrigger(auth.UserPoolOperation.PRE_SIGN_UP, signup);
const google = new auth.UserPoolIdentityProviderGoogle(stack, 'Google', {
  userPool: pool, clientId: googleId.valueAsString,
  clientSecretValue: cdk.SecretValue.secretsManager('opencourt/robot/google-client-secret'),
  scopes: ['openid', 'email'],
  attributeMapping: { email: auth.ProviderAttribute.GOOGLE_EMAIL,
    emailVerified: auth.ProviderAttribute.other('email_verified') },
});
pool.addDomain('Login', { managedLoginVersion: auth.ManagedLoginVersion.NEWER_MANAGED_LOGIN, cognitoDomain: { domainPrefix: 'opencourt-robot-' + stack.account } });
const scope = new auth.ResourceServerScope({ scopeName: 'read', scopeDescription: 'Read authorised displays' });
const server = pool.addResourceServer('Robot', { identifier: 'opencourt', scopes: [scope] });
const endpoint = new cdk.CfnParameter(stack, 'RobotResource', {
  allowedPattern: 'https://[a-z0-9]+[.]lambda-url[.]ap-southeast-2[.]on[.]aws/mcp',
});
const bound = pool.addResourceServer('EndpointResource', { userPoolResourceServerName: 'OpenCourt Robot', identifier: endpoint.valueAsString, scopes: [scope] });
function addClient(name: string, callback: string, resourceServer: auth.UserPoolResourceServer) {
  const appClient = pool.addClient(name, {
    supportedIdentityProviders: [auth.UserPoolClientIdentityProvider.COGNITO, auth.UserPoolClientIdentityProvider.GOOGLE],
  preventUserExistenceErrors: true, accessTokenValidity: cdk.Duration.minutes(15),
  refreshTokenValidity: cdk.Duration.days(1), authFlows: {},
  oAuth: { flows: { authorizationCodeGrant: true }, scopes: [auth.OAuthScope.resourceServer(resourceServer, scope)],
    callbackUrls: [callback] },
  });
  appClient.node.addDependency(google);
  const resource = appClient.node.defaultChild as auth.CfnUserPoolClient;
  resource.explicitAuthFlows = ['ALLOW_USER_AUTH', 'ALLOW_REFRESH_TOKEN_AUTH'];
  new auth.CfnManagedLoginBranding(stack, name + 'Branding', {
    clientId: appClient.userPoolClientId, userPoolId: pool.userPoolId, useCognitoProvidedValues: true,
  });
  return appClient;
}
const client = addClient('Claude', 'https://claude.ai/api/mcp/auth_callback', bound);
const callback = new cdk.CfnParameter(stack, 'ChatGptCallback', {
  allowedPattern: 'https://chatgpt[.]com/connector/oauth/[a-zA-Z0-9_-]+',
});
const chatGpt = addClient('ChatGpt', callback.valueAsString, server);
const grants = new db.Table(stack, 'Grants', {
  partitionKey: { name: 'subject', type: db.AttributeType.STRING },
  billingMode: db.BillingMode.PAY_PER_REQUEST, deletionProtection: true,
  removalPolicy: cdk.RemovalPolicy.RETAIN, encryption: db.TableEncryption.DEFAULT,
});
const labels = new cdk.CfnParameter(stack, 'DisplayNames', { default: '{}' });
const devices = new cdk.CfnParameter(stack, 'Devices');
const content = new cdk.CfnParameter(stack, 'Content');
const handler = new NodejsFunction(stack, 'Reader', {
  entry: 'functions/robot-lambda.mjs', runtime: lambda.Runtime.NODEJS_22_X,
  timeout: cdk.Duration.seconds(12), reservedConcurrentExecutions: 2,
  logGroup: new cdk.aws_logs.LogGroup(stack, "ReaderLogs", { retention: cdk.aws_logs.RetentionDays.ONE_WEEK }),
  environment: { DISPLAY_NAMES: labels.valueAsString, CONVENOR_POOL: convenors.valueAsString, CLUB: club.valueAsString, GRANTS: grants.tableName, DEVICES: devices.valueAsString,
    CONTENT: content.valueAsString, POOL: pool.userPoolId, CLIENT: client.userPoolClientId, CHATGPT_CLIENT: chatGpt.userPoolClientId },
});
handler.addToRolePolicy(new PolicyStatement({
  actions: ['dynamodb:GetItem'], resources: [grants.tableArn, ...[devices, content].map(table =>
    stack.formatArn({ service: 'dynamodb', resource: 'table', resourceName: table.valueAsString }))],
}));
handler.addToRolePolicy(new PolicyStatement({
  actions: ['dynamodb:Scan'],
  resources: [stack.formatArn({ service: 'dynamodb', resource: 'table', resourceName: content.valueAsString })],
  conditions: { 'ForAllValues:StringEquals': { 'dynamodb:Attributes': ['contentId', 'title', 'type', 'status'] },
    Null: { 'dynamodb:Attributes': 'false' } },
}));
handler.addToRolePolicy(new PolicyStatement({
  actions: ['cognito-idp:AdminGetUser', 'cognito-idp:AdminListGroupsForUser'],
  resources: [stack.formatArn({ service: 'cognito-idp', resource: 'userpool', resourceName: convenors.valueAsString })],
}));
const url = handler.addFunctionUrl({ authType: lambda.FunctionUrlAuthType.NONE });
for (const [key, value] of Object.entries({ Endpoint: url.url + 'mcp', Client: client.userPoolClientId,
  ChatGptClient: chatGpt.userPoolClientId, Pool: pool.userPoolId, GrantTable: grants.tableName })) new cdk.CfnOutput(stack, key, { value });
