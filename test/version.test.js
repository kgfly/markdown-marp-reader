import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { setVersion } from '../scripts/set-version.mjs';

const roots = [];

async function makeRoot() {
  const root = await mkdtemp(path.join(os.tmpdir(), 'set-version-'));
  roots.push(root);
  await mkdir(path.join(root, 'src', 'extension'), { recursive: true });
  await writeFile(
    path.join(root, 'package.json'),
    `${JSON.stringify({ name: 'demo', version: '1.0.0' }, null, 2)}\n`,
  );
  await writeFile(
    path.join(root, 'src', 'extension', 'manifest.json'),
    `${JSON.stringify({ manifest_version: 3, version: '1.0.0' }, null, 2)}\n`,
  );
  return root;
}

afterEach(async () => {
  await Promise.all(
    roots.splice(0).map((root) => rm(root, { recursive: true, force: true })),
  );
});

describe('setVersion', () => {
  it('writes the version into package.json and the extension manifest', async () => {
    const root = await makeRoot();
    await setVersion('1.2.3', root);

    const pkg = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'));
    const manifest = JSON.parse(
      await readFile(path.join(root, 'src', 'extension', 'manifest.json'), 'utf8'),
    );
    expect(pkg.version).toBe('1.2.3');
    expect(manifest.version).toBe('1.2.3');
    expect(manifest.manifest_version).toBe(3);
  });

  it('preserves existing JSON formatting', async () => {
    const root = await makeRoot();
    const manifestPath = path.join(root, 'src', 'extension', 'manifest.json');
    await writeFile(
      manifestPath,
      `{\n  "manifest_version": 3,\n  "version": "1.0.0",\n  "host_permissions": [\n    "file:///*"\n  ]\n}\n`,
    );

    await setVersion('1.2.3', root);

    const manifest = await readFile(manifestPath, 'utf8');
    expect(manifest).toContain('"host_permissions": [\n    "file:///*"\n  ]');
  });

  it('rejects versions that are not X.Y.Z', async () => {
    await expect(setVersion('nightly-20261216')).rejects.toThrow(/X\.Y\.Z/);
    await expect(setVersion('v1.2.3')).rejects.toThrow(/X\.Y\.Z/);
  });
});
