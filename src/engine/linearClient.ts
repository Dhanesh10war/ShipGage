import type { DetectedDefect, PlaywrightScript } from '../types';

export interface LinearIssueCreateParams {
  apiKey: string;
  teamId: string;
  defect: DetectedDefect;
  projectName: string;
  script?: PlaywrightScript;
  fetchFn?: typeof fetch;
}

/**
 * Formats a concise engineering ticket description for Linear / Jira trackers.
 */
export function formatDefectDescriptionForTracker(
  defect: DetectedDefect,
  projectName: string,
  script?: PlaywrightScript
): string {
  const steps = defect.reproductionSteps
    .map((s) => `${s.stepIndex}. \`${s.actionType}\` ${s.targetLocator}`)
    .join('\n');
  return [
    `**Project:** ${projectName}`,
    `**Severity:** ${defect.severity} | **Vector:** ${defect.type} (${defect.reproductionCount}/2 Replays)`,
    `**URL:** ${defect.pageUrl}`,
    `**Failing Locator:** \`${defect.failingLocator}\``,
    defect.healedToLocator ? `**Self-Healed Selector:** \`${defect.healedToLocator}\`` : '',
    defect.rootCause
      ? `**Root Cause (${defect.rootCause.confidenceScore}%):** ${defect.rootCause.category} — ${defect.rootCause.suspectedCause}\n**Suggested Fix:** ${defect.rootCause.suggestedFix}`
      : '',
    '',
    `### Error`,
    `\`\`\``,
    defect.errorMessage,
    `\`\`\``,
    steps ? `\n### Reproduction Steps\n${steps}` : '',
    script ? `\n### Synthesized Test\n\`${script.fileName}\`` : '',
  ]
    .filter(Boolean)
    .join('\n');
}

/**
 * Creates an engineering bug issue in Linear via GraphQL (`issueCreate` mutation).
 */
export async function createLinearIssue(
  params: LinearIssueCreateParams
): Promise<{ id: string; identifier: string; url: string }> {
  const fetchImpl = params.fetchFn ?? globalThis.fetch;
  if (!params.apiKey.trim() || !params.teamId.trim()) {
    throw new Error('Linear API key and Team ID are required.');
  }

  const title = `[QAForge] ${params.defect.type}: ${params.defect.errorMessage.slice(0, 100)}`;
  const description = formatDefectDescriptionForTracker(
    params.defect,
    params.projectName,
    params.script
  );
  const priority =
    params.defect.severity === 'CRITICAL' ? 1 : params.defect.severity === 'HIGH' ? 2 : 3;

  const query = `
    mutation IssueCreate($input: IssueCreateInput!) {
      issueCreate(input: $input) {
        success
        issue {
          id
          identifier
          url
        }
      }
    }
  `;

  const res = await fetchImpl('https://api.linear.app/graphql', {
    method: 'POST',
    headers: {
      Authorization: params.apiKey.trim(),
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      query,
      variables: {
        input: {
          teamId: params.teamId.trim(),
          title,
          description,
          priority,
        },
      },
    }),
  });

  if (!res.ok) {
    const err = await res.text().catch(() => '');
    throw new Error(err || `Linear GraphQL API returned HTTP ${res.status}`);
  }
  const payload = (await res.json()) as {
    data?: {
      issueCreate?: { success?: boolean; issue?: { id: string; identifier: string; url: string } };
    };
    errors?: Array<{ message: string }>;
  };
  if (payload.errors?.length) {
    throw new Error(payload.errors.map((e) => e.message).join('; '));
  }
  const issue = payload.data?.issueCreate?.issue;
  if (!issue?.url) {
    throw new Error('Linear issueCreate did not return created issue details.');
  }
  return issue;
}
