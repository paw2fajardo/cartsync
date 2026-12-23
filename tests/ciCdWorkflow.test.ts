import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';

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

  it('should publish multi-arch images to Docker Hub with hybrid tagging and publish concurrency', () => {
    const workflow = readWorkflow();

    expect(workflow).toContain('docker-publish:');
    expect(workflow).toContain('IMAGE_NAME: paw2fajardo/cartsync');
    expect(workflow).toContain('docker/setup-qemu-action@v3');
    expect(workflow).toContain('docker/setup-buildx-action@v3');
    expect(workflow).toContain('docker/login-action@v3');
    expect(workflow).toContain('secrets.DOCKERHUB_USERNAME');
    expect(workflow).toContain('secrets.DOCKERHUB_TOKEN');
    expect(workflow).toContain('platforms: linux/amd64,linux/arm64');
    expect(workflow).toContain('type=semver,pattern=v{{version}}');
    expect(workflow).toContain('type=semver,pattern={{major}}.{{minor}}');
    expect(workflow).toContain('type=sha,prefix=sha-,format=short');
    expect(workflow).toContain('group: docker-publish');
    expect(workflow).toContain('cancel-in-progress: false');
  });
});
