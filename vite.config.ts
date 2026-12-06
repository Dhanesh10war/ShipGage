import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

function qaforgeLocalBridgePlugin(): Plugin {
  return {
    name: 'qaforge-playwright-bridge',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/api/health', (_req, res) => {
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ ok: true, playwright: true }));
      });

      server.middlewares.use('/api/audit', async (req, res, next) => {
        if (req.method !== 'POST') return next();
        let body = '';
        req.on('data', (chunk) => {
          body += String(chunk);
        });
        req.on('end', async () => {
          try {
            const payload = JSON.parse(body || '{}');
            const mod = await server.ssrLoadModule('/src/engine/playwrightRunner.ts');
            const run = await mod.runPlaywrightAudit(payload.project);
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify(run));
          } catch (err) {
            res.statusCode = 500;
            res.setHeader('Content-Type', 'text/plain');
            res.end(err instanceof Error ? err.message : String(err));
          }
        });
      });

      server.middlewares.use('/api/slack-notify', async (req, res, next) => {
        if (req.method !== 'POST') return next();
        let body = '';
        req.on('data', (chunk) => {
          body += String(chunk);
        });
        req.on('end', async () => {
          try {
            const { webhookUrl, payload } = JSON.parse(body || '{}') as {
              webhookUrl?: string;
              payload?: unknown;
            };
            if (!webhookUrl) {
              res.statusCode = 400;
              res.end('Missing webhookUrl');
              return;
            }
            const parsed = new URL(webhookUrl);
            if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
              res.statusCode = 400;
              res.end('Webhook URL must be http(s)');
              return;
            }
            const upstream = await fetch(parsed.toString(), {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(payload ?? {}),
            });
            res.statusCode = upstream.ok ? 200 : upstream.status;
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify({ ok: upstream.ok, status: upstream.status }));
          } catch (err) {
            res.statusCode = 500;
            res.setHeader('Content-Type', 'text/plain');
            res.end(err instanceof Error ? err.message : String(err));
          }
        });
      });

      server.middlewares.use('/api/github-issue', async (req, res, next) => {
        if (req.method !== 'POST') return next();
        let body = '';
        req.on('data', (chunk) => {
          body += String(chunk);
        });
        req.on('end', async () => {
          try {
            const payload = JSON.parse(body || '{}') as {
              repo?: string;
              title?: string;
              body?: string;
              labels?: string[];
              token?: string;
            };
            const repo = payload.repo?.trim();
            const token = (payload.token || process.env.GITHUB_TOKEN || '').trim();
            if (!repo || !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo)) {
              res.statusCode = 400;
              res.end('Invalid GitHub repo slug (expected owner/repo)');
              return;
            }
            if (!token) {
              res.statusCode = 400;
              res.end('Missing GitHub token (enter PAT in modal or set GITHUB_TOKEN env)');
              return;
            }
            const ghRes = await fetch(`https://api.github.com/repos/${repo}/issues`, {
              method: 'POST',
              headers: {
                Authorization: `Bearer ${token}`,
                Accept: 'application/vnd.github+json',
                'X-GitHub-Api-Version': '2022-11-28',
                'Content-Type': 'application/json',
              },
              body: JSON.stringify({
                title: payload.title,
                body: payload.body,
                labels: payload.labels ?? ['qaforge', 'bug'],
              }),
            });
            const ghText = await ghRes.text();
            res.statusCode = ghRes.status;
            res.setHeader('Content-Type', 'application/json');
            res.end(ghText);
          } catch (err) {
            res.statusCode = 500;
            res.setHeader('Content-Type', 'text/plain');
            res.end(err instanceof Error ? err.message : String(err));
          }
        });
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), qaforgeLocalBridgePlugin()],
  server: {
    host: '127.0.0.1',
    port: 5175,
  },
  build: {
    outDir: 'dist',
    sourcemap: false,
    rollupOptions: {
      output: {
        manualChunks: {
          react: ['react', 'react-dom'],
          icons: ['lucide-react'],
        },
      },
    },
  },
});
