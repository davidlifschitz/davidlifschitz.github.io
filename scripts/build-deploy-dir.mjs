// Build the directory that gets uploaded to Cloudflare Pages.
//
//   node scripts/build-deploy-dir.mjs [targetDir]
//
// The repo holds both the site and the tooling around it. Cloudflare Pages
// serves the whole directory verbatim, so repo-only files (planning docs,
// test suites, build scripts) have to be filtered out before upload.
//
// Note: `wrangler pages deploy` does not honor `.assetsignore` on this path,
// so the filtering happens here instead.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const TARGET = path.resolve(process.argv[2] || path.join(ROOT, '.deploy-dist'));

// Paths relative to the repo root. A directory entry removes the whole tree.
const EXCLUDED = [
  '.deploy-dist',
  '.git',
  '.github',
  '.wrangler',
  '.gitignore',
  '.gitmodules',
  '.DS_Store',
  'docs',
  'tests',
  'node_modules',
  'package.json',
  'package-lock.json',
  'CLAUDE.md',
  'README.md',
  'scripts/lib',
  'scripts/validate-site.mjs',
  'scripts/verify-environments.mjs',
  'scripts/update-loc-history.mjs',
  'scripts/ecosystem-repos.mjs',
  'scripts/sync-shortcutforge.mjs',
  'scripts/build-deploy-dir.mjs',
  'scripts/deploy-cloudflare-pages.sh',
  'scripts/space-mode.js',
  'scripts/hyperframes-fallback.js',
  'shortcutforge/package.json',
  'shortcutforge/README.md',
  'shortcutforge/SOURCE.md',
  'shortcutforge/validate.mjs',
  'shortcutforge/tests',
  'shortcutforge/node_modules',
  'assets/demos/README.md',
  'hyperframes/projects-reel/README.md',
];

const excluded = new Set(EXCLUDED);

function shouldExclude(relativePath) {
  if (excluded.has(relativePath)) return true;
  return EXCLUDED.some((entry) => relativePath.startsWith(entry + '/'));
}

function copyDir(from, to) {
  fs.mkdirSync(to, { recursive: true });
  for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
    const source = path.join(from, entry.name);
    const destination = path.join(to, entry.name);
    if (entry.isDirectory()) {
      copyDir(source, destination);
    } else if (entry.isFile()) {
      fs.copyFileSync(source, destination);
    }
  }
}

fs.rmSync(TARGET, { recursive: true, force: true });
fs.mkdirSync(TARGET, { recursive: true });

for (const entry of fs.readdirSync(ROOT, { withFileTypes: true })) {
  if (entry.isDirectory()) {
    if (excluded.has(entry.name)) continue;
    copyDir(path.join(ROOT, entry.name), path.join(TARGET, entry.name));
  } else if (entry.isFile()) {
    if (excluded.has(entry.name)) continue;
    fs.copyFileSync(path.join(ROOT, entry.name), path.join(TARGET, entry.name));
  }
}

// Second pass: drop files inside excluded directories that the recursive
// copy above already brought over.
let copied = 0;
function prune(dir, relativeBase = '') {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const relativePath = relativeBase ? `${relativeBase}/${entry.name}` : entry.name;
    const absolute = path.join(dir, entry.name);
    if (shouldExclude(relativePath)) {
      fs.rmSync(absolute, { recursive: true, force: true });
      continue;
    }
    if (entry.isDirectory()) prune(absolute, relativePath);
    else copied += 1;
  }
}
prune(TARGET);

// Verify every local href/src referenced by the built HTML still resolves.
const problems = [];
function walk(dir, relativeBase = '') {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const relativePath = relativeBase ? `${relativeBase}/${entry.name}` : entry.name;
    const absolute = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walk(absolute, relativePath);
      continue;
    }
    if (!entry.isFile() || !entry.name.endsWith('.html')) continue;
    const html = fs.readFileSync(absolute, 'utf8');
    const refs = [...html.matchAll(/\b(?:href|src|poster)="([^"]+)"/g)].map((m) => m[1]);
    const base = path.dirname(relativePath);
    for (const ref of refs) {
      if (/^(?:[a-z]+:|\/\/|#|data:|mailto:|tel:)/i.test(ref)) continue;
      const clean = ref.split(/[?#]/)[0];
      if (!clean) continue;
      // A leading slash is site-root-relative, not relative to the page.
      const absoluteTarget = clean.startsWith('/')
        ? path.join(TARGET, clean)
        : path.join(TARGET, path.join(base, clean));
      if (fs.existsSync(absoluteTarget)) continue;
      if (clean.endsWith('/') && fs.existsSync(path.join(absoluteTarget, 'index.html'))) continue;
      if (!path.extname(absoluteTarget) && fs.existsSync(path.join(absoluteTarget, 'index.html'))) continue;
      problems.push(`${relativePath} -> ${ref}`);
    }
  }
}
walk(TARGET);

if (problems.length > 0) {
  console.error('Deploy directory has broken local references:');
  for (const problem of problems) console.error('  ' + problem);
  process.exit(1);
}

console.log(`Built ${copied} files in ${path.relative(ROOT, TARGET) || TARGET}`);
