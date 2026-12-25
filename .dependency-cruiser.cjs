/**
 * Architecture boundaries (PRD §6, §11, ADR 0002). Run: pnpm lint:boundaries
 * Changes to these rules go through the integrator, never through a single package owner.
 * @type {import('dependency-cruiser').IConfiguration}
 */

// Resolved npm paths look like node_modules/.pnpm/<pkg>@<ver>/node_modules/<pkg>/...; match the
// last `node_modules/<pkg>/` segment (kept free of nested quantifiers for depcruise's safe-regex check).
const npm = (names) => `node_modules/(${names.join('|')})/`;

// Packages that are pure (no I/O); the client bundles protocol/shared/content-schema for the browser.
const PURE_PACKAGES = '^packages/(protocol|shared|content-schema)/';
// Not source code. Kept in the graph (doNotFollow, not exclude) so imports of them are visible to rules.
const GENERATED_OR_DATA = '(^|/)(dist|coverage)/|^content/|^apps/server/drizzle/';
const IO_LIBS = npm([
  'colyseus',
  '@colyseus/[^/]+',
  'pg',
  'pg-[^/]+',
  'drizzle-orm',
  'drizzle-kit',
  'pino',
  'pino-[^/]+',
  '@prometheus-io/[^/]+',
  'express',
  'ws',
  'three',
  'yaml',
]);

// Features of the two hosts (M4.20, ADR 0082): apps/<app>/src/features/<id>/{feature,public}.ts and one index.ts each.
const FEATURES = '^apps/(client|server)/src/features/';

module.exports = {
  forbidden: [
    {
      name: 'no-circular',
      severity: 'error',
      comment: 'Circular dependencies make module order and testing fragile.',
      from: {},
      to: { circular: true },
    },
    {
      name: 'no-unresolvable',
      severity: 'error',
      comment: 'Vite virtual modules (virtual:*) are resolved by a Vite plugin at build time.',
      from: {},
      to: { couldNotResolve: true, pathNot: '^virtual:' },
    },
    {
      name: 'no-undeclared-deps',
      severity: 'error',
      comment: 'Every npm import must be declared in a package.json.',
      from: {},
      to: { dependencyTypes: ['npm-no-pkg', 'npm-unknown'] },
    },

    // --- sim: pure, deterministic, no I/O -------------------------------------
    {
      name: 'sim-no-node-builtins',
      severity: 'error',
      comment: 'packages/sim must not use Node built-ins (fs, path, node:*, ...).',
      from: { path: '^packages/sim/' },
      to: { dependencyTypes: ['core'] },
    },
    {
      name: 'sim-only-allowed-npm',
      severity: 'error',
      comment: 'packages/sim may only depend on zod (no colyseus, pg, drizzle, pino, three, ...).',
      from: { path: '^packages/sim/' },
      to: {
        dependencyTypes: ['npm', 'npm-dev', 'npm-optional', 'npm-peer', 'npm-bundled'],
        pathNot: [npm(['zod', 'vitest', '@vitest/[^/]+'])],
      },
    },
    {
      name: 'sim-allowed-workspace-deps',
      severity: 'error',
      comment: 'packages/sim may only import packages/shared and packages/content-schema.',
      from: { path: '^packages/sim/' },
      to: {
        path: '^(apps|tools|packages)/',
        pathNot: ['^packages/(sim|shared|content-schema)/'],
      },
    },
    {
      name: 'sim-core-not-to-modules',
      severity: 'error',
      comment: 'The sim core is module-agnostic; modules plug into it, not the other way round.',
      from: { path: '^packages/sim/src/core/' },
      to: { path: '^packages/sim/src/modules/' },
    },
    {
      name: 'sim-module-isolation',
      severity: 'error',
      comment:
        'A module may import another module only through its index.ts (public API); events go through the EventBus.',
      from: { path: '^packages/sim/src/modules/([^/]+)/' },
      to: {
        path: '^packages/sim/src/modules/[^/]+/',
        pathNot: ['^packages/sim/src/modules/$1/', '^packages/sim/src/modules/[^/]+/index\\.ts$'],
      },
    },

    // --- pure shared packages --------------------------------------------------
    {
      name: 'pure-packages-no-upward-imports',
      severity: 'error',
      comment: 'protocol, shared and content-schema must not import sim, apps or tools.',
      from: { path: PURE_PACKAGES },
      to: { path: '^(apps|tools)/|^packages/sim/' },
    },
    {
      name: 'pure-packages-no-io',
      severity: 'error',
      comment:
        'protocol, shared and content-schema run in the browser too: no Node built-ins or I/O libs.',
      from: { path: PURE_PACKAGES },
      to: { dependencyTypes: ['core'] },
    },
    {
      name: 'pure-packages-no-io-libs',
      severity: 'error',
      from: { path: PURE_PACKAGES },
      to: { path: IO_LIBS },
    },

    // --- apps ------------------------------------------------------------------
    {
      name: 'client-no-sim-or-server',
      severity: 'error',
      comment: 'The client renders; game rules live on the server (packages/sim).',
      from: { path: '^apps/client/' },
      to: { path: '^packages/sim/|^apps/server/|^tools/' },
    },
    {
      name: 'client-no-server-libs',
      severity: 'error',
      from: { path: '^apps/client/src/' },
      to: { path: npm(['pg', 'drizzle-orm', 'pino', '@colyseus/core', 'colyseus']) },
    },
    {
      name: 'nothing-imports-apps',
      severity: 'error',
      comment: 'apps/* are leaves: packages and tools must not import them.',
      from: { path: '^(packages|tools)/' },
      to: { path: '^apps/' },
    },
    {
      name: 'apps-do-not-import-each-other',
      severity: 'error',
      from: { path: '^apps/([^/]+)/' },
      to: { path: '^apps/', pathNot: '^apps/$1/' },
    },

    {
      name: 'server-not-to-tools',
      severity: 'error',
      comment:
        'The server never contains the bots: they play through the public entrypoint (ADR 0064).',
      from: { path: '^apps/server/src/' },
      to: { path: '^tools/' },
    },
    {
      name: 'bots-only-loadtest-kit',
      severity: 'error',
      comment:
        'apps/bots shares behaviours with the load tool through tools/loadtest/src/kit.ts only: no accounts, passwords or mail sink (ADR 0064).',
      from: { path: '^apps/bots/' },
      to: { path: '^tools/', pathNot: '^tools/loadtest/src/kit\\.ts$' },
    },

    // --- features and hosts (M4.20, ADR 0082) ---------------------------------------
    {
      name: 'feature-only-through-public',
      severity: 'error',
      comment:
        'A feature sees another one only through its public.ts (tokens and types), so each can change or go alone.',
      from: { path: '^apps/(client|server)/src/features/([^/]+)/' },
      to: {
        path: '^apps/$1/src/features/[^/]+/',
        pathNot: ['^apps/$1/src/features/$2/', '^apps/$1/src/features/[^/]+/public\\.ts$'],
      },
    },
    {
      name: 'only-the-index-imports-a-feature',
      severity: 'error',
      comment:
        'Code outside the features takes them from features/index.ts and their tokens from public.ts, never a file inside.',
      from: { path: '^apps/(client|server)/src/', pathNot: FEATURES },
      to: {
        path: '^apps/$1/src/features/[^/]+/',
        pathNot: ['^apps/$1/src/features/[^/]+/public\\.ts$'],
      },
    },
    {
      name: 'feature-index-only-registers',
      severity: 'error',
      comment:
        'features/index.ts is the list of features: it imports feature.ts files and the host.',
      from: { path: '^apps/(client|server)/src/features/index\\.ts$' },
      to: {
        path: '^apps/$1/src/features/[^/]+/',
        pathNot: ['^apps/$1/src/features/[^/]+/feature\\.ts$'],
      },
    },
    {
      name: 'host-names-no-feature',
      severity: 'error',
      comment:
        'The host knows hooks, not features: not even a public.ts. A special case in the host is a missing hook.',
      from: { path: '^apps/client/src/host/|^apps/server/src/rooms/host/' },
      to: { path: FEATURES },
    },
    {
      name: 'features-live-in-one-place',
      severity: 'error',
      comment: 'A second features folder would slip past the four rules above.',
      from: {},
      to: { path: '^apps/(client|server)/src/.+/features/' },
    },

    // --- generated output and data -----------------------------------------------
    {
      name: 'no-generated-or-data-imports',
      severity: 'error',
      comment:
        'Build output, coverage, content/ and drizzle migrations are not source: content reaches the ' +
        'sim through the CONTENT_BUNDLE loader, migrations through the migrator (both read files at runtime).',
      from: { path: '^(apps|packages|tools)/' },
      to: { path: GENERATED_OR_DATA, pathNot: 'node_modules/' },
    },
  ],
  options: {
    // `exclude` would drop these paths as dependency targets too, hiding imports of them from every
    // rule. doNotFollow keeps them visible as targets without cruising into them.
    doNotFollow: { path: ['node_modules', GENERATED_OR_DATA] },
    tsPreCompilationDeps: true,
    combinedDependencies: true,
    enhancedResolveOptions: {
      exportsFields: ['exports'],
      conditionNames: ['import', 'module', 'types', 'default'],
      mainFields: ['module', 'main', 'types'],
      extensions: ['.ts', '.tsx', '.js', '.mjs', '.cjs', '.json', '.d.ts'],
    },
    reporterOptions: {
      text: { highlightFocused: true },
    },
  },
};
