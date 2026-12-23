import fs from 'fs';
import path from 'path';
import { execSync } from 'child_process';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

/**
 * Determine SemVer bump type from a list of commit messages (subject + body).
 * Follows Conventional Commits:
 *  - major (n1): BREAKING CHANGE / BREAKING-CHANGE footer or `!:` in header
 *  - minor (n2): feat: / feat(scope):
 *  - patch (n3): fix:, chore:, ci:, docs:, refactor:, etc. (default)
 *
 * @param {string[]} messages
 * @returns {'major' | 'minor' | 'patch'}
 */
export function detectBumpType(messages) {
  let hasMinor = false;

  for (const raw of messages) {
    const msg = (raw || '').trim();
    if (!msg) continue;

    const header = msg.split(/\r?\n/)[0].trim();

    if (/^chore\(release\):/i.test(header)) {
      continue;
    }

    if (
      /^[a-z]+(\([^)]+\))?!:/i.test(header) ||
      /^BREAKING[ -]CHANGE:/m.test(msg)
    ) {
      return 'major';
    }

    if (/^feat(\([^)]+\))?:/i.test(header)) {
      hasMinor = true;
    }
  }

  return hasMinor ? 'minor' : 'patch';
}

/**
 * Increment a SemVer string (n1.n2.n3) by bumpType.
 *
 * @param {string} currentVersion
 * @param {'major' | 'minor' | 'patch'} bumpType
 * @returns {string}
 */
export function bumpSemver(currentVersion, bumpType) {
  const parts = currentVersion.replace(/^v/, '').split('-')[0].split('.').map(Number);
  while (parts.length < 3) parts.push(0);

  if (bumpType === 'major') {
    return `${parts[0] + 1}.0.0`;
  }
  if (bumpType === 'minor') {
    return `${parts[0]}.${parts[1] + 1}.0`;
  }
  return `${parts[0]}.${parts[1]}.${parts[2] + 1}`;
}

function getCommitsSinceLastTag(cwd) {
  let lastTag = '';
  try {
    lastTag = execSync('git describe --tags --abbrev=0 --match "v*.*.*"', {
      cwd,
      stdio: ['ignore', 'pipe', 'ignore'],
    })
      .toString()
      .trim();
  } catch {
    lastTag = '';
  }

  const range = lastTag ? `${lastTag}..HEAD` : 'HEAD~1..HEAD';
  let output = '';
  try {
    output = execSync(`git log --no-merges --format=%B%x1e ${range}`, {
      cwd,
      stdio: ['ignore', 'pipe', 'ignore'],
    })
      .toString()
      .trim();
  } catch {
    output = execSync('git log -1 --format=%B', { cwd }).toString().trim();
  }

  const messages = output
    .split('\x1e')
    .map((s) => s.trim())
    .filter(Boolean);

  return { lastTag, messages };
}

function runCli() {
  const pkgPath = path.join(rootDir, 'package.json');
  const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
  const currentVersion = pkg.version || '1.0.0';
  const { lastTag, messages } = getCommitsSinceLastTag(rootDir);
  const bumpType = detectBumpType(messages);
  const nextVersion = bumpSemver(currentVersion, bumpType);

  const shouldApply = process.argv.includes('--apply');
  if (shouldApply) {
    pkg.version = nextVersion;
    fs.writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + '\n', 'utf8');
  }

  const result = {
    lastTag: lastTag || null,
    currentVersion,
    bumpType,
    nextVersion,
    commitCount: messages.length,
  };

  if (process.env.GITHUB_OUTPUT) {
    const lines = [
      `last_tag=${lastTag}`,
      `current_version=${currentVersion}`,
      `bump_type=${bumpType}`,
      `next_version=${nextVersion}`,
    ].join('\n');
    fs.appendFileSync(process.env.GITHUB_OUTPUT, `${lines}\n`, 'utf8');
  }

  console.log(JSON.stringify(result, null, 2));
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  runCli();
}
