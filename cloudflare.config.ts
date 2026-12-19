import { defineConfig } from 'cf/config';

export default defineConfig({
  worker: {
    name: 'shipgage',
    compatibilityDate: '2026-12-19',
    observability: {
      enabled: true,
      traces: {
        enabled: true,
      },
    },
    assets: {
      notFoundHandling: 'single-page-application',
    },
  },
});
