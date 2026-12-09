# Grammar reconstruction evidence

The reference is GrammarForgeTesting commit `93050f52ae509511b6112c2878e7bd9dcf42b27d`. Its 49 file blobs are recorded in `benchmarks/reference-manifest.json`; the comparison runner verifies each Git blob hash before executing the reference. The reference implementation is not shipped as production code.

## Bottleneck

A V8 CPU profile of original grammar construction, short inputs and 64/256/1024 repeated-statement workloads attributed **95.11% of sampled time to the old `getNextToken` subtree**. The old lexer sliced the remaining input, then allowed every unanchored regex to search that whole suffix before rejecting matches at nonzero positions. Comments, float literals and boolean literals repeatedly scanned long suffixes. `benchmarks/grammar-profile.json` records the sampled self-time and subtree totals.

The rebuilt lexer uses sticky regexes and combines compatible adjacent alternatives without changing first-match priority. Capture-group offsets are computed once. Backreferences and context-dependent patterns retain separate handling. Parser changes resolve numeric references once, use an index cursor with rollback, compute FIRST/nullability once, memoize overlapping choices per parse and share immutable syntax metadata. Capture counts size AST arrays exactly; optional full AST output remains available.

## Final representative comparison

`benchmarks/grammar-final-results.json` was measured after the role/capture correctness audit. The exact grammar-module SHA-256 is `fce94d3e52638211a22d25ac332279c6acd2c3c58da7e2b5882d6e38affd15b8`. The file records the standalone bundle hash loaded for measurement. Subsequent dependency-pin or ScriptForge-only changes can change the bundle hash without changing these grammar modules.

Both implementations ran in separate Node VM contexts on Node `v24.22.3`, Linux x64. Values are five-sample medians after warmup; the benchmark retains all samples. No unit test asserts a wall-clock threshold.

| Workload | Original | Rebuilt | Speedup |
| --- | ---: | ---: | ---: |
| Construct a fresh Zon grammar instance | 5.322 ms | 1.539 ms | 3.46× |
| Parse a short declaration and expression | 0.10058 ms | 0.04118 ms | 2.44× |
| Parse 1024 repeated statement pairs, 31,744 characters | 1105.684 ms | 52.233 ms | 21.17× |

Fresh-instance construction is measured in a warmed JavaScript process, not as process startup. The original constructor also eagerly prepares its executor. The rebuilt parser defers executable-plan construction until execution is requested, and that cost belongs in the ScriptForge compile benchmarks.

## Lexer and scaling comparison

`benchmarks/grammar-results.json` records the earlier complete scaling run. The final audit added static semantic-role projection and punctuation-alias capture analysis; it left the lexer tokenization loop unchanged. The final representative parse measurements above confirm the result after that audit.

| Workload | Original | Rebuilt | Speedup |
| --- | ---: | ---: | ---: |
| Tokenize short input | 0.03117 ms | 0.00444 ms | 7.02× |
| Tokenize 64 statement pairs, 1,984 characters | 5.880 ms | 0.336 ms | 17.53× |
| Tokenize 256 statement pairs, 7,936 characters | 66.521 ms | 1.408 ms | 47.23× |
| Tokenize 1024 statement pairs, 31,744 characters | 1036.380 ms | 5.509 ms | 188.13× |
| Parse 64 statement pairs | 9.162 ms | 2.740 ms | 3.34× |
| Parse 256 statement pairs | 81.750 ms | 11.696 ms | 6.99× |

The 4× input-size steps produce approximately 4× lexer and parser work in the rebuilt implementation on this workload. The original lexer approaches quadratic scaling. These are measured workload results, not universal bounds for every authored regex or grammar. Regexes with deliberate suffix-context requirements retain the original matching context, and the cost of backtracking inside an authored JavaScript regex remains relevant.

## Memory tradeoff

The final run warms parsing, collects garbage, retains 10,000 independent short-input ASTs and measures heap growth after another full GC. It holds the AST references through the measurement. This reports retained AST heap, not peak transient process memory.

| Representation | Retained heap for 10,000 ASTs | Bytes per AST |
| --- | ---: | ---: |
| Original compact AST | 14,992,056 | 1499.21 |
| Rebuilt compact AST | 18,243,496 | 1824.35 |
| Rebuilt full rule AST | 54,722,880 | 5472.29 |

The default compact AST retains **21.69% more heap than the original** on this sample. It preserves source ranges on rule nodes and original numeric lexemes, in addition to token positions. Sharing token/rule definitions, sharing empty child arrays, removing transparent aliases and sizing capture arrays eliminated the much larger intermediate allocation regression. Full rule trees retain about three times the compact-tree heap, so they remain an explicit diagnostic option.

Per-parse memo tables and conversion caches are released after parsing. No global source or AST cache retains previous inputs. Repeated script execution should reuse a compiled program rather than retain thousands of syntax trees; that workload is measured separately by ScriptForge.

## Correctness evidence

The new runtime matches all 124 authoritative grammar-program outputs across seven dialect fixtures, including CADL's Maps and custom host callbacks. Three original recursion behaviors are retained. The new naming contract requires lowercase local identifiers, so the execution adapter renames the original `SomeVar` and uppercase CADL locals while preserving untouched original source in the fixture file. CADL's random case uses a fixed random value in both implementations for a reproducible output comparison.

Focused regressions also cover zero-width tokens, source positions, alias-capture propagation, reversed semantic-role order, raw-token fallback, token streams crossing JSON and lexer instances, custom token parsing, complete input consumption, numeric precision, left recursion and nullable loops. Tests verify semantics separately from timing.

## Reproduce

Obtain the pinned GrammarForgeTesting checkout and set `GF_REFERENCE_DIR` if it is not beside this repository. Then run:

```sh
node build.js
node --expose-gc benchmarks/grammar.cjs
node --expose-gc benchmarks/grammar.cjs --only=compile-zon,parse-small,parse-1024
node --cpu-prof benchmarks/grammar.cjs
```

`--quick` uses three samples and fewer iterations for an exploratory run. `--no-memory` skips the GC-based retained-heap measurement. The default run includes all timing workloads and records exact grammar-module and bundle hashes.
