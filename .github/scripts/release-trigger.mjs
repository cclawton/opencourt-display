import { sign } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const api = 'https://api.github.com';
const repoName = /^[A-Za-z0-9-]+\/[A-Za-z0-9_-][A-Za-z0-9_.-]*$/;
const sha = /^[0-9a-f]{40}$/;
const validSha = value => typeof value === 'string' && sha.test(value);
const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
class TriggerError extends Error {}

function appJwt(id, key) {
  const now = Math.floor(Date.now() / 1000);
  const data = `${encode({ alg: 'RS256', typ: 'JWT' })}.${encode({ iss: id, iat: now - 60, exp: now + 540 })}`;
  return `${data}.${sign('RSA-SHA256', Buffer.from(data), key).toString('base64url')}`;
}

function trustedHead(event, env) {
  const run = event?.workflow_run;
  const sameRepository = repo => repo?.full_name === env.GITHUB_REPOSITORY &&
    Number.isSafeInteger(repo?.id) && String(repo.id) === env.GITHUB_REPOSITORY_ID;
  if (env.GITHUB_EVENT_NAME !== 'workflow_run' || !repoName.test(env.GITHUB_REPOSITORY) ||
      event?.action !== 'completed' || !sameRepository(event.repository) ||
      !run || !sameRepository(run.repository) || !sameRepository(run.head_repository) ||
      run.name !== 'Checks' || run.path !== '.github/workflows/checks.yml' || run.event !== 'push' ||
      run.status !== 'completed' || run.conclusion !== 'success' || run.head_branch !== 'main' ||
      !validSha(run.head_sha)) return null;
  return run.head_sha;
}

// Keep API response bodies, request URLs, and raw exception details out of public logs.
async function step(phase, operation) {
  try {
    return await operation();
  } catch {
    throw new TriggerError(`Release trigger could not ${phase}.`);
  }
}

export async function runTrigger(event, env, deps = {}) {
  const { RELEASE_TRIGGER_MODE: mode, RELEASE_APP_ID: id, RELEASE_APP_KEY: key,
    RELEASE_TARGET: target, RELEASE_WORKFLOW: workflow, GITHUB_TOKEN: publicToken } = env;
  if (!mode || !id || !key || !target || !workflow) return 'disabled';
  if (!['dry-run', 'dispatch'].includes(mode) || !/^[1-9][0-9]*$/.test(id) ||
      !repoName.test(target) || !/^[A-Za-z0-9_-][A-Za-z0-9_.-]*\.ya?ml$/.test(workflow))
    throw new TriggerError('Release trigger configuration is invalid.');

  const head = trustedHead(event, env);
  if (!head) return 'untrusted';
  const fetch = deps.fetch ?? globalThis.fetch;
  async function request(path, token, method = 'GET', body) {
    const response = await fetch(`${api}${path}`, {
      method, redirect: 'error', signal: AbortSignal.timeout(15000),
      headers: { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28',
        ...(token && { Authorization: `Bearer ${token}` }), ...(body && { 'Content-Type': 'application/json' }) },
      ...(body && { body: JSON.stringify(body) }),
    });
    if (!response.ok) throw new Error('GitHub request failed');
    if (method === 'GET' || path.endsWith('/access_tokens')) return response.json();
  }

  const readMain = () => step('read public main', async () => {
    const revision = (await request(`/repos/${env.GITHUB_REPOSITORY}/git/ref/heads/main`, publicToken)).object?.sha;
    if (!validSha(revision)) throw new Error('Invalid main revision');
    return revision;
  });
  if (await readMain() !== head) return 'stale';
  const installation = await step('locate the installation', async () => {
    const jwt = (deps.appJwt ?? appJwt)(id, key);
    const { id: installationId } = await request(`/repos/${target}/installation`, jwt);
    if (!Number.isSafeInteger(installationId) || installationId < 1) throw new Error('Invalid installation');
    return { id: installationId, jwt };
  });
  const minted = await step('create a scoped token', async () => {
    const result = await request(`/app/installations/${installation.id}/access_tokens`, installation.jwt, 'POST', {
      repositories: [target.split('/')[1]], permissions: { actions: 'write' },
    });
    if (typeof result.token !== 'string' || !result.token) throw new Error('Missing token');
    return result;
  });

  const token = minted.token;
  const workflowPath = `/repos/${target}/actions/workflows/${workflow}`;
  let result;
  let revokeFailure;
  try {
    await step('verify the scoped destination', async () => {
      const permissions = minted.permissions;
      if (permissions?.actions !== 'write' || Object.entries(permissions).some(([name, value]) =>
        name !== 'actions' && !(name === 'metadata' && value === 'read'))) throw new Error('Unexpected permissions');
      const scope = await request('/installation/repositories?per_page=2', token);
      if (scope.total_count !== 1 || scope.repositories.length !== 1 || scope.repositories[0].private !== true ||
          scope.repositories[0].full_name.toLowerCase() !== target.toLowerCase()) throw new Error('Unexpected repository');
      if ((await request(workflowPath, token)).state !== 'active') throw new Error('Workflow not active');
    });
    if (await readMain() !== head) result = 'stale';
    else if (mode === 'dry-run') result = 'dry-run';
    else {
      await step('dispatch the workflow', () => request(`${workflowPath}/dispatches`, token, 'POST', {
        ref: 'main', inputs: { expected_core_sha: head },
      }));
      result = 'dispatched';
    }
  } finally {
    try {
      await step('revoke the scoped token', () => request('/installation/token', token, 'DELETE'));
    } catch (error) {
      // Preserve the original sanitized failure; the installation token still expires.
      revokeFailure = error;
    }
  }
  if (revokeFailure) throw revokeFailure;
  return result;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const messages = {
    disabled: 'Release trigger is not configured; no request sent.',
    untrusted: 'No eligible Checks run; no request sent.',
    stale: 'Public main has advanced; no dispatch sent.',
    'dry-run': 'Release trigger verified its destination in dry-run mode; no dispatch sent.',
    dispatched: 'Release trigger dispatch accepted.',
  };
  try {
    const event = await step('read the workflow event', () => JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8')));
    console.log(messages[await runTrigger(event, process.env)]);
  } catch (error) {
    // Only emit errors produced here, with fixed text and no API causes.
    console.error(error instanceof TriggerError ? error.message : 'Release trigger failed.');
    process.exitCode = 1;
  }
}
