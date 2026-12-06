/**
 * Bounded async audit job queue with per-tenant/global quota accounting
 * and live log subscription (survives proxy/CDN request idle timeouts cleanly).
 *
 * @param {{
 *   maxConcurrent?: number;
 *   maxRetainedJobs?: number;
 *   monthlyRunLimit?: number;
 *   executeJobFn: (payload: { project: any; options: any; onLog: (line: string) => void }) => Promise<any>;
 * }} config
 */
export function createWorkerJobQueue(config) {
  const maxConcurrent = Math.max(1, config.maxConcurrent ?? 2);
  const maxRetainedJobs = Math.max(10, config.maxRetainedJobs ?? 100);
  const monthlyRunLimit = config.monthlyRunLimit ?? 0;

  /** @type {Map<string, {
   *   id: string;
   *   status: 'QUEUED' | 'RUNNING' | 'COMPLETED' | 'FAILED';
   *   project: any;
   *   options: any;
   *   logs: string[];
   *   run: any | null;
   *   error: string | null;
   *   createdAt: string;
   *   startedAt: string | null;
   *   completedAt: string | null;
   *   listeners: Set<(evt: { type: string; line?: string; run?: any; error?: string }) => void>;
   * }>} */
  const jobs = new Map();
  /** @type {string[]} */
  const pendingIds = [];
  let activeCount = 0;
  let totalRunsMetered = 0;

  function pruneOldJobs() {
    if (jobs.size <= maxRetainedJobs) return;
    for (const [id, job] of jobs) {
      if (job.status === 'COMPLETED' || job.status === 'FAILED') {
        jobs.delete(id);
        if (jobs.size <= maxRetainedJobs) break;
      }
    }
  }

  function pump() {
    while (activeCount < maxConcurrent && pendingIds.length > 0) {
      const nextId = pendingIds.shift();
      if (!nextId) break;
      const job = jobs.get(nextId);
      if (!job || job.status !== 'QUEUED') continue;

      activeCount += 1;
      job.status = 'RUNNING';
      job.startedAt = new Date().toISOString();

      const emit = (
        /** @type {{ type: string; line?: string; run?: any; error?: string }} */ evt
      ) => {
        for (const cb of job.listeners) {
          try {
            cb(evt);
          } catch {
            // Ignore disconnected stream subscriber
          }
        }
      };

      const onLog = (/** @type {string} */ line) => {
        job.logs.push(line);
        emit({ type: 'log', line });
      };

      Promise.resolve()
        .then(() =>
          config.executeJobFn({
            project: job.project,
            options: job.options,
            onLog,
          })
        )
        .then((run) => {
          job.status = 'COMPLETED';
          job.run = run;
          job.completedAt = new Date().toISOString();
          emit({ type: 'result', run });
        })
        .catch((err) => {
          const msg = err instanceof Error ? err.message : String(err);
          job.status = 'FAILED';
          job.error = msg;
          job.completedAt = new Date().toISOString();
          emit({ type: 'error', error: msg });
        })
        .finally(() => {
          activeCount = Math.max(0, activeCount - 1);
          job.listeners.clear();
          pruneOldJobs();
          pump();
        });
    }
  }

  return {
    /**
     * @param {{ project: any; options?: any }} params
     */
    enqueue({ project, options = {} }) {
      if (monthlyRunLimit > 0 && totalRunsMetered >= monthlyRunLimit) {
        return {
          accepted: /** @type {const} */ (false),
          reason: `Monthly worker audit quota reached (${totalRunsMetered}/${monthlyRunLimit}).`,
        };
      }
      totalRunsMetered += 1;
      const id = `job-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      jobs.set(id, {
        id,
        status: 'QUEUED',
        project,
        options,
        logs: [],
        run: null,
        error: null,
        createdAt: new Date().toISOString(),
        startedAt: null,
        completedAt: null,
        listeners: new Set(),
      });
      pendingIds.push(id);
      pump();
      return {
        accepted: /** @type {const} */ (true),
        jobId: id,
        status: jobs.get(id)?.status ?? 'QUEUED',
      };
    },

    /** @param {string} jobId */
    getJob(jobId) {
      const job = jobs.get(jobId);
      if (!job) return null;
      return {
        id: job.id,
        status: job.status,
        logs: [...job.logs],
        run: job.run,
        error: job.error,
        createdAt: job.createdAt,
        startedAt: job.startedAt,
        completedAt: job.completedAt,
      };
    },

    /**
     * @param {string} jobId
     * @param {(evt: { type: string; line?: string; run?: any; error?: string }) => void} listener
     */
    subscribe(jobId, listener) {
      const job = jobs.get(jobId);
      if (!job) return null;
      for (const existingLine of job.logs) {
        listener({ type: 'log', line: existingLine });
      }
      if (job.status === 'COMPLETED' && job.run) {
        listener({ type: 'result', run: job.run });
        return () => {};
      }
      if (job.status === 'FAILED') {
        listener({ type: 'error', error: job.error || 'Audit job failed.' });
        return () => {};
      }
      job.listeners.add(listener);
      return () => {
        job.listeners.delete(listener);
      };
    },

    getStats() {
      return {
        activeCount,
        queuedCount: pendingIds.length,
        retainedJobs: jobs.size,
        totalRunsMetered,
        monthlyRunLimit,
      };
    },
  };
}
