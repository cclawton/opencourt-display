import * as cdk from 'aws-cdk-lib';
import * as iam from 'aws-cdk-lib/aws-iam';

const stack = new cdk.Stack(new cdk.App(), 'OpenCourtPiManagement', {
  env: {account: process.env.CDK_DEFAULT_ACCOUNT, region: 'ap-southeast-2'},
  terminationProtection: true,
});
const role = new iam.Role(stack, 'ManagedNode', {
  assumedBy: new iam.ServicePrincipal('ssm.amazonaws.com'),
  managedPolicies: [iam.ManagedPolicy.fromAwsManagedPolicyName('AmazonSSMManagedInstanceCore')],
});
new cdk.CfnOutput(stack, 'ActivationRole', {value: role.roleName});
for (const key of ['Club','DeploymentStage','OperationalOwner']) {
  const tag = new cdk.CfnParameter(stack, key, {type:'String',allowedPattern:'[a-z0-9-]+'});
  cdk.Tags.of(stack).add(key,tag.valueAsString,{excludeResourceTypes:['aws:cdk:stack']});
}
for (const [key,value] of Object.entries({
  Application:'OpenCourt Display', DataClassification:'private-operational',
  Repository:'github.com/cclawton/opencourt-display', MigrationTarget:'club-owned-aws-account', ManagedBy:'AWS CDK',
})) cdk.Tags.of(stack).add(key,value);

