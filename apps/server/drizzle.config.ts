import { defineConfig } from 'drizzle-kit';

// `pnpm db:generate` needs no database; `pnpm db:migrate` uses DATABASE_URL (the server also
// applies migrations itself at startup).
export default defineConfig({
  dialect: 'postgresql',
  schema: './src/persistence/schema.ts',
  out: './drizzle',
  dbCredentials: {
    url: process.env.DATABASE_URL ?? 'postgres://ronnage:ronnage@localhost:5432/ronnage',
  },
  strict: true,
  verbose: true,
});
