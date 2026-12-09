# Optimization evidence

The accepted source is GrammarForge `45f3081fbd6e0bd6b5ca26a1acc25d2820527243`; its bundle is `1807561d43d19dd174cbd12687d36266d47ba8663c7285afb92d122fcd336eb4`. The historical benchmark reference is GrammarForgeTesting `93050f52ae509511b6112c2878e7bd9dcf42b27d`, whose source loader verifies original bytes. See [`../../optimization-report.md`](../../optimization-report.md) for the design, correctness and tradeoffs.

The installed final RF source is `2a51930ceb1fe023628b47764bebed6b6c6238e4`, bundle `96e4411b1e0cc20a06adf8aed111b81562f2c55a3a402dc7df7ef4357e3de9be`. Its exact-revision CI passed at [run 48329626254](https://github.com/andro951/ReactionForge/actions/runs/48329626254). `package-verification.json` records the local final bundle, gates and environment.

## Raw files

| Evidence | Scope |
| --- | --- |
| `script-accepted.json`, `grammar-accepted.json` | Full pre-change accepted baseline with original reference in the same process |
| `ownership-before.log.gz` | First targeted repro: 7 existing correctness failures, 3 new-API failures, 1 already-passing ownership case |
| `accepted-runtime.cpuprofile.gz`, `profile-before-summary.json`, `profile-before.log.gz` | CPU sampling before modifying production code; original accepted bundle/RF |
| `script-first-pass.json` | Intermediate optimized named-record VM; RF preload metadata explicitly identifies the actual candidate |
| `script-tuples.json` | Intermediate compact VM/checkpoint; actual RF preload metadata included |
| `optimized-runtime.cpuprofile.gz`, `profile-after-summary.json`, `profile-after.log.gz` | CPU sample of compact tuple VM, before final identity and closure-import followups |
| `script-identity.json` | Intermediate direct metadata/RF-value identity hashing; provenance correction explicitly records the initial harness fallback error |
| `lifetimes-candidate.json` | Same compiled programs, temporary `run` versus retained `start`, before final retained mutation-version check |
| `node-packaged.log.gz`, `types-packaged.log.gz`, `browser-packaged.log.gz` | Final packaged dependency gates, no candidate preloads |
| `package-smoke.json`, `package-packaged.log.gz` | Tarball smoke in a fresh process: one RF, temporary run, checkpoint v2 roundtrip |
| `workshop-desktop.png`, `workshop-mobile.png` | Actual Chromium 152 workshop after expression, parse and continuation tests |

Intermediate JSON files deliberately keep their original samples. Preload annotations distinguish the loaded RF candidate from the then-unchanged installed pin. The final scripts harness resolves the sole cached `reactionForge.js` filename because RF installs a global and intentionally has no CommonJS instance export. The final integrated cross-repository comparison uses exact packaged dependencies without `--require`.

Profiles use the repeated workload in `benchmarks/profile-runtime.cjs`: pure scripts, commands, recursion, nested closures, checkpoint capture, restore and resume. Open decompressed profiles in a Chrome-compatible CPU profile viewer; summary files contain sampled self time, not independently timed function costs. The allocation evidence in script benchmarks uses forced-GC retained heaps for 1,000 and 10,000 completed and suspended executions. It excludes process startup and does not pretend to be a per-object allocation count.

## Reproduction

Run each timing command separately without competing test/benchmark processes:

```sh
node --expose-gc benchmarks/scripts.cjs --reference=../GrammarForgeTesting --output=scripts.json
node benchmarks/grammar.cjs --reference=../GrammarForgeTesting --output=grammar.json
node benchmarks/lifetimes.cjs --output=lifetimes.json
node --cpu-prof --cpu-prof-name=runtime.cpuprofile benchmarks/profile-runtime.cjs
npm test
npm run test:types
GF_PACKAGED_CHROMIUM=1 npm run test:browser
node build.js --check
npm pack
```

`GF_REFERENCE_DIR` can select another byte-identical reference checkout. The packaged Chromium flag requires `@sparticuz/chromium`; alternatively set `GF_BROWSER_EXECUTABLE` or install Playwright's normal Chromium distribution. The test dependency versions are TypeScript 5.9.3 and Playwright 1.62.1. No wall-clock timing is a CI assertion.

Checkpoint v1 and the previous compiler identity are intentionally incompatible with v2. The accepted/historical references are retained for comparison and migration study; no decoder fallback admits old or malformed state.
