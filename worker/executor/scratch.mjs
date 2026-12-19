import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

/**
 * Resolves a tmpfs/shm-backed root directory for per-job scratch artifacts.
 * Falls back cleanly to `os.tmpdir()` when `/dev/shm` is unavailable or read-only.
 *
 * @param {string} [overrideRoot]
 * @returns {string}
 */
export function resolveScratchRoot(overrideRoot) {
  if (overrideRoot) return overrideRoot;
  const shmBase = '/dev/shm';
  try {
    fs.accessSync(shmBase, fs.constants.W_OK);
    return path.join(shmBase, 'qaforge');
  } catch {
    return path.join(os.tmpdir(), 'qaforge-scratch');
  }
}

/**
 * Sanitizes a path segment so untrusted IDs or filenames cannot escape the job scratch directory.
 *
 * @param {string} segment
 * @returns {string}
 */
function safeSegment(segment) {
  return String(segment || 'item').replace(/[^a-zA-Z0-9._-]/g, '_');
}

/**
 * Creates an isolated temporary workspace scoped to a single job execution.
 * This is the ONLY module inside `worker/` permitted to invoke filesystem APIs.
 *
 * @param {string} jobId
 * @param {{ rootDir?: string }} [options]
 */
export function createJobScratch(jobId, options = {}) {
  const root = resolveScratchRoot(options.rootDir);
  fs.mkdirSync(root, { recursive: true, mode: 0o700 });
  const dir = path.join(root, safeSegment(jobId));
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });

  /** @param {string} filename */
  const pathFor = (filename) => {
    const clean = safeSegment(filename);
    const full = path.resolve(dir, clean);
    if (!full.startsWith(path.resolve(dir))) {
      throw new Error(`Scratch path traversal rejected for ${filename}`);
    }
    return full;
  };

  return {
    dir,
    pathFor,
    /**
     * @param {string} filename
     * @param {Buffer | Uint8Array | string} data
     */
    async writeFile(filename, data) {
      const target = pathFor(filename);
      await fs.promises.writeFile(target, data, { mode: 0o600 });
      return target;
    },
    /** @param {string} filePath */
    createReadStream(filePath) {
      return fs.createReadStream(filePath);
    },
    /** @param {string} filePath */
    async sha256(filePath) {
      const hash = crypto.createHash('sha256');
      await new Promise((resolve, reject) => {
        const rs = fs.createReadStream(filePath);
        rs.on('data', (chunk) => hash.update(chunk));
        rs.on('end', () => resolve(undefined));
        rs.on('error', reject);
      });
      const st = await fs.promises.stat(filePath);
      return { sha256: hash.digest('hex'), bytes: Number(st.size) };
    },
    /** @param {string} filePath */
    async stat(filePath) {
      return fs.promises.stat(filePath);
    },
    /** @param {string} filePath */
    async removeFile(filePath) {
      await fs.promises.rm(filePath, { force: true });
    },
    async cleanup() {
      await fs.promises.rm(dir, { recursive: true, force: true });
    },
  };
}

/**
 * Streams a file via Node ReadStream without exposing `node:fs` to callers outside `scratch.mjs`.
 *
 * @param {string} filePath
 */
export function openScratchReadStream(filePath) {
  return fs.createReadStream(filePath);
}

/**
 * Deletes a single file inside scratch storage without exposing `node:fs`.
 *
 * @param {string} filePath
 */
export async function removeScratchFile(filePath) {
  await fs.promises.rm(filePath, { force: true });
}

/**
 * Checks whether the compiled worker engine bundle exists on disk.
 *
 * @param {string} bundlePath
 * @returns {boolean}
 */
export function checkEngineBundleExists(bundlePath) {
  return fs.existsSync(bundlePath);
}

/**
 * Verifies a unified diff against ephemeral sandbox files on disk using real `git apply --check`
 * (and optionally applies the diff so re-verification suites can execute against patched fixtures).
 *
 * @param {Record<string, string>} sourceFiles
 * @param {string} diffText
 * @param {{ apply?: boolean }} [options]
 * @returns {Promise<{ ok: boolean; reason?: string; appliedFiles?: Record<string, string> }>}
 */
export async function verifyUnifiedDiffInScratchSandbox(sourceFiles, diffText, options = {}) {
  const root = resolveScratchRoot();
  fs.mkdirSync(root, { recursive: true, mode: 0o700 });
  const tempRepoDir = fs.mkdtempSync(path.join(root, 'patch-check-'));
  try {
    await execFileAsync('git', ['init', '--quiet'], { cwd: tempRepoDir });
    const resolvedRoot = path.resolve(tempRepoDir);

    for (const [relPath, content] of Object.entries(sourceFiles || {})) {
      const cleanRel = String(relPath || '').replace(/^\.\//, '');
      const fullPath = path.resolve(resolvedRoot, cleanRel);
      if (!fullPath.startsWith(resolvedRoot + path.sep)) {
        return { ok: false, reason: `Sandbox path escape rejected: ${relPath}` };
      }
      fs.mkdirSync(path.dirname(fullPath), { recursive: true });
      fs.writeFileSync(fullPath, content, 'utf8');
    }

    const patchPath = path.join(tempRepoDir, '.qaforge-patch.diff');
    fs.writeFileSync(patchPath, diffText, 'utf8');

    try {
      await execFileAsync('git', ['apply', '--check', patchPath], { cwd: tempRepoDir });
    } catch (err) {
      const msg =
        err && typeof err === 'object' && 'stderr' in err && err.stderr
          ? String(err.stderr).trim()
          : err instanceof Error
            ? err.message
            : String(err);
      return { ok: false, reason: msg || 'git apply --check failed' };
    }

    if (options.apply) {
      await execFileAsync('git', ['apply', patchPath], { cwd: tempRepoDir });
      /** @type {Record<string, string>} */
      const appliedFiles = {};
      for (const relPath of Object.keys(sourceFiles || {})) {
        const cleanRel = String(relPath || '').replace(/^\.\//, '');
        const fullPath = path.resolve(resolvedRoot, cleanRel);
        if (fullPath.startsWith(resolvedRoot + path.sep) && fs.existsSync(fullPath)) {
          appliedFiles[cleanRel] = fs.readFileSync(fullPath, 'utf8');
        }
      }
      return { ok: true, appliedFiles };
    }

    return { ok: true };
  } finally {
    await fs.promises.rm(tempRepoDir, { recursive: true, force: true }).catch(() => {});
  }
}
