import * as cdk from 'aws-cdk-lib';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import * as logs from 'aws-cdk-lib/aws-logs';
import * as sns from 'aws-cdk-lib/aws-sns';
import * as events from 'aws-cdk-lib/aws-events';
import * as targets from 'aws-cdk-lib/aws-events-targets';
import * as actions from 'aws-cdk-lib/aws-cloudwatch-actions';
import * as cw from 'aws-cdk-lib/aws-cloudwatch';
import * as db from 'aws-cdk-lib/aws-dynamodb';

const app = new cdk.App();
const stack = new cdk.Stack(app, 'OpenCourtOperations', {
  env: { account: process.env.CDK_DEFAULT_ACCOUNT, region: 'ap-southeast-2' },
  terminationProtection: true,
});
const parameter = (name: string, pattern: string) =>
  new cdk.CfnParameter(stack, name, { type: 'String', allowedPattern: pattern }).valueAsString;
const prefix = parameter('ResourcePrefix', 'opencourt-[a-z0-9-]+');
const email = parameter('BillingAlertEmail', '[^@ ]+@[^@ ]+\\.[^@ ]+');
const url = parameter('DeviceConfigBaseUrl', 'https://[a-z0-9]+[.]lambda-url[.]ap-southeast-2[.]on[.]aws/?');
const devices = parameter('DeviceIds', '[a-z0-9-]+(,[a-z0-9-]+)*');
const topic = new sns.Topic(stack, 'Exceptions');
new sns.CfnSubscription(stack, 'Operator', { protocol: 'email', endpoint: email, topicArn: topic.topicArn });
const state = new db.Table(stack, 'Incidents', {
  partitionKey: { name: 'id', type: db.AttributeType.STRING },
  billingMode: db.BillingMode.PAY_PER_REQUEST,
  deletionProtection: true,
  removalPolicy: cdk.RemovalPolicy.RETAIN,
});
const monitor = new lambda.Function(stack, 'Monitor', {
  runtime: lambda.Runtime.NODEJS_22_X,
  architecture: lambda.Architecture.ARM_64,
  handler: 'monitor.handler',
  code: lambda.Code.fromAsset('operations'),
  timeout: cdk.Duration.seconds(45),
  reservedConcurrentExecutions: 1,
  logGroup: new logs.LogGroup(stack, 'Logs', { retention: logs.RetentionDays.TWO_WEEKS }),
  environment: { PREFIX: prefix, DEVICES: devices, URL: url, STATE: state.tableName, TOPIC: topic.topicArn },
});
const arn = (suffix: string) => stack.formatArn({service:'dynamodb', resource:'table', resourceName: prefix+'-'+suffix});
monitor.addToRolePolicy(new iam.PolicyStatement({
  actions: ['dynamodb:GetItem'], resources: [arn('device-configurations')],
  conditions: {'ForAllValues:StringEquals': {'dynamodb:Attributes':['deviceId','lastConnectedAt']}},
}));
monitor.addToRolePolicy(new iam.PolicyStatement({
  actions: ['dynamodb:DescribeTable'],
  resources: ['audit-events','content-items','control-sessions','device-configurations','display-assets','honours-board-data','programmes'].map(arn),
}));
monitor.addToRolePolicy(new iam.PolicyStatement({
  actions:['dynamodb:GetItem','dynamodb:PutItem','dynamodb:DeleteItem'], resources:[state.tableArn],
}));
monitor.addToRolePolicy(new iam.PolicyStatement({
  actions:['cloudformation:DescribeStacks'], resources:[stack.formatArn({service:'cloudformation',resource:'stack',resourceName:'OpenCourtControl/*'})],
}));
topic.grantPublish(monitor);
new events.Rule(stack, 'Hourly', {
  schedule: events.Schedule.rate(cdk.Duration.hours(1)),
  targets: [new targets.LambdaFunction(monitor, {retryAttempts: 1})],
});
const api = lambda.Function.fromFunctionName(stack, 'Api', prefix+'-control-api');
for (const [id, metric] of Object.entries({
  ApiErrors: api.metricErrors(), ApiThrottles: api.metricThrottles(),
  MonitorErrors: monitor.metricErrors(),
  MissedChecks: monitor.metricInvocations({period:cdk.Duration.hours(1)}),
})) {
  const missed = id === 'MissedChecks';
  const alarm = new cw.Alarm(stack, id, {
    metric, threshold: 1, evaluationPeriods: missed ? 2 : 1,
    comparisonOperator: missed ? cw.ComparisonOperator.LESS_THAN_THRESHOLD : cw.ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
    treatMissingData: missed ? cw.TreatMissingData.BREACHING : cw.TreatMissingData.NOT_BREACHING,
  });
  alarm.addAlarmAction(new actions.SnsAction(topic));
}
for (const [key,value] of Object.entries({
  Application:'OpenCourt Display', Club:parameter('ClubSlug','[a-z0-9-]+'),
  DeploymentStage:parameter('DeploymentStage','pilot|production|test'),
  OperationalOwner:parameter('OperationalOwner','.+'), DataClassification:'private-operational',
  Repository:'github.com/cclawton/opencourt-display', MigrationTarget:'club-owned-aws-account', ManagedBy:'AWS CDK',
})) cdk.Tags.of(stack).add(key,value,{excludeResourceTypes:['aws:cdk:stack']});

