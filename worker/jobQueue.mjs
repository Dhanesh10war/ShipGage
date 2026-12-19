/**
 * Thin shim delegating async job queue operations to the configured durable `Broker`.
 * In-memory job state maps are removed for stateless multi-replica worker safety.
 *
 * @param {{ broker: import('./broker/index.mjs').Broker }} config
 */
export function createWorkerJobQueue(config) {
  if (!config?.broker) {
    throw new Error('createWorkerJobQueue requires a durable Broker instance.');
  }
  const broker = config.broker;

  return {
    /**
     * @param {{
     *   orgId: string;
     *   projectId?: string;
     *   project: any;
     *   options?: any;
     *   idempotencyKey?: string;
     * }} params
     */
    async enqueue(params) {
      const projectId = params.projectId || params.project?.id;
      const res = await broker.enqueue({
        orgId: params.orgId,
        projectId,
        project: params.project,
        options: params.options || {},
        triggerType: params.options?.triggerType || 'MANUAL',
        idempotencyKey: params.idempotencyKey,
      });
      return {
        accepted: true,
        jobId: res.jobId,
        deduped: res.deduped,
        status: 'queued',
      };
    },

    /** @param {string} jobId */
    getJob(jobId) {
      return broker.getJob(jobId);
    },

    /**
     * @param {string} jobId
     * @param {(evt: import('./broker/index.mjs').PersistedJobEvent) => void} listener
     * @param {number} [afterSeq]
     */
    subscribe(jobId, listener, afterSeq = 0) {
      return broker.subscribeEvents(jobId, listener, afterSeq);
    },

    async getStats() {
      const queuedCount = await broker.getQueueDepth();
      return { queuedCount };
    },
  };
}
