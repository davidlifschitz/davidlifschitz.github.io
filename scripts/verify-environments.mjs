// Verify the prod/UAT split end to end.
//
//   node scripts/verify-environments.mjs
//
// Checks, in one pass:
//   - production (davidplifschitz.com) and UAT (davidlifschitz.github.io) return 200
//   - the production domain is the canonical URL on both
//   - the GitHub Pages source branch is `uat`
//   - the live content matches the expected branch tip
//
// Exits non-zero if any check fails, so it can run in CI or a pre-push hook.
//
//   node scripts/verify-environments.mjs --wait [--timeout=300]
//
// --wait blocks until GitHub Pages finishes building the current origin/uat tip
// (or the timeout elapses), then runs the checks. Use it right after a push so
// you don't have to poll the Pages build status by hand.

import { execFileSync } from 'node:child_process';

const PROD = 'https://davidplifschitz.com';
const PROD_WWW = 'https://www.davidplifschitz.com';
const UAT = 'https://davidlifschitz.github.io';
const REPO = 'davidlifschitz/davidlifschitz.github.io';

const waitForBuild = process.argv.includes('--wait');
const timeoutArg = process.argv.find((arg) => arg.startsWith('--timeout='));
const waitTimeoutMs = timeoutArg ? Number(timeoutArg.split('=')[1]) * 1000 : 300_000;

const failures = [];
const checks = [];

function check(label, ok, detail = '') {
  checks.push({ label, ok, detail });
  if (!ok) failures.push(label + (detail ? ` (${detail})` : ''));
}

function get(url, { followRedirects = true } = {}) {
  const args = ['-sS', '-L', '--max-time', '25', '-w', '\n%{http_code}', url];
  if (!followRedirects) args.splice(1, 0, '--max-redirs', '0');
  const out = execFileSync('curl', args, { encoding: 'utf8', maxBuffer: 40 * 1024 * 1024 });
  const idx = out.lastIndexOf('\n');
  return { status: Number(out.slice(idx + 1).trim()), body: out.slice(0, idx) };
}

function sha256(text) {
  return execFileSync('shasum', ['-a', '256'], { input: text, encoding: 'utf8' }).split(' ')[0];
}

function git(args, cwd) {
  return execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
}

// Raw blob content: trimming would change the sha of the comparison target.
function gitRaw(args, cwd) {
  return execFileSync('git', args, { cwd, encoding: 'utf8' });
}

function gh(args) {
  return execFileSync('gh', args, { encoding: 'utf8', maxBuffer: 40 * 1024 * 1024 });
}

async function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// Wait until the Pages build for the expected commit is done, so the live-body
// comparison below does not race a build that is still running.
async function waitForPagesBuild(expectedCommit) {
  const deadline = Date.now() + waitTimeoutMs;
  while (Date.now() < deadline) {
    const build = JSON.parse(gh(['api', `repos/${REPO}/pages/builds/latest`]));
    const short = (build.commit || '').slice(0, 7);
    const atTip = expectedCommit.startsWith(short) || short.startsWith(expectedCommit.slice(0, 7));
    if (build.status === 'built' && atTip) {
      console.log(`GitHub Pages built ${short}.`);
      return true;
    }
    console.log(`Waiting on GitHub Pages build (status=${build.status} commit=${short}) ...`);
    await sleep(10_000);
  }
  console.log('Timed out waiting for the GitHub Pages build; running checks anyway.');
  return false;
}

const prod = get(PROD + '/');
check('production returns 200', prod.status === 200, `status=${prod.status}`);

// Optionally block until the Pages build for the current uat tip is done, so the
// live-body comparison below does not race an in-flight build.
let expectedUatCommit = null;
try {
  expectedUatCommit = git(['rev-parse', 'origin/uat']);
} catch {
  // origin/uat may be absent in a fresh clone; the sha check below reports it.
}
if (waitForBuild && expectedUatCommit) {
  await waitForPagesBuild(expectedUatCommit);
}

const prodWww = get(PROD_WWW + '/');
check('www production returns 200', prodWww.status === 200, `status=${prodWww.status}`);

const uat = get(UAT + '/');
check('UAT returns 200', uat.status === 200, `status=${uat.status}`);

const canonical = (html) => (html.match(/rel="canonical"[^>]*href="([^"]+)"/) || [])[1] || '';

const prodCanonical = canonical(prod.body);
check(
  'production canonical is the production domain',
  prodCanonical.startsWith(PROD),
  prodCanonical || 'no canonical tag',
);

const uatCanonical = canonical(uat.body);
check(
  'UAT canonical points at the production domain',
  uatCanonical.startsWith(PROD),
  uatCanonical || 'no canonical tag',
);

const pages = JSON.parse(gh(['api', `repos/${REPO}/pages`]));
check(
  'GitHub Pages builds from the uat branch',
  pages?.source?.branch === 'uat',
  `branch=${pages?.source?.branch ?? '(none)'}`,
);

// The live UAT body must match the uat branch tip, so the staging site is not
// serving a stale build.
let uatLocal = null;
try {
  uatLocal = gitRaw(['show', 'origin/uat:index.html']);
  check(
    'live UAT matches origin/uat:index.html',
    sha256(uat.body) === sha256(uatLocal),
    'content sha differs',
  );
} catch (error) {
  check('live UAT matches origin/uat:index.html', false, String(error.message).slice(0, 120));
}

for (const { label, ok, detail } of checks) {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail && !ok ? ` — ${detail}` : ''}`);
}

if (failures.length) {
  console.error(`\n${failures.length} environment check(s) failed.`);
  process.exit(1);
}

console.log('\nAll environment checks passed.');
