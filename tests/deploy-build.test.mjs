import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const BUILD_SCRIPT = path.join(ROOT, 'scripts', 'build-deploy-dir.mjs');

function build(target) {
  try {
    const stdout = execFileSync('node', [BUILD_SCRIPT, target], {
      cwd: ROOT,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return { ok: true, stdout };
  } catch (error) {
    return { ok: false, stdout: error.stdout || '', stderr: error.stderr || '' };
  }
}

test('the deploy build excludes repo-only files', () => {
  const target = fs.mkdtempSync(path.join(os.tmpdir(), 'deploy-build-'));
  const result = build(target);
  assert.equal(result.ok, true, result.stderr);

  for (const excluded of ['package.json', 'package-lock.json', 'README.md', 'CLAUDE.md', 'docs', 'tests', 'scripts/verify-environments.mjs']) {
    assert.equal(
      fs.existsSync(path.join(target, excluded)),
      false,
      excluded + ' must not be uploaded to Cloudflare Pages',
    );
  }

  for (const included of ['index.html', '404.html', 'styles', 'blog', 'scripts/booking.js']) {
    assert.equal(fs.existsSync(path.join(target, included)), true, included + ' must be uploaded');
  }
});

test('the deploy build resolves root-absolute references against the site root', () => {
  const target = fs.mkdtempSync(path.join(os.tmpdir(), 'deploy-build-'));
  const blogIndex = path.join(ROOT, 'blog', 'index.html');
  const original = fs.readFileSync(blogIndex, 'utf8');

  try {
    // A root-absolute href in a subpage must resolve to /styles/site.css, not
    // /blog/styles/site.css. Regression guard for the site-root resolution.
    const inject = (href) => original.replace('</head>', '<link rel="stylesheet" href="' + href + '">' + String.fromCharCode(10) + '</head>');
    fs.writeFileSync(blogIndex, inject('/styles/site.css'));
    const valid = build(target);
    assert.equal(valid.ok, true, valid.stderr);

    fs.writeFileSync(blogIndex, inject('/styles/does-not-exist.css'));
    const broken = build(target);
    assert.equal(broken.ok, false, 'a broken root-absolute reference must fail the build');
    assert.match(broken.stderr, /does-not-exist\.css/);
  } finally {
    fs.writeFileSync(blogIndex, original);
  }
});

