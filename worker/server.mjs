import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createBrokerFromEnv } from './broker/index.mjs';
import { startLeaseReaper } from './control/reaper.mjs';
import { createControlServer } from './control/server.mjs';
import { startExecutor } from './executor/main.mjs';
import { checkEngineBundleExists } from './executor/scratch.mjs';
import { createBackendTelemetry } from './telemetry/observability.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, '..');

async function loadWorkerEngine() {
  const bundlePath = path.join(projectRoot, 'dist-worker', 'engine.mjs');
  if (!checkEngineBundleExists(bundlePath)) {
    throw new Error(
      `Compiled worker engine not found at ${bundlePath}. Run "npm run build:worker" first.`
    );
  }
  return import(bundlePath);
}

/**
 * Thin entrypoint shim that boots `control`, `executor`, or `all` based on `QAFORGE_ROLE`.
 * Returns an HTTP server instance when running in `control` or `all` role (or a readiness HTTP
 * server in `executor` role so Kubernetes `/readyz` probes can reflect drain state).
 *
 * @param {{
 *   engine?: any;
 *   broker?: import('./broker/index.mjs').Broker | null;
 *   env?: Record<string, string | undefined>;
 *   role?: 'control' | 'executor' | 'all';
 *   reaperIntervalMs?: number;
 *   leaseMs?: number;
 *   heartbeatIntervalMs?: number;
 * }} [options]
 */
export async function createWorkerServer(options = {}) {
  const env = options.env || process.env;
  const role = /** @type {'control' | 'executor' | 'all'} */ (
    options.role || env.QAFORGE_ROLE || 'all'
  );
  const engine = options.engine || (await loadWorkerEngine());
  const telemetry = createBackendTelemetry();
  const ownsBroker = options.broker === undefined;
  const broker =
    options.broker !== undefined
      ? options.broker
      : await createBrokerFromEnv(env, { scrubFn: engine.scrubSecrets, telemetry });

  if (env.QAFORGE_FF_DISTRIBUTED === 'true' && !broker) {
    throw new Error('DATABASE_URL is required when QAFORGE_FF_DISTRIBUTED=true.');
  }

  /** @type {ReturnType<typeof startLeaseReaper> | null} */
  let reaper = null;
  /** @type {ReturnType<typeof startExecutor> | null} */
  let executor = null;

  if (role === 'executor') {
    if (!broker) {
      throw new Error('QAFORGE_ROLE=executor requires a durable Broker (set DATABASE_URL).');
    }
    executor = startExecutor({
      broker,
      engine,
      env,
      telemetry,
      leaseMs: options.leaseMs,
      heartbeatIntervalMs: options.heartbeatIntervalMs,
    });

    const probeServer = http.createServer(async (req, res) => {
      const pathName = (req.url || '/').split('?')[0];
      if (req.method === 'GET' && (pathName === '/health' || pathName === '/readyz')) {
        const ready = executor ? !executor.isDraining() : false;
        res.statusCode = pathName === '/readyz' && !ready ? 503 : 200;
        res.setHeader('Content-Type', 'application/json');
        res.end(
          JSON.stringify({
            ok: ready,
            ready,
            role: 'executor',
            workerId: executor?.workerId,
            busy: executor?.isBusy() ?? false,
          })
        );
        return;
      }
      if (req.method === 'GET' && pathName === '/metrics') {
        const queued = await broker.getQueueDepth().catch(() => 0);
        const slo = telemetry.snapshot();
        res.statusCode = 200;
        res.setHeader('Content-Type', 'text/plain; version=0.0.4; charset=utf-8');
        res.end(
          [
            `# TYPE qaforge_jobs_queued gauge`,
            `qaforge_jobs_queued ${queued}`,
            `# TYPE qaforge_warm_pool_hit_ratio gauge`,
            `qaforge_warm_pool_hit_ratio ${slo.warmPoolHitRatio}`,
            `# TYPE qaforge_artifact_dedup_hits_total counter`,
            `qaforge_artifact_dedup_hits_total ${slo.counters.artifactDedupHitsTotal}`,
            '',
          ].join('\n')
        );
        return;
      }
      res.statusCode = 404;
      res.end('Not Found');
    });

    probeServer.keepAliveTimeout = 65_000;
    probeServer.headersTimeout = 66_000;

    if (env.QAFORGE_BROWSER_POOL !== 'false' && env.QAFORGE_WARMUP_BROWSER !== 'false') {
      void engine.sharedBrowserPool?.warmup?.().catch(() => {});
    }

    probeServer.on('close', () => {
      void executor?.stop().finally(() => {
        void engine.sharedBrowserPool?.closeAll?.().catch(() => {});
        if (ownsBroker) return broker.close();
      });
    });

    return probeServer;
  }

  const control = createControlServer({ engine, broker, env, telemetry });

  if (
    role === 'all' &&
    env.QAFORGE_BROWSER_POOL !== 'false' &&
    env.QAFORGE_WARMUP_BROWSER !== 'false'
  ) {
    void engine.sharedBrowserPool?.warmup?.().catch(() => {});
  }

  if (broker && (role === 'control' || role === 'all')) {
    reaper = startLeaseReaper({
      broker,
      intervalMs: options.reaperIntervalMs ?? Number(env.QAFORGE_REAPER_INTERVAL_MS || 5_000),
    });
  }

  if (broker && role === 'all') {
    executor = startExecutor({
      broker,
      engine,
      env,
      telemetry,
      leaseMs: options.leaseMs,
      heartbeatIntervalMs: options.heartbeatIntervalMs,
    });
  }

  control.server.on('close', () => {
    control.setDraining(true);
    reaper?.stop();
    void executor?.stop().finally(() => {
      if (ownsBroker && broker) return broker.close();
    });
  });

  return control.server;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT || 8787);
  const host = process.env.HOST || '0.0.0.0';
  createWorkerServer()
    .then((server) => {
      server.listen(port, host, () => {
        const role = process.env.QAFORGE_ROLE || 'all';
        console.log(`QAForge Worker (${role}) listening on http://${host}:${port}`);
      });

      const handleShutdown = () => {
        server.close(() => {
          process.exit(0);
        });
      };
      process.on('SIGTERM', handleShutdown);
      process.on('SIGINT', handleShutdown);
    })
    .catch((err) => {
      console.error('Failed to start QAForge Worker:', err);
      process.exit(1);
    });
}
