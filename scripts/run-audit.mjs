import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, '..');

/** @param {string[]} argv */
function parseArgs(argv) {
  const args = { url: '', name: 'CLI Target', maxPages: 10, maxDepth: 3, storageStatePath: '' };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--url' && argv[i + 1]) {
      args.url = argv[++i];
    } else if (argv[i] === '--name' && argv[i + 1]) {
      args.name = argv[++i];
    } else if (argv[i] === '--max-pages' && argv[i + 1]) {
      args.maxPages = Number(argv[++i]) || 10;
    } else if (argv[i] === '--max-depth' && argv[i + 1]) {
      args.maxDepth = Number(argv[++i]) || 3;
    } else if (argv[i] === '--storage-state' && argv[i + 1]) {
      args.storageStatePath = argv[++i];
    }
  }
  return args;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (!opts.url) {
    console.error(
      'Usage: npm run audit -- --url http://localhost:5173 [--name "ChunkLens"] [--max-pages 10] [--max-depth 3] [--storage-state state.json]'
    );
    process.exit(1);
  }

  let storageStateJson;
  let encryptedStorageState;
  if (opts.storageStatePath) {
    const raw = fs.readFileSync(path.resolve(opts.storageStatePath), 'utf8');
    const parsedFile = JSON.parse(raw);
    if (parsedFile && parsedFile.algorithm === 'AES-GCM' && parsedFile.ciphertext) {
      encryptedStorageState = parsedFile;
    } else {
      storageStateJson = raw;
    }
  }

  const parsed = new URL(opts.url);
  const project = {
    id: `cli-${Date.now()}`,
    name: opts.name,
    baseUrl: opts.url,
    allowedDomains: [parsed.hostname],
    destructiveActionsBlocked: true,
    storageStateJson,
    encryptedStorageState,
    createdAt: new Date().toISOString(),
  };

  const server = await createServer({
    root: projectRoot,
    server: { middlewareMode: true },
    appType: 'custom',
    optimizeDeps: { noDiscovery: true },
  });

  try {
    const mod = /** @type {typeof import('../src/engine/playwrightRunner')} */ (
      await server.ssrLoadModule('/src/engine/playwrightRunner.ts')
    );
    const run = await mod.runPlaywrightAudit(project, {
      maxPages: opts.maxPages,
      maxDepth: opts.maxDepth,
      workerSecret: process.env.QAFORGE_VAULT_SECRET,
      onLog: (/** @type {string} */ line) => console.log(line),
    });

    console.log('\n=== QAForge CLI Audit Summary ===');
    console.log(`Project:  ${run.projectName} (${run.targetUrl})`);
    console.log(`Status:   ${run.status}`);
    console.log(`Pages:    ${run.pagesCrawledCount}`);
    console.log(`Actions:  ${run.actionsExecutedCount}`);
    console.log(
      `Defects:  ${run.defectsCount} verified, ${run.intermittentWarningsCount} flaky blocked`
    );
    console.log(`Duration: ${(run.durationMs / 1000).toFixed(2)}s`);
    for (const def of run.defects) {
      console.log(` - [${def.verificationStatus}] ${def.type}: ${def.errorMessage}`);
    }
    if (run.status === 'FAILED') {
      process.exitCode = 2;
    }
  } finally {
    await server.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
