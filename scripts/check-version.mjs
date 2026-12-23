#!/usr/bin/env node
// Fails when VERSION is not a release number, or is not the newest one in CHANGELOG.md.
// The image build tags every image with VERSION, and an empty one drops that tag without an error:
// v0.2.97.189 was merged with an empty file, and its images got only `main`, `latest` and `sha-…`.
import { readFileSync } from 'node:fs';

const read = (name) => readFileSync(new URL(`../${name}`, import.meta.url), 'utf8');

const version = read('VERSION').trim();
const newest = read('CHANGELOG.md').match(/^## \[([^\]]+)\]/m)?.[1];

if (!/^\d+\.\d+\.\d+\.\d+$/.test(version)) {
  console.error(`✗ VERSION must hold a release number such as 0.2.97.189, found "${version}".`);
  process.exit(1);
}
if (version !== newest) {
  console.error(`✗ VERSION is ${version}, but the newest CHANGELOG.md entry is ${newest}. Bump both together.`);
  process.exit(1);
}
console.log(`version check OK (${version})`);
