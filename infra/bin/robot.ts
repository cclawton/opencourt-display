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

const pool = new auth.UserPool(stack, 'Members', {
  selfSignUpEnabled: false, signInAliases: { email: true }, deletionProtection: true,
  mfa: auth.Mfa.REQUIRED, mfaSecondFactor: { otp: true, sms: false },
  removalPolicy: cdk.RemovalPolicy.RETAIN,
});
pool.addDomain('Login', { cognitoDomain: { domainPrefix: 'opencourt-robot-' + stack.account } });
const scope = new auth.ResourceServerScope({ scopeName: 'read', scopeDescription: 'Read authorised displays' });
const server = pool.addResourceServer('Robot', { identifier: 'opencourt', scopes: [scope] });
function addClient(name: string, callback: string) {
  return pool.addClient(name, {
  preventUserExistenceErrors: true, accessTokenValidity: cdk.Duration.minutes(15),
  refreshTokenValidity: cdk.Duration.days(1), authFlows: {},
  oAuth: { flows: { authorizationCodeGrant: true }, scopes: [auth.OAuthScope.resourceServer(server, scope)],
    callbackUrls: [callback] },
  });
}
const client = addClient('Claude', 'https://claude.ai/api/mcp/auth_callback');
const callback = new cdk.CfnParameter(stack, 'ChatGptCallback', {
  allowedPattern: 'https://chatgpt[.]com/connector/oauth/[a-zA-Z0-9_-]+',
});
const chatGpt = addClient('ChatGpt', callback.valueAsString);
const grants = new db.Table(stack, 'Grants', {
  partitionKey: { name: 'subject', type: db.AttributeType.STRING },
  billingMode: db.BillingMode.PAY_PER_REQUEST, deletionProtection: true,
  removalPolicy: cdk.RemovalPolicy.RETAIN, encryption: db.TableEncryption.DEFAULT,
});
const devices = new cdk.CfnParameter(stack, 'Devices');
const content = new cdk.CfnParameter(stack, 'Content');
const handler = new NodejsFunction(stack, 'Reader', {
  entry: 'functions/robot-lambda.mjs', runtime: lambda.Runtime.NODEJS_22_X,
  timeout: cdk.Duration.seconds(12), reservedConcurrentExecutions: 2,
  logGroup: new cdk.aws_logs.LogGroup(stack, "ReaderLogs", { retention: cdk.aws_logs.RetentionDays.ONE_WEEK }),
  environment: { CLUB: club.valueAsString, GRANTS: grants.tableName, DEVICES: devices.valueAsString,
    CONTENT: content.valueAsString, POOL: pool.userPoolId, CLIENT: client.userPoolClientId, CHATGPT_CLIENT: chatGpt.userPoolClientId },
});
handler.addToRolePolicy(new PolicyStatement({
  actions: ['dynamodb:GetItem'], resources: [grants.tableArn, ...[devices, content].map(table =>
    stack.formatArn({ service: 'dynamodb', resource: 'table', resourceName: table.valueAsString }))],
}));
const url = handler.addFunctionUrl({ authType: lambda.FunctionUrlAuthType.NONE });
for (const [key, value] of Object.entries({ Endpoint: url.url + 'mcp', Client: client.userPoolClientId,
  ChatGptClient: chatGpt.userPoolClientId, Pool: pool.userPoolId, GrantTable: grants.tableName })) new cdk.CfnOutput(stack, key, { value });
