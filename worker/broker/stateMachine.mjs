/**
 * Explicit Finite State Machine for durable audit jobs (`audit_jobs.status`).
 * Prevents silent corruption, illegal backward transitions, or duplicate terminal commits.
 */

export const JOB_STATES = /** @type {const} */ ({
  QUEUED: 'queued',
  CLAIMED: 'claimed',
  RUNNING: 'running',
  CANCEL_REQUESTED: 'cancel_requested',
  CANCELLED: 'cancelled',
  SUCCEEDED: 'succeeded',
  FAILED: 'failed',
  DEAD: 'dead',
});

/** @type {ReadonlySet<string>} */
export const TERMINAL_STATES = new Set([
  JOB_STATES.CANCELLED,
  JOB_STATES.SUCCEEDED,
  JOB_STATES.FAILED,
  JOB_STATES.DEAD,
]);

/** @type {Readonly<Record<string, ReadonlySet<string>>>} */
export const VALID_JOB_TRANSITIONS = {
  queued: new Set(['claimed', 'cancelled']),
  claimed: new Set([
    'running',
    'queued', // shutdown release or lease expiry retry
    'cancel_requested',
    'cancelled',
    'succeeded',
    'failed',
    'dead',
  ]),
  running: new Set([
    'running', // periodic heartbeat extension
    'queued', // shutdown release or lease expiry retry
    'cancel_requested',
    'cancelled',
    'succeeded',
    'failed',
    'dead',
  ]),
  cancel_requested: new Set([
    'cancel_requested', // idempotent cancel ping / heartbeat
    'queued', // lease expired before worker acknowledged cancel
    'cancelled',
    'succeeded', // completed just before abort propagated
    'failed',
    'dead',
  ]),
  cancelled: new Set([]),
  succeeded: new Set([]),
  failed: new Set([]),
  dead: new Set([]),
};

/**
 * Normalizes legacy v1 uppercase job statuses into canonical v2 lowercase states.
 *
 * @param {string} status
 * @returns {string}
 */
export function normalizeJobStatus(status) {
  const s = String(status || '')
    .trim()
    .toLowerCase();
  if (s === 'completed') return JOB_STATES.SUCCEEDED;
  if (s === 'timed_out') return JOB_STATES.DEAD;
  return s;
}

/**
 * Checks whether transitioning `fromStatus -> toStatus` is legal under the state machine.
 *
 * @param {string} fromStatus
 * @param {string} toStatus
 * @returns {boolean}
 */
export function canTransitionJobStatus(fromStatus, toStatus) {
  const from = normalizeJobStatus(fromStatus);
  const to = normalizeJobStatus(toStatus);
  const allowed = VALID_JOB_TRANSITIONS[from];
  if (!allowed) return false;
  return allowed.has(to);
}

/**
 * Asserts a job transition, throwing an explicit invariant error on illegal moves.
 *
 * @param {string} jobId
 * @param {string} fromStatus
 * @param {string} toStatus
 */
export function assertJobTransition(jobId, fromStatus, toStatus) {
  if (!canTransitionJobStatus(fromStatus, toStatus)) {
    throw new Error(`Illegal job state transition for ${jobId}: "${fromStatus}" -> "${toStatus}".`);
  }
}

/**
 * @param {string} status
 * @returns {boolean}
 */
export function isTerminalJobState(status) {
  return TERMINAL_STATES.has(normalizeJobStatus(status));
}
