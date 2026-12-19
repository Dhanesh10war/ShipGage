import { createPostgresBroker } from './postgresBroker.mjs';
import { createRedisStreamsBroker } from './redisStreamsBroker.mjs';

/**
 * @typedef {Object} NewJob
 * @property {string} [jobId]
 * @property {string} orgId
 * @property {string} projectId
 * @property {Record<string, any>} project
 * @property {Record<string, any>} [options]
 * @property {string} [triggerType]
 * @property {number} [priority]
 * @property {number} [maxAttempts]
 * @property {string} [idempotencyKey]
 * @property {string} [traceId]
 * @property {Record<string, any>} [environmentFingerprint]
 */

/**
 * @typedef {Object} EnqueueResult
 * @property {string} jobId
 * @property {boolean} deduped
 * @property {boolean} [backpressured]
 * @property {number} [queuedForOrg]
 * @property {number} [limit]
 * @property {number} [retryAfterSec]
 */

/**
 * @typedef {Object} ClaimedJob
 * @property {string} jobId
 * @property {string} orgId
 * @property {string} projectId
 * @property {number} attempt
 * @property {number} maxAttempts
 * @property {number} leaseVersion
 * @property {string} status
 * @property {string} triggerType
 * @property {string | null} [traceId]
 * @property {number | null} [queueWaitMs]
 * @property {Record<string, any>} project
 * @property {Record<string, any>} options
 */

/**
 * @typedef {Object} JobEvent
 * @property {'debug' | 'info' | 'warn' | 'error'} [level]
 * @property {string} type
 * @property {Record<string, any>} [data]
 */

/**
 * @typedef {Object} JobResult
 * @property {Record<string, any>} run
 * @property {Array<{ kind: string; r2Key: string; sha256: string; bytes: number; contentType: string }>} [artifacts]
 * @property {number} [coldStartMs]
 * @property {number} [executionMs]
 */

/**
 * @typedef {Object} JobError
 * @property {string} message
 * @property {string} [code]
 */

/**
 * @typedef {Object} JobRecord
 * @property {string} id
 * @property {string} orgId
 * @property {string} projectId
 * @property {string} status
 * @property {number} attempt
 * @property {number} maxAttempts
 * @property {string | null} leaseOwner
 * @property {number} leaseVersion
 * @property {string | null} leaseExpiresAt
 * @property {string | null} cancelRequestedAt
 * @property {Record<string, any> | null} run
 * @property {string | null} error
 * @property {string} createdAt
 * @property {string | null} startedAt
 * @property {string | null} completedAt
 */

/**
 * @typedef {Object} PersistedJobEvent
 * @property {string} jobId
 * @property {number} seq
 * @property {string} ts
 * @property {string} level
 * @property {string} type
 * @property {Record<string, any>} data
 */

/**
 * @typedef {Object} Broker
 * @property {(job: NewJob) => Promise<EnqueueResult>} enqueue
 * @property {(idempotencyKey: string) => Promise<string | null>} [getJobByIdempotencyKey]
 * @property {(workerId: string, leaseMs: number) => Promise<ClaimedJob | null>} claim
 * @property {(jobId: string, leaseVersion: number, leaseMs?: number) => Promise<{ ok: boolean; cancelRequested: boolean }>} heartbeat
 * @property {(jobId: string, leaseVersion: number, result: JobResult) => Promise<boolean>} complete
 * @property {(jobId: string, leaseVersion: number, err: JobError, retryable: boolean) => Promise<boolean>} fail
 * @property {(jobId: string, leaseVersion: number) => Promise<boolean>} markCancelled
 * @property {(jobId: string, leaseVersion: number) => Promise<boolean>} releaseLeaseOnShutdown
 * @property {(jobId: string, actorId?: string | null) => Promise<{ found: boolean; cancelRequested: boolean }>} requestCancel
 * @property {(jobId: string, evt: JobEvent, leaseVersion?: number) => Promise<number>} appendEvent
 * @property {(jobId: string) => Promise<JobRecord | null>} getJob
 * @property {(params: { orgId: string; limit?: number; cursor?: string | null; status?: string }) => Promise<{ items: JobRecord[]; nextCursor: string | null }>} [listJobsByOrg]
 * @property {(jobId: string, afterSeq?: number) => Promise<PersistedJobEvent[]>} listEventsAfter
 * @property {import('pg').Pool} [pool]
 * @property {(jobId: string, onEvent: (evt: PersistedJobEvent) => void, afterSeq?: number) => Promise<() => Promise<void>>} subscribeEvents
 * @property {(timeoutMs: number, signal?: AbortSignal) => Promise<void>} waitForWork
 * @property {(artifact: { jobId: string; projectId: string; kind: string; r2Key: string; sha256: string; bytes: number; contentType: string }) => Promise<void>} recordArtifact
 * @property {(artifacts: Array<{ jobId: string; projectId: string; kind: string; r2Key: string; sha256: string; bytes: number; contentType: string }>) => Promise<number>} [recordArtifactsBatch]
 * @property {(projectId: string, sha256: string) => Promise<{ r2Key: string; bytes: number; contentType: string } | null>} [findArtifactBySha256]
 * @property {() => Promise<number>} getQueueDepth
 * @property {() => Promise<{ reclaimed: number; deadLettered: number }>} reapExpiredLeases
 * @property {() => Promise<void>} close
 */

/**
 * Instantiates the durable Broker from environment configuration.
 * Uses Redis Streams (`REDIS_URL`) paired with Postgres as system of record when `REDIS_URL` is a
 * TCP `redis://` or `rediss://` URL, otherwise defaults to `PostgresBroker`.
 *
 * @param {Record<string, string | undefined>} [env]
 * @param {{ scrubFn?: (v: any) => any; maxPoolConnections?: number; maxOrgConcurrency?: number; maxQueuedPerOrg?: number; telemetry?: any }} [options]
 * @returns {Promise<Broker | null>}
 */
export async function createBrokerFromEnv(env = process.env, options = {}) {
  const databaseUrl = env.DATABASE_URL?.trim() || env.SUPABASE_DB_URL?.trim();
  if (!databaseUrl) {
    return null;
  }

  const pgBroker = createPostgresBroker({
    connectionString: databaseUrl,
    max: options.maxPoolConnections ?? Number(env.QAFORGE_PG_POOL_MAX || 10),
    maxOrgConcurrency: options.maxOrgConcurrency ?? Number(env.QAFORGE_MAX_ORG_CONCURRENCY || 64),
    maxQueuedPerOrg: options.maxQueuedPerOrg ?? Number(env.QAFORGE_MAX_QUEUED_PER_ORG || 200),
    telemetry: options.telemetry,
    scrubFn: options.scrubFn,
  });

  const redisUrl = env.REDIS_URL?.trim();
  if (redisUrl && /^rediss?:\/\//i.test(redisUrl)) {
    return createRedisStreamsBroker({
      redisUrl,
      postgresBroker: pgBroker,
      consumerGroup: env.QAFORGE_REDIS_GROUP?.trim() || 'qaforge-executors',
    });
  }

  return pgBroker;
}
