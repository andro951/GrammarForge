# GrammarForge and ScriptForge

1. Keep generic lexer/parser/compiler data inexpensive and local. Application grammars belong in examples or fixtures.
2. RF owns expressions, numeric arithmetic, globals, reactivity, transactions, scheduling, snapshots and durable actions. Do not add a parallel implementation or a circular dependency.
3. Capitalized variable names are RF globals; lowercase names are locals/parameters. Use explicit global registration and preserve binding replacement/removal behavior.
4. Compile immutable definitions once and isolate execution instances. Preserve lexical binding, source diagnostics, exact arithmetic and deterministic resumable continuation.
5. Checkpoint validation must precede mutation. Keep continuation state and RF effects in the same transaction/snapshot boundary; never replay a completed prefix on restore.
6. JavaScript extensions are unrestricted. Do not introduce permissions or a sandbox.
7. Read docs and baseline provenance before optimizing. Use representative cold/warm/scaling measurements and report regressions as well as wins.
8. Build with node build.js. Keep the generated standalone distribution and manifest reproducible. Run npm test, npm run test:types and npm run test:browser. Inspect changed browser examples at desktop and mobile sizes.
9. Dependency updates need exact source revisions and bundle SHA-256 hashes. Keep RF loaded once and expose the same instance to all consumers.
