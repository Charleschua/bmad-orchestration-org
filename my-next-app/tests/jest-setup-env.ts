/**
 * Integration tests talk to Postgres via Prisma — DATABASE_URL_TEST must be set
 * and must point to a dedicated test database (not the dev database).
 * See .env.local.example for the correct DATABASE_URL_TEST value.
 */
const url = process.env.DATABASE_URL_TEST ?? process.env.DATABASE_URL;
if (!url) {
  throw new Error(
    'Integration tests require DATABASE_URL_TEST or DATABASE_URL (see .env.local.example).',
  );
}
process.env.DATABASE_URL = url;
