import { defineConfig } from "nitro";

export default defineConfig({
  preset: "cloudflare_module",
  compatibilityDate: "2026-12-31",
  cloudflare: {
    wrangler: {
      name: "xmrtdao-smart-scanner",
      workers_dev: true,
      observability: {
        enabled: true,
      },
      d1_databases: [
        {
          binding: "PPI_DB",
          database_name: "smart-scanner-ppi",
          database_id: "2cb8de3e-2ef1-40ce-a105-d2f40db278e5",
          migrations_dir: "migrations",
        },
      ],
    },
  },
});
