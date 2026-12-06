/**
 * Executes scheduled/nightly audits sequentially over a batch of projects,
 * persists artifacts, and sends Slack notifications when verified defects are caught.
 * @param {{
 *   projects: Array<Record<string, any>>;
 *   runAuditFn: (project: any, opts: { triggerType: string }) => Promise<any>;
 *   persistArtifactsFn?: (run: any) => Promise<any>;
 *   notifySlackFn?: (args: { webhookUrl: string; defect: any; project: any }) => Promise<any>;
 *   triggerType?: string;
 * }} params
 */
export async function runScheduledAudits({
  projects,
  runAuditFn,
  persistArtifactsFn,
  notifySlackFn,
  triggerType = 'SCHEDULED',
}) {
  const results = [];

  for (const project of projects) {
    if (!project || !project.baseUrl) continue;
    let run = await runAuditFn(project, { triggerType });
    if (persistArtifactsFn) {
      run = await persistArtifactsFn(run);
    }

    if (project.slackWebhookUrl && run.defects?.length > 0 && notifySlackFn) {
      for (const defect of run.defects) {
        if (defect.verificationStatus === 'VERIFIED_DEFECT') {
          await notifySlackFn({ webhookUrl: project.slackWebhookUrl, defect, project }).catch(
            () => {}
          );
        }
      }
    }

    results.push({
      projectId: project.id,
      projectName: project.name,
      runId: run.id,
      status: run.status,
      defectsCount: run.defectsCount,
      replayVideoUrl: run.replayVideoUrl,
    });
  }

  return {
    executedAt: new Date().toISOString(),
    totalProjects: results.length,
    failedRuns: results.filter((r) => r.status === 'FAILED').length,
    results,
  };
}
