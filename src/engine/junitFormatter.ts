import type { DetectedDefect, TestRun } from '../types';

function escapeXml(str: string): string {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/**
 * Formats a QAForge TestRun into standard JUnit XML for CI/CD systems (GitHub, GitLab, Jenkins).
 */
export function formatRunAsJunitXml(
  run: Pick<TestRun, 'targetUrl' | 'pagesCrawledCount' | 'durationMs' | 'defects'>
): string {
  const verified = (run.defects || []).filter(
    (d: DetectedDefect) => d.verificationStatus === 'VERIFIED_DEFECT'
  );
  const totalCases = Math.max(1, verified.length + (run.pagesCrawledCount || 1));
  const durationSec = ((run.durationMs || 0) / 1000).toFixed(3);
  const cases: string[] = [];

  for (const def of verified) {
    cases.push(
      `  <testcase classname="QAForge.${escapeXml(def.type)}" name="${escapeXml(def.errorMessage)}" time="${durationSec}">\n` +
        `    <failure message="${escapeXml(def.errorMessage)}" type="${escapeXml(def.prdType)}">${escapeXml(
          `URL: ${def.pageUrl}\nLocator: ${def.failingLocator}\nReplays: ${def.reproductionCount}/2\n${def.stackTrace || ''}`
        )}</failure>\n` +
        `  </testcase>`
    );
  }
  if (verified.length === 0) {
    cases.push(
      `  <testcase classname="QAForge.Audit" name="${escapeXml(run.targetUrl)}" time="${durationSec}" />`
    );
  }

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<testsuite name="QAForge Verification Bench" tests="${totalCases}" failures="${verified.length}" time="${durationSec}">`,
    ...cases,
    '</testsuite>',
  ].join('\n');
}
