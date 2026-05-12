/**
 * Unit tests mock the repository layer entirely and never open a real DB connection.
 * Prisma's client module checks DATABASE_URL at load time, so we supply a dummy value
 * to satisfy the guard without connecting to any database.
 */
if (!process.env.DATABASE_URL) {
  process.env.DATABASE_URL = 'postgresql://unit-test-dummy:dummy@localhost:5432/dummy';
}
