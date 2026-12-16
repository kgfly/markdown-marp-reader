import { generateKeyPairSync, verify } from 'node:crypto';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { publishToStore } from '../scripts/publish-store.mjs';

const { version } = JSON.parse(
  await readFile(path.join(process.cwd(), 'package.json'), 'utf8'),
);

const ENV = {
  CWS_CLIENT_ID: 'client-id',
  CWS_CLIENT_SECRET: 'client-secret',
  CWS_REFRESH_TOKEN: 'refresh-token',
  CWS_PUBLISHER_ID: 'pub-123',
};

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function mockFetch(routes) {
  const calls = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url, init = {}) => {
      const target = String(url);
      calls.push({ url: target, method: init.method ?? 'GET', body: init.body });
      for (const [fragment, handler] of routes) {
        if (target.includes(fragment)) return handler(init);
      }
      throw new Error(`unexpected request: ${target}`);
    }),
  );
  return calls;
}

function revision(crxVersion, state) {
  return { state, distributionChannels: [{ deployPercentage: 100, crxVersion }] };
}

function statusBody({ published, submitted, ...rest } = {}) {
  return {
    itemId: 'item-1',
    ...(published
      ? { publishedItemRevisionStatus: revision(published, 'PUBLISHED') }
      : {}),
    ...(submitted
      ? { submittedItemRevisionStatus: revision(submitted, 'PENDING_REVIEW') }
      : {}),
    ...rest,
  };
}

async function zipPath() {
  const dir = await mkdtemp(path.join(tmpdir(), 'cws-'));
  const file = path.join(dir, `markdown-marp-reader-${version}.zip`);
  await writeFile(file, Buffer.from('PK\u0003\u0004fake zip'));
  return file;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('publishToStore', () => {
  it('requires credentials', async () => {
    mockFetch([]);
    await expect(publishToStore({}, { CWS_PUBLISHER_ID: 'pub' })).rejects.toThrow(
      /no credentials/,
    );
  });

  it('signs a service-account JWT and skips via that path', async () => {
    const { publicKey, privateKey } = generateKeyPairSync('rsa', {
      modulusLength: 2048,
      publicKeyEncoding: { type: 'spki', format: 'pem' },
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    });
    const calls = mockFetch([
      ['oauth2.googleapis.com', () => json({ access_token: 'sa-token' })],
      [':fetchStatus', () => json(statusBody({ published: version }))],
    ]);

    const result = await publishToStore(
      {},
      {
        CWS_SERVICE_ACCOUNT_JSON: JSON.stringify({
          client_email: 'ci@project.iam.gserviceaccount.com',
          private_key: privateKey,
        }),
        CWS_PUBLISHER_ID: 'pub-123',
      },
    );

    expect(result.action).toBe('skipped');

    const body = new URLSearchParams(String(calls[0].body));
    expect(body.get('grant_type')).toBe('urn:ietf:params:oauth:grant-type:jwt-bearer');
    const [header, claims, signature] = body.get('assertion').split('.');
    const decoded = JSON.parse(Buffer.from(claims, 'base64url').toString());
    expect(JSON.parse(Buffer.from(header, 'base64url').toString())).toMatchObject({
      alg: 'RS256',
    });
    expect(decoded).toMatchObject({
      iss: 'ci@project.iam.gserviceaccount.com',
      aud: 'https://oauth2.googleapis.com/token',
      scope: 'https://www.googleapis.com/auth/chromewebstore',
    });
    expect(
      verify(
        'RSA-SHA256',
        Buffer.from(`${header}.${claims}`),
        publicKey,
        Buffer.from(signature, 'base64url'),
      ),
    ).toBe(true);
  });

  it('requires a publisher id', async () => {
    mockFetch([['oauth2.googleapis.com', () => json({ access_token: 'token' })]]);
    await expect(publishToStore({}, { ...ENV, CWS_PUBLISHER_ID: '' })).rejects.toThrow(
      /CWS_PUBLISHER_ID/,
    );
  });

  it('prints the item status with --status and nothing else', async () => {
    const calls = mockFetch([
      ['oauth2.googleapis.com', () => json({ access_token: 'token' })],
      [':fetchStatus', () => json(statusBody({ published: version }))],
    ]);
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});

    const result = await publishToStore({ status: true }, ENV);

    expect(result.action).toBe('status');
    expect(result.status.publishedItemRevisionStatus.state).toBe('PUBLISHED');
    expect(log.mock.calls.flat().join(' ')).toContain('PUBLISHED');
    expect(calls.some((call) => call.url.includes(':upload'))).toBe(false);
  });

  it('skips when the version is already published', async () => {
    const calls = mockFetch([
      ['oauth2.googleapis.com', () => json({ access_token: 'token' })],
      [':fetchStatus', () => json(statusBody({ published: version }))],
    ]);

    const result = await publishToStore({}, ENV);

    expect(result).toMatchObject({ action: 'skipped', reason: 'already-published' });
    expect(calls.some((call) => call.url.includes(':upload'))).toBe(false);
  });

  it('skips when the version is already awaiting review', async () => {
    mockFetch([
      ['oauth2.googleapis.com', () => json({ access_token: 'token' })],
      [
        ':fetchStatus',
        () => json(statusBody({ published: '0.9.0', submitted: version })),
      ],
    ]);

    const result = await publishToStore({}, ENV);

    expect(result).toMatchObject({ action: 'skipped', reason: 'already-submitted' });
  });

  it('uploads and submits a new version', async () => {
    const calls = mockFetch([
      ['oauth2.googleapis.com', () => json({ access_token: 'token' })],
      [':fetchStatus', () => json(statusBody({ published: '0.9.0' }))],
      [':upload', () => json({ uploadState: 'UPLOAD_SUCCESS', crxVersion: version })],
      [':publish', () => json({ state: 'SUBMITTED_FOR_REVIEW' })],
    ]);

    const result = await publishToStore({ zip: await zipPath() }, ENV);

    expect(result).toMatchObject({ action: 'submitted', state: 'SUBMITTED_FOR_REVIEW' });
    expect(calls.map((call) => call.method)).toEqual(['POST', 'GET', 'POST', 'POST']);
    expect(calls[2].url).toContain('/upload/v2/publishers/pub-123/items/');
  });

  it('accepts the SUCCEEDED upload state returned by the store', async () => {
    mockFetch([
      ['oauth2.googleapis.com', () => json({ access_token: 'token' })],
      [':fetchStatus', () => json(statusBody({ published: '0.9.0' }))],
      [':upload', () => json({ uploadState: 'SUCCEEDED', crxVersion: version })],
      [':publish', () => json({ state: 'SUBMITTED_FOR_REVIEW' })],
    ]);

    const result = await publishToStore({ zip: await zipPath() }, ENV);

    expect(result).toMatchObject({ action: 'submitted', state: 'SUBMITTED_FOR_REVIEW' });
  });

  it('stops before uploading on a dry run', async () => {
    const calls = mockFetch([
      ['oauth2.googleapis.com', () => json({ access_token: 'token' })],
      [':fetchStatus', () => json(statusBody({ published: '0.9.0' }))],
    ]);

    const result = await publishToStore({ dryRun: true, zip: await zipPath() }, ENV);

    expect(result.action).toBe('dry-run');
    expect(calls.some((call) => call.url.includes(':upload'))).toBe(false);
  });

  it('treats a rejected publish during a pending review as a skip', async () => {
    mockFetch([
      ['oauth2.googleapis.com', () => json({ access_token: 'token' })],
      [
        ':fetchStatus',
        () => json(statusBody({ published: '0.9.0', submitted: '0.9.1' })),
      ],
      [':upload', () => json({ uploadState: 'UPLOAD_SUCCESS', crxVersion: version })],
      [':publish', () => json({ error: { message: 'item is pending review' } }, 400)],
    ]);
    vi.spyOn(console, 'warn').mockImplementation(() => {});

    const result = await publishToStore({ zip: await zipPath() }, ENV);

    expect(result).toMatchObject({ action: 'skipped', reason: 'publish-rejected' });
  });

  it('fails loudly when the item is taken down', async () => {
    mockFetch([
      ['oauth2.googleapis.com', () => json({ access_token: 'token' })],
      [':fetchStatus', () => json(statusBody({ published: '0.9.0', takenDown: true }))],
    ]);

    await expect(publishToStore({}, ENV)).rejects.toThrow(/taken down/);
  });

  it('surfaces API errors with the store message', async () => {
    mockFetch([
      ['oauth2.googleapis.com', () => json({ access_token: 'token' })],
      [':fetchStatus', () => json({ error: { message: 'bad item' } }, 403)],
    ]);

    await expect(publishToStore({}, ENV)).rejects.toThrow(/Chrome Web Store API 403/);
  });
});
