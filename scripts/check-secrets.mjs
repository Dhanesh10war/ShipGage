#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, '..');

const BINARY_EXT_RE = /\.(png|jpe?g|webp|gif|ico|pdf|zip|woff2?|ttf|eot)$/i;

const SECRET_PATTERNS = [
  { name: 'Stripe Live Secret Key', re: /\bsk_live_[0-9A-Za-z]{16,}\b/g },
  { name: 'Stripe Webhook Secret', re: /\bwhsec_[0-9A-Za-z]{20,}\b/g },
  { name: 'Google / Gemini API Key', re: /\bAIza[0-9A-Za-z_-]{35}\b/g },
  { name: 'GitHub PAT', re: /\b(?:ghp|gho|ghu|ghs|ghr)_[0-9A-Za-z]{30,}\b/g },
  { name: 'GitLab PAT', re: /\bglpat-[0-9A-Za-z_-]{20,}\b/g },
  { name: 'Slack Bot Token', re: /\bxox[baprs]-[0-9A-Za-z-]{16,}\b/g },
  { name: 'AWS Access Key ID', re: /\bAKIA[0-9A-Z]{16}\b/g },
  { name: 'Private Key Block', re: /-----BEGIN (?:RSA |EC |DSA |OPENSSH )?PRIVATE KEY-----/g },
  {
    name: 'Hardcoded Service Role JWT',
    re: /SUPABASE_SERVICE_ROLE_KEY\s*=\s*["']?eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g,
  },
];

const ALLOWLIST_SNIPPETS = [
  'AKIAIOSFODNN7EXAMPLE',
  'AIzaTest',
  'whsec_test_',
  'sk_test_',
  'secret-key',
  'replace-with-',
  'example-secret',
];

/** @param {string} line */
function isAllowlisted(line) {
  return ALLOWLIST_SNIPPETS.some((token) => line.includes(token));
}

function main() {
  const gitignorePath = path.join(projectRoot, '.gitignore');
  const gitignore = fs.readFileSync(gitignorePath, 'utf8');
  if (!gitignore.includes('.env')) {
    throw new Error('.gitignore must exclude .env files');
  }

  const tracked = execFileSync('git', ['ls-files', '-z'], { cwd: projectRoot })
    .toString('utf8')
    .split('\0')
    .filter(Boolean);

  /** @type {Array<{ file: string; line: number; rule: string }>} */
  const findings = [];

  for (const relPath of tracked) {
    if (BINARY_EXT_RE.test(relPath)) continue;
    if (relPath === 'scripts/check-secrets.mjs') continue;
    const fullPath = path.join(projectRoot, relPath);
    if (!fs.existsSync(fullPath)) continue;
    const raw = fs.readFileSync(fullPath, 'utf8');
    const lines = raw.split('\n');
    for (let idx = 0; idx < lines.length; idx += 1) {
      const line = lines[idx];
      if (isAllowlisted(line)) continue;
      for (const pattern of SECRET_PATTERNS) {
        pattern.re.lastIndex = 0;
        if (pattern.re.test(line)) {
          findings.push({ file: relPath, line: idx + 1, rule: pattern.name });
        }
      }
    }
  }

  if (findings.length > 0) {
    console.error('[check-secrets FAILED] Potential secrets detected in tracked files:');
    for (const f of findings) {
      console.error(`  - ${f.file}:${f.line} [${f.rule}]`);
    }
    process.exit(1);
  }

  console.log(
    JSON.stringify({
      secretsCheck: 'PASSED',
      trackedFilesScanned: tracked.length,
      findings: 0,
    })
  );
}

main();
