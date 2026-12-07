import type { DetectedDefect, PlaywrightScript, Project } from '../types';

export function buildGitHubIssueMarkdown(
  defect: DetectedDefect,
  project?: Project,
  script?: PlaywrightScript
): string {
  const stepsList =
    defect.reproductionSteps.length > 0
      ? defect.reproductionSteps
          .map(
            (s) =>
              `${s.stepIndex}. **${s.actionType.toUpperCase()}** \`${s.targetLocator}\`${
                s.inputValue ? ` with \`"${s.inputValue}"\`` : ''
              } (${s.urlAfter})`
          )
          .join('\n')
      : `1. Navigate to \`${defect.pageUrl}\`\n2. Trigger \`${defect.failingLocator}\``;

  return [
    `## [QAForge] ${defect.type} Regression (${defect.severity})`,
    ``,
    `- **Project:** ${project?.name ?? 'Target App'}`,
    `- **Target URL:** ${defect.pageUrl}`,
    `- **Verification Gate:** \`${defect.verificationStatus}\` (${defect.reproductionCount}x reproduced in isolated contexts)`,
    `- **Failing Semantic Locator:** \`${defect.failingLocator}\``,
    defect.httpStatus
      ? `- **HTTP Status:** \`${defect.httpStatus}\` (${defect.endpointUrl ?? ''})`
      : null,
    defect.rootCause
      ? `- **Root Cause (${defect.rootCause.confidenceScore}% Confidence):** **${defect.rootCause.category}** — ${defect.rootCause.suspectedCause}\n- **Suggested Fix:** ${defect.rootCause.suggestedFix}`
      : null,
    ``,
    `### Error Summary`,
    `\`\`\``,
    defect.errorMessage,
    defect.stackTrace ? `\n${defect.stackTrace}` : '',
    `\`\`\``,
    ``,
    `### Reproduction Steps`,
    stepsList,
    ``,
    script
      ? `### Auto-Generated Playwright Regression Test (\`${script.fileName}\`)\n\`\`\`typescript\n${script.codeContent.trim()}\n\`\`\``
      : '',
  ]
    .filter((line) => line !== null)
    .join('\n');
}
