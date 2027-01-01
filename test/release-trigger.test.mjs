import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runTrigger } from '../.github/scripts/release-trigger.mjs';

const head = 'a'.repeat(40);
const source = { id: 42, full_name: 'example/core' };
const run = { name: 'Checks', path: '.github/workflows/checks.yml', event: 'push', status: 'completed',
  conclusion: 'success', head_branch: 'main', head_sha: head, repository: source, head_repository: source };
const env = { GITHUB_EVENT_NAME: 'workflow_run', GITHUB_REPOSITORY: source.full_name, GITHUB_REPOSITORY_ID: '42',
  RELEASE_TRIGGER_MODE: 'dispatch', RELEASE_APP_ID: '123', RELEASE_APP_KEY: 'test-key',
  RELEASE_TARGET: 'example/consumer', RELEASE_WORKFLOW: 'release.yml', GITHUB_TOKEN: 'source-token' };
const target = { full_name: env.RELEASE_TARGET, private: true };
const main = `GET /repos/${source.full_name}/git/ref/heads/main`;
const installation = `GET /repos/${env.RELEASE_TARGET}/installation`;
const mint = 'POST /app/installations/7/access_tokens';
const tokenRepos = 'GET /installation/repositories?per_page=2';
const workflow = `GET /repos/${env.RELEASE_TARGET}/actions/workflows/${env.RELEASE_WORKFLOW}`;
const dispatch = `POST /repos/${env.RELEASE_TARGET}/actions/workflows/${env.RELEASE_WORKFLOW}/dispatches`;
const revoke = 'DELETE /installation/token';

function harness(overrides = {}) {
  const calls = [];
  const handlers = { [main]: { object: { sha: head } }, [installation]: { id: 7 },
    [mint]: { token: 'short-lived', permissions: { actions: 'write', metadata: 'read' } },
    [tokenRepos]: { total_count: 1, repositories: [target] }, [workflow]: { state: 'active' },
    [dispatch]: 204, [revoke]: 204, ...overrides };
  const fetch = async (url, options) => {
    const { origin, pathname, search } = new URL(url);
    assert.equal(origin, 'https://api.github.com');
    assert.equal(options.redirect, 'error');
    const key = `${options.method} ${pathname}${search}`;
    calls.push({ key, authorization: options.headers.Authorization, body: options.body && JSON.parse(options.body) });
    assert.ok(Object.hasOwn(handlers, key), key);
    let response = handlers[key];
    if (typeof response === 'function') response = response();
    return typeof response === 'number' ? new Response(null, { status: response }) : Response.json(response);
  };
  const invoke = (event = { action: 'completed', repository: source, workflow_run: run }, configuration = env) =>
    runTrigger(event, configuration, { fetch, appJwt: () => 'app-jwt' });
  return { calls, invoke, keys: () => calls.map(({ key }) => key) };
}

test('only same-repository completed successful main push Checks with exact identity can reach the API', async () => {
  const h = harness();
  for (const overridden of [{ name: 'Other' }, { path: '.github/workflows/other.yml' }, { status: 'in_progress' },
    { event: 'pull_request' }, { event: 'workflow_dispatch' }, { conclusion: 'failure' }, { head_branch: 'feature' },
    { head_repository: { ...source, id: 99 } }, { repository: { ...source, id: 99 } },
    { head_sha: `${head}\n` }, { head_sha: 'main' }, { head_sha: null }]) {
    assert.equal(await h.invoke({ action: 'completed', repository: source, workflow_run: { ...run, ...overridden } }), 'untrusted');
  }
  assert.equal(await h.invoke({ action: 'requested', repository: source, workflow_run: run }), 'untrusted');
  assert.equal(await h.invoke({ action: 'completed', repository: { ...source, id: 99 }, workflow_run: run }), 'untrusted');
  assert.equal(await h.invoke(undefined, { ...env, GITHUB_EVENT_NAME: 'push' }), 'untrusted');
  assert.deepEqual(h.keys(), []);
});

test('incomplete configuration skips cleanly; malformed configuration does not reach the API', async () => {
  const h = harness();
  for (const name of ['RELEASE_TRIGGER_MODE', 'RELEASE_APP_ID', 'RELEASE_APP_KEY', 'RELEASE_TARGET', 'RELEASE_WORKFLOW'])
    assert.equal(await h.invoke(undefined, { ...env, [name]: '' }), 'disabled');
  for (const [name, value] of [['RELEASE_TRIGGER_MODE', 'typo'], ['RELEASE_APP_ID', '../'],
    ['RELEASE_TARGET', 'example/..'], ['RELEASE_WORKFLOW', 'a.yml\n']])
    await assert.rejects(h.invoke(undefined, { ...env, [name]: value }), /^Error: Release trigger configuration is invalid\.$/);
  assert.deepEqual(h.keys(), []);
});

test('only the latest public main reaches token minting, and it is rechecked just before dispatch', async () => {
  const stale = harness({ [main]: { object: { sha: 'b'.repeat(40) } } });
  assert.equal(await stale.invoke(), 'stale');
  assert.deepEqual(stale.keys(), [main]);
  let reads = 0;
  const race = harness({ [main]: () => ({ object: { sha: ++reads === 1 ? head : 'b'.repeat(40) } }) });
  assert.equal(await race.invoke(), 'stale');
  assert.deepEqual(race.keys(), [main, installation, mint, tokenRepos, workflow, main, revoke]);
});

test('dispatch uses the single-repo Actions:write token and only the expected SHA input', async () => {
  const h = harness();
  assert.equal(await h.invoke(), 'dispatched');
  assert.deepEqual(h.keys(), [main, installation, mint, tokenRepos, workflow, main, dispatch, revoke]);
  assert.deepEqual(h.calls[2], { key: mint, authorization: 'Bearer app-jwt',
    body: { repositories: ['consumer'], permissions: { actions: 'write' } } });
  assert.deepEqual(h.calls[6], { key: dispatch, authorization: 'Bearer short-lived',
    body: { ref: 'main', inputs: { expected_core_sha: head } } });
  assert.equal(h.calls[5].authorization, 'Bearer source-token');
  assert.equal(h.calls[7].authorization, 'Bearer short-lived');
});

test('dry run proves token scope and workflow visibility without dispatch', async () => {
  const h = harness();
  assert.equal(await h.invoke(undefined, { ...env, RELEASE_TRIGGER_MODE: 'dry-run' }), 'dry-run');
  assert.deepEqual(h.keys(), [main, installation, mint, tokenRepos, workflow, main, revoke]);
});

test('refuses broad/wrong/public token scope, permissions and disabled workflow; revokes the token', async () => {
  for (const overrides of [
    { [tokenRepos]: { total_count: 2, repositories: [target] } },
    { [tokenRepos]: { total_count: 1, repositories: [{ ...target, full_name: 'example/other' }] } },
    { [tokenRepos]: { total_count: 1, repositories: [{ ...target, private: false }] } },
    { [mint]: { token: 'short-lived', permissions: { actions: 'read' } } },
    { [mint]: { token: 'short-lived', permissions: { actions: 'write', contents: 'write' } } },
    { [workflow]: { state: 'disabled_manually' } },
  ]) {
    const h = harness(overrides);
    await assert.rejects(h.invoke(), /^Error: Release trigger could not verify the scoped destination\.$/);
    assert.ok(!h.keys().includes(dispatch));
    assert.equal(h.keys().at(-1), revoke);
  }
});

test('API and transport failures are sanitized and are not retried', async () => {
  const unsafeError = () => { throw new Error('example/consumer private key'); };
  for (const { key, response, message } of [
    { key: main, response: unsafeError, message: 'read public main' },
    { key: installation, response: 404, message: 'locate the installation' },
    { key: mint, response: 403, message: 'create a scoped token' },
    { key: dispatch, response: unsafeError, message: 'dispatch the workflow' },
    { key: revoke, response: 403, message: 'revoke the scoped token' },
  ]) {
    const h = harness({ [key]: response });
    await assert.rejects(h.invoke(), { message: `Release trigger could not ${message}.` });
    if ([dispatch, revoke].includes(key)) assert.equal(h.keys().at(-1), revoke);
    assert.equal(h.keys().filter(k => k === key).length, 1);
  }
});
