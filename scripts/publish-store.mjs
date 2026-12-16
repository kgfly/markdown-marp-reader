#!/usr/bin/env node
/**
 * Uploads the packaged extension to the Chrome Web Store and submits it for
 * review, using the Chrome Web Store API v2
 * (https://developer.chrome.com/docs/webstore/using-api). No dependencies:
 * Node 20's fetch and crypto are enough.
 *
 * Credentials come from the environment, in one of two shapes:
 *
 *   Service account (recommended for CI):
 *     CWS_SERVICE_ACCOUNT_JSON  key JSON, or a path to the key file
 *     CWS_PUBLISHER_ID          publisher ID from the Developer Dashboard
 *
 *   OAuth client + refresh token (simplest to set up by hand):
 *     CWS_CLIENT_ID, CWS_CLIENT_SECRET, CWS_REFRESH_TOKEN
 *     CWS_PUBLISHER_ID
 *
 *   CWS_ITEM_ID is optional; it defaults to this extension's store ID.
 *
 * Usage:
 *   node scripts/publish-store.mjs [--status] [--zip <file>] [--skip-review]
 *                                  [--force] [--dry-run]
 *
 * The run is idempotent: if the version in package.json is already published or
 * already waiting for review, nothing is uploaded and the exit code stays 0.
 *
 * Exit codes: 0 = uploaded/submitted, already current, or deliberately skipped;
 * 1 = the store rejected the request or credentials are missing.
 */
import { createSign } from 'node:crypto';
import { appendFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const API = 'https://chromewebstore.googleapis.com';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const SCOPE = 'https://www.googleapis.com/auth/chromewebstore';
const DEFAULT_ITEM_ID = 'noegojfalclfdoieleekopcbeogmkafg';
const STORE_URL = `https://chromewebstore.google.com/detail/markdown-marp-reader/${DEFAULT_ITEM_ID}`;

class StoreError extends Error {
  constructor(message, { status, details } = {}) {
    super(message);
    this.name = 'StoreError';
    this.status = status;
    this.details = details;
  }
}

function summary(markdown) {
  const target = process.env.GITHUB_STEP_SUMMARY;
  if (!target) return;
  try {
    appendFileSync(target, `${markdown}\n`);
  } catch {
    // A missing summary file must never fail a publish.
  }
}

/* -------------------------------------------------------------------------- */
/* Credentials                                                                */
/* -------------------------------------------------------------------------- */

function base64url(value) {
  return Buffer.from(value).toString('base64url');
}

async function serviceAccountToken(source) {
  let json = source;
  if (!source.trimStart().startsWith('{')) json = await readFile(source, 'utf8');

  let key;
  try {
    key = JSON.parse(json);
  } catch {
    throw new StoreError('CWS_SERVICE_ACCOUNT_JSON is not valid JSON');
  }
  if (!key.client_email || !key.private_key) {
    throw new StoreError('the service account key lacks client_email/private_key');
  }

  const issuedAt = Math.floor(Date.now() / 1000);
  const header = base64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claims = base64url(
    JSON.stringify({
      iss: key.client_email,
      scope: SCOPE,
      aud: TOKEN_URL,
      iat: issuedAt,
      exp: issuedAt + 3600,
    }),
  );
  const signature = createSign('RSA-SHA256')
    .update(`${header}.${claims}`)
    .sign(key.private_key, 'base64url');

  return exchangeToken(
    new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: `${header}.${claims}.${signature}`,
    }),
    'service account',
  );
}

async function refreshTokenGrant(env) {
  return exchangeToken(
    new URLSearchParams({
      grant_type: 'refresh_token',
      client_id: env.CWS_CLIENT_ID,
      client_secret: env.CWS_CLIENT_SECRET,
      refresh_token: env.CWS_REFRESH_TOKEN,
    }),
    'refresh token',
  );
}

async function exchangeToken(body, label) {
  const response = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body,
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok || !payload.access_token) {
    throw new StoreError(
      `${label} exchange failed (${response.status}): ${
        payload.error_description || payload.error || 'no access_token'
      }`,
      { status: response.status },
    );
  }
  return payload.access_token;
}

async function accessToken(env) {
  if (env.CWS_SERVICE_ACCOUNT_JSON)
    return serviceAccountToken(env.CWS_SERVICE_ACCOUNT_JSON);
  if (env.CWS_CLIENT_ID && env.CWS_CLIENT_SECRET && env.CWS_REFRESH_TOKEN) {
    return refreshTokenGrant(env);
  }
  throw new StoreError(
    'no credentials: set CWS_SERVICE_ACCOUNT_JSON (recommended) or ' +
      'CWS_CLIENT_ID + CWS_CLIENT_SECRET + CWS_REFRESH_TOKEN',
  );
}

function itemName(env) {
  if (!env.CWS_PUBLISHER_ID) {
    throw new StoreError(
      'CWS_PUBLISHER_ID is missing (Developer Dashboard → Publisher → Settings)',
    );
  }
  return `publishers/${env.CWS_PUBLISHER_ID}/items/${env.CWS_ITEM_ID || DEFAULT_ITEM_ID}`;
}

/* -------------------------------------------------------------------------- */
/* API calls                                                                  */
/* -------------------------------------------------------------------------- */

async function call(url, token, { method = 'GET', body, contentType } = {}) {
  const headers = { authorization: `Bearer ${token}` };
  if (contentType) headers['content-type'] = contentType;

  const response = await fetch(url, { method, headers, body });
  const text = await response.text();
  let payload;
  try {
    payload = text ? JSON.parse(text) : {};
  } catch {
    payload = { raw: text };
  }

  if (!response.ok) {
    const message =
      payload?.error?.message || payload.raw || response.statusText || 'request failed';
    throw new StoreError(`Chrome Web Store API ${response.status}: ${message}`, {
      status: response.status,
      details: payload?.error?.details,
    });
  }
  return payload;
}

function revisionVersion(revision) {
  const channels = revision?.distributionChannels ?? [];
  return channels.map((channel) => channel.crxVersion).find(Boolean) ?? '';
}

function uploadSucceeded(state) {
  return /^(?:UPLOAD_)?(?:SUCCESS|SUCCEED(?:ED)?)$/i.test(state);
}

/** Uploads are asynchronous; poll until the package is actually stored. */
async function waitForUpload(name, token, timeoutMs = 120_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const { lastAsyncUploadState } = await fetchStatus(name, token);
    if (!lastAsyncUploadState || uploadSucceeded(lastAsyncUploadState)) return;
    if (/FAIL/i.test(lastAsyncUploadState)) {
      throw new StoreError(
        `upload failed (lastAsyncUploadState=${lastAsyncUploadState})`,
      );
    }
    await new Promise((resolve) => setTimeout(resolve, 3000));
  }
  throw new StoreError('upload did not finish within two minutes');
}

async function fetchStatus(name, token) {
  return call(`${API}/v2/${name}:fetchStatus`, token);
}

/* -------------------------------------------------------------------------- */
/* Main                                                                       */
/* -------------------------------------------------------------------------- */

function parseArgs(argv) {
  const options = { status: false, dryRun: false, skipReview: false, force: false };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--status') options.status = true;
    else if (arg === '--dry-run') options.dryRun = true;
    else if (arg === '--skip-review') options.skipReview = true;
    else if (arg === '--force') options.force = true;
    else if (arg === '--zip') options.zip = argv[(index += 1)];
    else if (arg.startsWith('--zip=')) options.zip = arg.slice('--zip='.length);
    else throw new StoreError(`unknown argument: ${arg}`);
  }
  return options;
}

async function readPackageVersion() {
  const pkg = JSON.parse(await readFile(path.join(ROOT, 'package.json'), 'utf8'));
  return pkg.version;
}

async function resolveZip(explicit, version) {
  return path.resolve(
    explicit ?? path.join(ROOT, 'release', `markdown-marp-reader-${version}.zip`),
  );
}

export async function publishToStore(options = {}, env = process.env) {
  const token = await accessToken(env);
  const name = itemName(env);
  const status = await fetchStatus(name, token);

  if (options.status) {
    console.log(JSON.stringify(status, null, 2));
    return { action: 'status', status };
  }

  if (status.takenDown) {
    throw new StoreError(
      'the item is taken down for a policy violation; resolve it in the ' +
        'Developer Dashboard before publishing again',
    );
  }
  if (status.warned) {
    console.warn('::warning::the item is warned for a policy violation');
  }

  const version = await readPackageVersion();
  const published = revisionVersion(status.publishedItemRevisionStatus);
  const submitted = revisionVersion(status.submittedItemRevisionStatus);
  const submittedState = status.submittedItemRevisionStatus?.state ?? '';

  if (!options.force && published === version) {
    console.log(`Version ${version} is already published; nothing to do.`);
    summary(
      `:white_check_mark: ${version} is already live on the store — nothing to upload.`,
    );
    return { action: 'skipped', reason: 'already-published', version, url: STORE_URL };
  }
  if (!options.force && submitted === version) {
    console.log(
      `Version ${version} is already submitted (${submittedState || 'pending'}).`,
    );
    summary(
      `:hourglass_flowing_sand: ${version} is already submitted ` +
        `(${submittedState || 'pending'}) — no new upload.`,
    );
    return { action: 'skipped', reason: 'already-submitted', version, url: STORE_URL };
  }

  const zipPath = await resolveZip(options.zip, version);
  const zip = await readFile(zipPath);
  const shown = zipPath.startsWith(`${ROOT}${path.sep}`)
    ? path.relative(ROOT, zipPath)
    : zipPath;
  console.log(
    `Uploading ${shown} (${(zip.length / 1024 / 1024).toFixed(2)} MB) ` +
      `as version ${version}…`,
  );
  if (options.dryRun) {
    console.log('Dry run: stopping before the upload request.');
    return { action: 'dry-run', version };
  }

  const upload = await call(`${API}/upload/v2/${name}:upload`, token, {
    method: 'POST',
    body: zip,
    contentType: 'application/octet-stream',
  });
  console.log(`Upload state: ${upload.uploadState || 'unknown'}`);
  if (upload.uploadState && !uploadSucceeded(upload.uploadState)) {
    if (/IN_PROGRESS/i.test(upload.uploadState)) await waitForUpload(name, token);
    else throw new StoreError(`upload rejected (state ${upload.uploadState})`);
  }
  if (upload.crxVersion && upload.crxVersion !== version) {
    throw new StoreError(
      `the uploaded package is ${upload.crxVersion} but package.json says ${version}`,
    );
  }

  let submission;
  try {
    submission = await call(`${API}/v2/${name}:publish`, token, {
      method: 'POST',
      contentType: 'application/json',
      body: JSON.stringify({
        publishType: 'DEFAULT_PUBLISH',
        ...(options.skipReview ? { skipReview: true } : {}),
      }),
    });
  } catch (error) {
    // A pending review or an identical submission is a state, not a broken
    // release: report it and let the run stay green.
    if (error instanceof StoreError && /review|pending|already/i.test(error.message)) {
      console.warn(`::warning::publish not accepted: ${error.message}`);
      summary(`:warning: publish not accepted: ${error.message}`);
      return { action: 'skipped', reason: 'publish-rejected', version, url: STORE_URL };
    }
    throw error;
  }

  const warnings = (submission.warningInfo?.warnings ?? []).map(
    (item) => item.description,
  );
  for (const warning of warnings) console.warn(`::warning::${warning}`);

  console.log(`Submitted ${version} — state ${submission.state || 'unknown'}`);
  console.log(`Store page: ${STORE_URL}`);
  summary(
    [
      `:rocket: Submitted **${version}** to the Chrome Web Store`,
      '',
      `- state: \`${submission.state || 'unknown'}\``,
      `- store: ${STORE_URL}`,
      warnings.length ? `- warnings: ${warnings.join('; ')}` : '',
    ]
      .filter(Boolean)
      .join('\n'),
  );

  return {
    action: 'submitted',
    version,
    state: submission.state,
    warnings,
    url: STORE_URL,
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  publishToStore(parseArgs(process.argv.slice(2)))
    .then((result) => {
      if (result.action === 'skipped') console.log(`Skipped: ${result.reason}`);
    })
    .catch((error) => {
      console.error(error instanceof StoreError ? error.message : error);
      if (error?.details) console.error(JSON.stringify(error.details, null, 2));
      console.error(
        'Credential setup: doc/developer.md → Publishing → Chrome Web Store.',
      );
      process.exitCode = 1;
    });
}
