# Script execution performance and design evidence

> Historical reconstruction measurements. For the December 9, 2026 optimization, explicit execution lifetimes, checkpoint v2, ownership fixes, current dependency pins, and new evidence, read the [optimization report](optimization-report.md). The original measurements below are preserved and do not describe the current optimized package.

The rebuilt runtime improves large loop workloads and retained execution memory. It is slower on tiny scripts, synchronous function calls, RF-backed actions, and the minimal checkpoint scenario used here. Those regressions are included in the results. The instruction VM was selected to support one general execution model, including nested suspended calls, with explicit source diagnostics and RF transactions; these measurements do not establish that a VM is universally faster than the reference interpreter.

The final machine-readable evidence is [`benchmarks/script-results.json`](../benchmarks/script-results.json). It records all samples, source and bundle hashes, Node/platform details, checkpoint sizes, and retained heap measurements. Grammar initialization, tokenization, parsing, and RF expression measurements are documented separately in the [reconstruction report](reconstruction-report.md).

## Reproduction and comparability

The reference is `andro951/GrammarForgeTesting` revision `93050f52ae509511b6112c2878e7bd9dcf42b27d`. [`reference-manifest.json`](../benchmarks/reference-manifest.json) contains the Git blob identity of every source file. The benchmark verifies those bytes before evaluating the reference. The original source remains an external checkout; it is not included as an alternative production engine.

```sh
node build.js
node --expose-gc benchmarks/scripts.cjs \
  --reference=/absolute/path/to/GrammarForgeTesting \
  --output=benchmarks/script-results.json
```

`npm run benchmark -- --suite=scripts --reference=/absolute/path/to/GrammarForgeTesting` invokes the same suite. `--quick` is a harness smoke check. It does not replace the full result set.

The final run used Node `v24.22.3` on Linux x64, with both implementations in the ordinary JavaScript realm. The original classes are isolated in a private lexical factory, so their names do not conflict with the rebuilt distribution. Inputs, builtin objects, and execution functions all belong to that realm. Each benchmark kernel has an independent monomorphic inner loop. The suite warms every execution shape before collecting five-sample medians, including 30,000 tiny runs and 10,000 action/function runs per implementation. Timings are evidence, not assertions in CI.

This matters for two reasons. The first diagnostic harness used separate Node VM contexts; global builtin access made its timings unsuitable as the final ordinary Node/browser comparison. Its results remain in [`script-vm-context-results.json`](../benchmarks/script-vm-context-results.json), explicitly as historical diagnostic evidence. A later shared measurement driver gave the first tiny-call row different JIT behavior from its batch rows. Independent hot loops removed that inconsistency. The final tiny and batch results all report slower rebuilt execution, rather than presenting the earlier misleading isolated-call speedup.

The source texts and inputs are identical between the paired workloads. The guarantees are broader in the rebuilt engine:

- The reference's prepared checkpoint engine supports a restricted statement/decision plan. Its arithmetic expressions still use the original grammar execution callbacks. The new VM represents statements, operands, and nested function continuations in one compiled program.
- The recursive and nested baseline uses the original synchronous generic executor, which reuses executor state. The new execution owns its frames and output and can preserve equivalent call state across a suspension.
- The action baseline directly invokes its callback. The rebuilt action goes through RF Command admission and the execution's atomic transaction. The action row therefore includes behavior absent from the reference.
- The old checkpoint is a restricted JSON tree. The new checkpoint supports shared references, cycles, exact numeric atoms, lexical closures, and complete operand/call stacks, with schema and layout validation before mutation.

## Final results

All times below are microseconds per operation unless a row explicitly says milliseconds. A lower time is better.

| Workload | Reference | Rebuilt | Result |
| --- | ---: | ---: | --- |
| Parse, compile, and prepare a script plan | 194.04 µs | 209.99 µs | 1.08× slower |
| One tiny independent pure script | 0.967 µs | 1.569 µs | 1.62× slower |
| One action script | 0.401 µs | 4.869 µs | 12.15× slower; adds RF Command and transaction |
| Recursive factorial, prepared program | 5.101 µs | 9.137 µs | 1.79× slower |
| Nested function and captured local, prepared program | 10.336 µs | 14.902 µs | 1.44× slower |
| Foreach over 100 input values | 39.81 µs | 38.19 µs | Near parity; 1.04× faster |
| Foreach over 1,000 input values | 386.72 µs | 317.39 µs | 1.22× faster |
| Foreach over 10,000 input values | 4.208 ms | 3.510 ms | 1.20× faster |
| Save an existing decision checkpoint | 6.57 µs | 14.91 µs | 2.27× slower |
| Restore a checkpoint into a new execution | 9.21 µs | 59.98 µs | 6.52× slower |
| Start, save, restore, and answer | 17.00 µs | 111.34 µs | 6.55× slower |
| Batch of 64 independent pure executions | 49.14 µs | 86.89 µs | 1.77× slower |
| Batch of 1,024 independent pure executions | 0.849 ms | 1.551 ms | 1.83× slower |

The foreach workloads include input ownership copying and a final action, not just the inner arithmetic loop. The compile row includes the asynchronous SHA-256 preparation step on both sides. Prepared execution rows reuse their compiled programs. The benchmark does not include filesystem or network persistence latency. Its final identity is:

- Script source aggregate SHA-256: `b137e24b9ca73444f0b3af03f823580646fd9a3fc1784dd7452d39817159eeb0`.
- GrammarForge bundle SHA-256: `1807561d43d19dd174cbd12687d36266d47ba8663c7285afb92d122fcd336eb4`.
- ReactionForge bundle SHA-256: `324062b80500a022d2ef601ca96d31f07aaee85dc3dc6768feb8ae6884e33cf7`.

### Retained memory and checkpoint size

The heap measurements retain live execution references through an explicit GC, then release them. They measure the incremental retained heap, not total process RSS or the shared program definition. A small sample is more affected by JIT and allocator activity, so the larger retained batch is the useful primary comparison.

| Retained runs | Reference | Rebuilt | Change |
| --- | ---: | ---: | ---: |
| 1,000 finished tiny executions | 766,544 bytes | 606,408 bytes | −20.9% |
| 10,000 finished tiny executions | 13,070,728 bytes | 6,594,416 bytes | −49.5% |
| 1,000 waiting decision executions | 1,658,296 bytes | 1,109,856 bytes | −33.1% |
| 10,000 waiting decision executions | 16,572,088 bytes | 11,741,752 bytes | −29.1% |

The example serialized checkpoint grows from 380 to 1,207 bytes. RF's explicit value-graph representation and the fuller continuation schema carry more information than the reference tree. `workTime` is excluded from the new checkpoint because nondeterministic wall-clock data must not change an authoritative replay snapshot. These size measurements are for the small decision scenario; scripts with more live local data should be measured separately.

## What profiling changed

The original mixed workload profile is summarized in [`script-profile.json`](../benchmarks/script-profile.json), with a compressed CPU profile in [`profiles/reference-script.cpuprofile.gz`](../benchmarks/profiles/reference-script.cpuprofile.gz). Lexer token matching consumed about 457 ms of sampled self time; checkpoint copying and descriptor handling consumed about 631 ms combined; grammar execution callbacks and block-scope creation were also prominent. Those are diagnostic samples from a mixed workload, not percentages that can be applied to every script.

The first rebuilt same-realm profile exposed avoidable work. [`script-reconstruction-profile.json`](../benchmarks/script-reconstruction-profile.json) records about 658 ms in array snapshot validation, 522 ms in graph tuple validation, and 567 ms constructing and branding lexical environments. The compressed profile is [`profiles/reconstruction-script-wire.cpuprofile.gz`](../benchmarks/profiles/reconstruction-script-wire.cpuprofile.gz). The profile deliberately predates the following changes; it is retained to show the bottlenecks that drove them.

1. **Owned cloning stays inside RF and avoids a serialization round trip.** Input ownership and trusted in-memory resume staging now use `RF.SnapshotCodec.cloneGraph`. Previously they encoded wire tuples, validated those freshly produced tuples, and decoded them immediately. The shared clone preserves the same data admission rules, aliases, cycles, and RF numeric atoms in one traversal. External checkpoint restore still performs full schema validation. The independent RF clone benchmark found roughly 4.3–6.0× improvements over encode-plus-decode for the tested arrays and continuation-shaped graph.
2. **Empty lexical blocks are removed during compilation.** A block with no bindings and no iterator lifetime does not allocate an environment on each loop iteration. A compiler pass resolves its parent scope, rewrites local depths and branch targets, and retains function roots, variable-bearing scopes, and iterator state. This also reduces ordinary recursive function overhead without changing lexical capture.
3. **Local-only execution avoids an unnecessary outer transaction.** The compiler proves direct calls to lexical script-function slots only when no assignment or update can replace that slot anywhere in the program. The analysis is keyed by binding identity, including assignments from nested scopes. Parameter calls, native callbacks, custom operators, dynamic/member calls, global access, and reassigned function slots remain conservative. A tracked execution or an enclosing RF transaction also retains the transaction path.
4. **Small repeated costs are compiled once or removed.** An increment instruction owns its typed unit value instead of reparsing `1` on every iteration. Array iteration updates its index and destination slot without allocating an iterator-result record for each element. Named input validation is linear in the parameter count. RF snapshot preparation decodes a continuation once, then applies that prepared state transactionally.

The final implementation does not maintain a second value serializer, transaction engine, scheduler, or reactive local-variable graph. Local slots and interpreter stacks remain ordinary owned data. Arithmetic and truthiness continue to call RF's shared expression operations.

## Why keep the instruction model

A recursive AST evaluator has a straightforward synchronous fast path, and the reference remains faster on several small workloads above. Its JavaScript call stack cannot itself serve as a portable continuation. Reconstructing a program by replaying its completed prefix would repeat effects; preserving only top-level statement positions would lose operands and nested calls.

The compiled instruction plan determines lexical addresses, action contracts, source positions, branch destinations, and expected operand-stack shapes once. A suspended execution then saves explicit PCs and live frames. Restore can validate each frame against the immutable plan, including return slots, scope layouts, closure identities, loop positions, and the instruction that produced the suspension. The same VM runs custom grammars, ordinary scripts, recursive suspensions, and fresh-host restores. The [API guide](scripts.md) describes the contract and the limits of synchronous JavaScript callbacks.

This choice has a measured cost. Tiny work pays for an isolated execution object and general dispatch; native actions pay RF's admission and atomicity costs; portable restore pays for the broader value graph and stronger validation. The remaining regressions are not treated as resolved, and the data does not justify a universal throughput claim. More specialized expression fusion or a more compact shared graph representation would require another measured design change and the same preservation/rollback gates.

## Correctness gates protecting these optimizations

The regression fixtures retain all 26 original ZonScript programs and all 124 original generic grammar outputs. The adapted original checkpoint scenario restores into a fresh host during the second of three card draws and checks the exact final deck, hand, event sequence, decision identity, and instruction count. Additional tests cover recursive suspension, nested closures stored in arrays, alias/cycle preservation, exact numeric values, malformed scopes and frames, primitive data rejection, getter-free validation, global replacement, wrong/stale choices, RF rollback, outer transactions, snapshots, trigger restrictions, and RF durable-action deduplication.

The effect-analysis gates include overwritten builtins, a native callback passed as a local parameter, reassignment of a declared script function to a native callback, native property getters, native iterable failures, and coercion of a native IR literal. All must roll back their RF mutations. Scope-elision tests retain ordinary recursion, nested capture, break/continue behavior, semantic-role reordering in authored grammars, and fresh continuation validation. Tests assert semantic behavior; timing results are kept out of correctness assertions.

A final preservation audit also captured original custom operator-rule callback results and evaluation order. Binary selectors run after both operands; unary selectors run before their operand. The dedicated dynamic-operator instruction preserves those callbacks, per-grammar overrides, and their RF rollback boundary. Ordinary operator instructions remain unchanged. The final timing and hash evidence above was refreshed after that correction.

The final repository and CDF verification results, exact published revisions, and browser coverage are recorded in the [reconstruction report](reconstruction-report.md).
