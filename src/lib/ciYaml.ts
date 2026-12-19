export type CiTriggerType = 'pull_request' | 'deployment_status';
export type CiFailThreshold = 'any_verified' | 'critical_only';

export interface CiWorkflowOptions {
  trigger: CiTriggerType;
  baseUrl?: string;
  failThreshold: CiFailThreshold;
  apiKeySecretName?: string;
  workerUrlSecretName?: string;
  authCookieSecretName?: string;
}

function sanitizeIdentifier(value: string | undefined, fallback: string): string {
  const clean = String(value || '')
    .trim()
    .replace(/[^A-Za-z0-9_]/g, '_')
    .replace(/^_+|_+$/g, '');
  return clean || fallback;
}

function sanitizeSingleLineString(value: string | undefined, fallback: string): string {
  const cleaned = String(value || '')
    .replace(/[\r\n'"]/g, '')
    .trim();
  return cleaned || fallback;
}

/**
 * Pure generator for `.github/workflows/qaforge.yml` supporting both `pull_request`
 * and `deployment_status` triggers cleanly with parameterized thresholds & secret names.
 */
export function generateQaforgeWorkflowYaml(options: CiWorkflowOptions): string {
  const trigger: CiTriggerType =
    options.trigger === 'deployment_status' ? 'deployment_status' : 'pull_request';
  const failThreshold: CiFailThreshold =
    options.failThreshold === 'critical_only' ? 'critical_only' : 'any_verified';
  const apiKeySecret = sanitizeIdentifier(options.apiKeySecretName, 'QAFORGE_API_KEY');
  const workerUrlSecret = sanitizeIdentifier(options.workerUrlSecretName, 'QAFORGE_WORKER_URL');
  const authCookieSecret = sanitizeIdentifier(
    options.authCookieSecretName,
    'QAFORGE_STORAGE_STATE'
  );
  const baseUrl = sanitizeSingleLineString(options.baseUrl, 'https://staging.example.com');

  const lines: string[] = ['name: QAForge Verification', '', 'on:'];

  if (trigger === 'pull_request') {
    lines.push('  pull_request:', '    types: [opened, synchronize, reopened]');
  } else {
    lines.push('  deployment_status:');
  }

  lines.push(
    '',
    'permissions:',
    '  contents: read',
    '  checks: write',
    '  pull-requests: write',
    '',
    'jobs:',
    '  qaforge-audit:',
    '    runs-on: ubuntu-latest',
    '    timeout-minutes: 15'
  );

  if (trigger === 'deployment_status') {
    lines.push(
      "    if: github.event.deployment_status.state == 'success' && github.event.deployment_status.environment_url != ''"
    );
  }

  lines.push(
    '    steps:',
    '      - name: Checkout repository',
    '        uses: actions/checkout@v4',
    '',
    '      - name: Setup Node.js',
    '        uses: actions/setup-node@v4',
    '        with:',
    "          node-version: '20'",
    '',
    '      - name: Install Playwright Chromium',
    '        run: npx --yes playwright install chromium',
    '',
    '      - name: Run QAForge Autonomous Audit',
    '        env:',
    `          QAFORGE_API_KEY: \${{ secrets.${apiKeySecret} }}`,
    `          QAFORGE_WORKER_URL: \${{ secrets.${workerUrlSecret} }}`,
    `          QAFORGE_STORAGE_STATE: \${{ secrets.${authCookieSecret} }}`,
    `          QAFORGE_FAIL_THRESHOLD: ${failThreshold}`
  );

  if (trigger === 'deployment_status') {
    lines.push(
      '          QAFORGE_TARGET_URL: ${{ github.event.deployment_status.environment_url }}',
      '          QAFORGE_ENVIRONMENT: ${{ github.event.deployment.environment }}'
    );
  } else {
    lines.push(`          QAFORGE_TARGET_URL: '${baseUrl}'`);
  }

  const thresholdFlag =
    failThreshold === 'critical_only' ? '--fail-on critical' : '--fail-on verified';

  lines.push(
    `        run: npx --yes qaforge-agent --url "$QAFORGE_TARGET_URL" ${thresholdFlag} --junit qaforge-results.xml`,
    '',
    '      - name: Upload JUnit Results',
    '        if: always()',
    '        uses: actions/upload-artifact@v4',
    '        with:',
    '          name: qaforge-junit-report',
    '          path: qaforge-results.xml',
    ''
  );

  return lines.join('\n');
}
