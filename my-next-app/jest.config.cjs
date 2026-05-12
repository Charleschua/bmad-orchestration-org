/** @type {import('jest').Config} */
module.exports = {
  // Integration test suites share a Postgres test DB with TRUNCATE/RESTART IDENTITY in
  // beforeEach — running them in parallel causes cross-suite row interference.
  // maxWorkers: 1 serializes all suites (unit tests are fast enough not to matter).
  maxWorkers: 1,
  // Prisma's connection pool takes longer than Jest's 1s grace period to fully drain
  // after $disconnect(). forceExit avoids the spurious "open handle" warning.
  forceExit: true,
  projects: [
    {
      displayName: 'unit',
      preset: 'ts-jest',
      testEnvironment: 'node',
      roots: ['<rootDir>/tests'],
      testMatch: ['**/*.unit.test.ts'],
      setupFiles: ['<rootDir>/tests/jest-setup-unit-env.ts'],
      moduleNameMapper: {
        '^@/(.*)$': '<rootDir>/$1',
      },
      transform: {
        '^.+\\.tsx?$': [
          'ts-jest',
          { tsconfig: '<rootDir>/tsconfig.jest.json' },
        ],
      },
    },
    {
      displayName: 'integration',
      preset: 'ts-jest',
      testEnvironment: 'node',
      roots: ['<rootDir>/tests'],
      testMatch: ['**/*.integration.test.ts'],
      setupFiles: ['<rootDir>/tests/jest-setup-env.ts'],
      moduleNameMapper: {
        '^@/(.*)$': '<rootDir>/$1',
      },
      transform: {
        '^.+\\.tsx?$': [
          'ts-jest',
          { tsconfig: '<rootDir>/tsconfig.jest.json' },
        ],
      },
    },
  ],
};
