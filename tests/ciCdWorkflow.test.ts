import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';
import { detectBumpType, bumpSemver } from '../scripts/next-version.js';

describe('GitHub Actions CI/CD Pipeline Configuration', () => {
  const rootDir = path.resolve(__dirname, '..');
  const workflowPath = path.join(rootDir, '.github', 'workflows', 'ci-cd.yml');
  const readWorkflow = () => fs.readFileSync(workflowPath, 'utf-8').replace(/\r\n/g, '\n');

  it('should exist at .github/workflows/ci-cd.yml', () => {
    expect(fs.existsSync(workflowPath)).toBe(true);
  });

  it('should configure triggers for PRs, master pushes, SemVer tags, and manual dispatch', () => {
    const workflow = readWorkflow();

    expect(workflow).toContain('branches:\n      - master');
    expect(workflow).toContain("tags:\n      - 'v*.*.*'");
    expect(workflow).toContain('pull_request:');
    expect(workflow).toContain('workflow_dispatch:');
    expect(workflow).toContain('permissions:\n  contents: read');
  });

  it('should run Node 22 build before tests in the ci job', () => {
    const workflow = readWorkflow();

    expect(workflow).toContain("NODE_VERSION: '22'");
    expect(workflow).toContain('npm ci');

    const buildIdx = workflow.indexOf('npm run build');
    const testIdx = workflow.indexOf('npm test');
    expect(buildIdx).toBeGreaterThan(-1);
    expect(testIdx).toBeGreaterThan(buildIdx);
  });

  it('should run a Docker container health smoke test before publishing', () => {
    const workflow = readWorkflow();

    expect(workflow).toContain('docker-verify:');
    expect(workflow).toContain('needs: ci');
    expect(workflow).toContain('platforms: linux/amd64');
    expect(workflow).toContain('load: true');
    expect(workflow).toContain('http://localhost:3001/api/health');
    expect(workflow).toContain('id="root"');
  });

  it('should auto-bump version, commit with [skip ci], and tag on master pushes', () => {
    const workflow = readWorkflow();

    expect(workflow).toContain('version-bump:');
    expect(workflow).toContain('contents: write');
    expect(workflow).toContain('fetch-depth: 0');
    expect(workflow).toContain('node scripts/next-version.js --apply');
    expect(workflow).toContain('[skip ci]');
    expect(workflow).toContain('git push origin HEAD:master "refs/tags/v${APP_VERSION}"');
  });

  it('should publish multi-arch images to Docker Hub with SemVer + latest + sha tags', () => {
    const workflow = readWorkflow();

    expect(workflow).toContain('docker-publish:');
    expect(workflow).toContain('IMAGE_NAME: paw2fajardo/cartsync');
    expect(workflow).toContain('docker/setup-qemu-action@v3');
    expect(workflow).toContain('docker/setup-buildx-action@v3');
    expect(workflow).toContain('docker/login-action@v3');
    expect(workflow).toContain('secrets.DOCKERHUB_USERNAME');
    expect(workflow).toContain('secrets.DOCKERHUB_TOKEN');
    expect(workflow).toContain('platforms: linux/amd64,linux/arm64');
    expect(workflow).toContain('type=raw,value=v${{ steps.release.outputs.app_version }}');
    expect(workflow).toContain('type=raw,value=${{ steps.release.outputs.major_minor }}');
    expect(workflow).toContain('type=raw,value=latest');
    expect(workflow).toContain('type=raw,value=sha-${{ steps.release.outputs.git_commit }}');
    expect(workflow).toContain('group: docker-publish');
    expect(workflow).toContain('cancel-in-progress: false');
  });
});

describe('Conventional Commits SemVer Calculator (scripts/next-version.js)', () => {
  it('should detect major bump (n1) for breaking change header or footer', () => {
    expect(detectBumpType(['feat!: redesign sync protocol'])).toBe('major');
    expect(detectBumpType(['fix(api)!: change response schema'])).toBe('major');
    expect(detectBumpType(['feat: update storage\n\nBREAKING CHANGE: drops v1 schema'])).toBe('major');
    expect(detectBumpType(['chore: cleanup\n\nBREAKING-CHANGE: removed legacy endpoint'])).toBe('major');
  });

  it('should detect minor bump (n2) for feat commits without breaking changes', () => {
    expect(detectBumpType(['feat: add dark mode toggle'])).toBe('minor');
    expect(detectBumpType(['fix: typo', 'feat(api): add GET /api/v1/items'])).toBe('minor');
  });

  it('should default to patch bump (n3) for fix, chore, ci, docs, or other commits', () => {
    expect(detectBumpType(['fix(sync): reconnect websocket'])).toBe('patch');
    expect(detectBumpType(['ci: add GitHub Actions pipeline'])).toBe('patch');
    expect(detectBumpType(['chore(release): bump version to v1.0.2', 'docs: update README'])).toBe('patch');
    expect(detectBumpType([])).toBe('patch');
  });

  it('should increment n1.n2.n3 accurately', () => {
    expect(bumpSemver('1.0.2', 'major')).toBe('2.0.0');
    expect(bumpSemver('1.0.2', 'minor')).toBe('1.1.0');
    expect(bumpSemver('1.0.2', 'patch')).toBe('1.0.3');
    expect(bumpSemver('v2.3.4', 'minor')).toBe('2.4.0');
  });
});
