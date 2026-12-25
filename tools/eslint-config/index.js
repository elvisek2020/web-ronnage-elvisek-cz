// Shared flat config. Lives in its own package because typescript-eslint needs the
// classic TypeScript 6.0 JS API, while the workspace compiles with TypeScript 7 (native).
import js from '@eslint/js';
import prettier from 'eslint-config-prettier';
import globals from 'globals';
import tseslint from 'typescript-eslint';

const SIM_TIME_MESSAGE = 'packages/sim is deterministic: use the injected ctx.clock / ctx.rng.';

/** Wall clock, timers, entropy and host access: none of them may reach the simulation. */
export const SIM_RESTRICTED_GLOBALS = [
  'Date',
  'performance',
  'setTimeout',
  'setInterval',
  'setImmediate',
  'clearTimeout',
  'clearInterval',
  'clearImmediate',
  'queueMicrotask',
  'requestAnimationFrame',
  'crypto',
  'process',
  'fetch',
].map((name) => ({ name, message: SIM_TIME_MESSAGE }));

export const SIM_RESTRICTED_PROPERTIES = [
  { object: 'Math', property: 'random', message: SIM_TIME_MESSAGE },
  // Indirect access to the globals above.
  ...['globalThis', 'window', 'self', 'global'].flatMap((object) =>
    SIM_RESTRICTED_GLOBALS.map(({ name }) => ({
      object,
      property: name,
      message: SIM_TIME_MESSAGE,
    })),
  ),
];

/**
 * M4.20 (docs/milestones/M4.20.md §4): the two files every feature used to grow. A step that makes one shorter lowers
 * its number here in the same commit (`ratchet.test.js` asks for it); nobody raises one. A feature that does not fit
 * needs a hook of the host, not more lines.
 */
export const LINE_RATCHET = {
  'apps/client/src/app.ts': 4172,
  'apps/server/src/rooms/ZoneRoom.ts': 3229,
};

/**
 * @param {{ rootDir: string }} options
 */
export function createConfig({ rootDir }) {
  return tseslint.config(
    {
      ignores: [
        '**/node_modules/**',
        '**/dist/**',
        '**/coverage/**',
        'content/dist/**',
        'apps/server/drizzle/**',
        '_docs/**',
        '_backup/**',
      ],
    },
    js.configs.recommended,
    ...tseslint.configs.recommendedTypeChecked,
    {
      languageOptions: {
        ecmaVersion: 2024,
        sourceType: 'module',
        parserOptions: {
          projectService: {
            // Tool configs outside any tsconfig (each is typechecked by its own tsconfig.node.json).
            allowDefaultProject: ['apps/client/vite.config.ts'],
          },
          tsconfigRootDir: rootDir,
        },
      },
      rules: {
        '@typescript-eslint/consistent-type-imports': 'error',
        // Catches deprecated APIs of fast-moving deps (e.g. Colyseus 0.18 Room.setPatchRate).
        '@typescript-eslint/no-deprecated': 'error',
        '@typescript-eslint/no-unused-vars': [
          'error',
          { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
        ],
        'no-console': 'error',
      },
    },
    {
      files: ['apps/client/src/**/*.ts'],
      languageOptions: { globals: globals.browser },
    },
    {
      files: ['**/*.{js,cjs,mjs}'],
      extends: [tseslint.configs.disableTypeChecked],
      languageOptions: { globals: globals.node },
    },
    {
      files: ['**/*.cjs'],
      languageOptions: { sourceType: 'commonjs' },
    },
    {
      // Determinism (ADR 0002): the sim reads time and randomness only through the injected
      // Clock and Rng. dependency-cruiser cannot see globals, so they are banned here.
      files: ['packages/sim/**/*.ts', 'tools/sim-runner/src/**/*.ts'],
      ignores: ['tools/sim-runner/src/cli.ts'],
      rules: {
        'no-restricted-globals': ['error', ...SIM_RESTRICTED_GLOBALS],
        'no-restricted-properties': ['error', ...SIM_RESTRICTED_PROPERTIES],
      },
    },
    {
      // CLIs print to stdout by design.
      files: ['tools/**/src/cli.ts'],
      rules: { 'no-console': 'off' },
    },
    ...Object.entries(LINE_RATCHET).map(([file, max]) => ({
      files: [file],
      rules: { 'max-lines': ['error', { max, skipBlankLines: false, skipComments: false }] },
    })),
    prettier,
  );
}
