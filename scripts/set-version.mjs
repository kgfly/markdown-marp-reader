#!/usr/bin/env node
/**
 * Writes a release version into package.json and src/extension/manifest.json.
 *
 * Release builds derive the version from the tag, so the checked-in version
 * does not have to be updated before dispatching a release.
 */
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TARGETS = ['package.json', path.join('src', 'extension', 'manifest.json')];

export async function setVersion(version, root = ROOT) {
  if (!/^\d+\.\d+\.\d+$/.test(version)) {
    throw new Error(`version '${version}' is not of the form X.Y.Z`);
  }

  for (const relative of TARGETS) {
    const file = path.join(root, relative);
    const data = JSON.parse(await readFile(file, 'utf8'));
    data.version = version;
    await writeFile(file, `${JSON.stringify(data, null, 2)}\n`);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const version = process.argv[2] ?? process.env.VERSION;
  setVersion(version).catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
