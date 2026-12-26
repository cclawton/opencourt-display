import { DynamoDBClient, GetItemCommand, PutItemCommand, DeleteItemCommand, DescribeTableCommand } from '@aws-sdk/client-dynamodb';
import { CloudFormationClient, DescribeStacksCommand } from '@aws-sdk/client-cloudformation';
import { SNSClient, PublishCommand } from '@aws-sdk/client-sns';

const db = new DynamoDBClient({});
const stacks = new CloudFormationClient({});
const sns = new SNSClient({});
const { PREFIX, DEVICES, URL: base, STATE, TOPIC } = process.env;

export function overdue(timestamp, now) {
  const time = Date.parse(timestamp);
  if (!Number.isFinite(time) || time > now + 60000) throw new Error('Invalid heartbeat');
  return now - time > 86400000;
}

export async function checkConfig(url, request = fetch) {
  const options = { redirect: 'error', signal: AbortSignal.timeout(4000) };
  const response = await request(url, options);
  const tag = response.headers.get('etag');
  if (response.status !== 200 || !tag) return false;
  await response.json();
  const cached = await request(url, { ...options, headers: { 'If-None-Match': tag } });
  return cached.status === 304;
}

export async function reconcile(id, problem, store, publish) {
  const previous = await store.read(id);
  if (previous === problem) return;
  if (problem) {
    await publish('OpenCourt ' + id + ' ' + problem);
    await store.save(id, problem);
  } else if (previous) {
    await store.clear(id);
  }
}

const store = {
  async read(id) {
    const result = await db.send(new GetItemCommand({ TableName: STATE, Key: {id:{S:id}}, ConsistentRead:true }));
    return result.Item?.problem.S;
  },
  async save(id, problem) {
    await db.send(new PutItemCommand({ TableName: STATE, Item: {id:{S:id}, problem:{S:problem}} }));
  },
  async clear(id) {
    await db.send(new DeleteItemCommand({ TableName: STATE, Key: {id:{S:id}} }));
  },
};

async function inspect(id, check) {
  const problem = await check();
  await reconcile(id, problem, store, message => sns.send(new PublishCommand({TopicArn:TOPIC, Message:message})));
}

export async function handler() {
  const checks = [inspect('Control stack', async () => {
    const result = await stacks.send(new DescribeStacksCommand({StackName:'OpenCourtControl'}));
    const status = result.Stacks[0].StackStatus;
    if (status.includes('FAILED') || status.includes('ROLLBACK')) return status;
  })];
  for (const suffix of ['audit-events','content-items','control-sessions','device-configurations','display-assets','honours-board-data','programmes']) {
    checks.push(inspect(suffix, async () => {
      const {Table} = await db.send(new DescribeTableCommand({TableName:PREFIX+'-'+suffix}));
      if (Table.TableStatus !== 'ACTIVE') return Table.TableStatus;
      if (Table.SSEDescription) return 'encryption changed from AWS-owned keys';
    }));
  }
  for (const id of DEVICES.split(',')) {
    checks.push(inspect(id, async () => {
      const {Item} = await db.send(new GetItemCommand({
        TableName: PREFIX+'-device-configurations', Key:{deviceId:{S:id}},
        ProjectionExpression:'deviceId,lastConnectedAt', ConsistentRead:true,
      }));
      if (overdue(Item?.lastConnectedAt?.S, Date.now())) return 'heartbeat missing for over 24 hours';
    }));
    checks.push(inspect(id+' configuration', async () => {
      const url = new URL('/devices/'+id+'/config', base);
      for (let attempt = 0; attempt < 2; attempt++) {
        if (await checkConfig(url).catch(() => false)) return;
      }
      return 'failed two public configuration or ETag checks';
    }));
  }
  const results = await Promise.allSettled(checks);
  if (results.some(result => result.status === 'rejected')) throw new Error('Incomplete operations check');
}

