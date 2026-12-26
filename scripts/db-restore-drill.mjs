#!/usr/bin/env node
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import pg from 'pg';
import {
  resolvePgBin,
  startEphemeralPostgres,
  TEST_ORG_ID,
  TEST_PROJECT_ID,
} from './lib/testInfra.mjs';

const execFileAsync = promisify(execFile);
const { Pool } = pg;

/** @param {string} flag */
function parseArg(flag) {
  const idx = process.argv.indexOf(flag);
  if (idx >= 0 && process.argv[idx + 1]) {
    return process.argv[idx + 1].trim();
  }
  return undefined;
}

async function main() {
  const externalSourceUrl = parseArg('--source-url');
  const dumpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'shipgage-dr-drill-'));
  const dumpFile = path.join(dumpDir, 'shipgage-backup.dump');

  const pgDumpBin = resolvePgBin('pg_dump');
  const pgRestoreBin = resolvePgBin('pg_restore');

  let sourceCluster = null;
  let targetCluster = null;

  try {
    let sourceConnectionString = externalSourceUrl;
    if (!sourceConnectionString) {
      sourceCluster = await startEphemeralPostgres();
      sourceConnectionString = sourceCluster.connectionString;
    }

    // 1. Capture logical custom-format backup from source Postgres
    await execFileAsync(pgDumpBin, [
      '--format=custom',
      '--no-owner',
      '--no-acl',
      '--file',
      dumpFile,
      sourceConnectionString,
    ]);

    const stat = fs.statSync(dumpFile);
    if (stat.size < 1024) {
      throw new Error(`Backup dump looks suspiciously small (${stat.size} bytes)`);
    }

    // 2. Spin up clean isolated target Postgres and create empty target DB
    targetCluster = await startEphemeralPostgres();
    const targetAdminUrl = new URL(targetCluster.connectionString);
    targetAdminUrl.pathname = '/postgres';

    const adminPool = new Pool({ connectionString: targetAdminUrl.toString(), max: 2 });
    const restoreDbName = 'shipgage_restore_drill';
    try {
      await adminPool.query(`DROP DATABASE IF EXISTS ${restoreDbName}`);
      await adminPool.query(`CREATE DATABASE ${restoreDbName}`);
    } finally {
      await adminPool.end();
    }

    const restoreUrl = new URL(targetCluster.connectionString);
    restoreUrl.pathname = `/${restoreDbName}`;

    // 3. Restore backup dump into fresh database
    await execFileAsync(pgRestoreBin, [
      '--no-owner',
      '--no-acl',
      '--exit-on-error',
      '--dbname',
      restoreUrl.toString(),
      dumpFile,
    ]);

    // 4. Verify core tables, RLS functions, and seeded/backed-up data rows survived intact
    const verifyPool = new Pool({ connectionString: restoreUrl.toString(), max: 2 });
    try {
      const tableRes = await verifyPool.query(
        `SELECT COUNT(*)::int AS cnt FROM information_schema.tables WHERE table_schema = 'public'`
      );
      const tableCount = Number(tableRes.rows[0]?.cnt || 0);
      if (tableCount < 5) {
        throw new Error(`Expected >= 5 restored public tables, found ${tableCount}`);
      }

      let orgCount = 0;
      let projCount = 0;
      if (!externalSourceUrl) {
        const orgRes = await verifyPool.query(
          `SELECT COUNT(*)::int AS cnt FROM organizations WHERE id = $1::uuid`,
          [TEST_ORG_ID]
        );
        const projRes = await verifyPool.query(
          `SELECT COUNT(*)::int AS cnt FROM projects WHERE id = $1::uuid`,
          [TEST_PROJECT_ID]
        );
        orgCount = Number(orgRes.rows[0]?.cnt || 0);
        projCount = Number(projRes.rows[0]?.cnt || 0);
        if (orgCount !== 1 || projCount !== 1) {
          throw new Error(
            `Restored dataset mismatch: expected 1 org & 1 project, got org=${orgCount}, proj=${projCount}`
          );
        }
      }

      console.log(
        JSON.stringify({
          restoreDrill: 'PASSED',
          mode: externalSourceUrl ? 'external-source' : 'ephemeral-local',
          dumpBytes: stat.size,
          restoredPublicTables: tableCount,
          verifiedSeedRows: externalSourceUrl
            ? 'n/a'
            : { organizations: orgCount, projects: projCount },
        })
      );
    } finally {
      await verifyPool.end();
    }
  } finally {
    await sourceCluster?.stop?.();
    await targetCluster?.stop?.();
    fs.rmSync(dumpDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(`[db-restore-drill error] ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
