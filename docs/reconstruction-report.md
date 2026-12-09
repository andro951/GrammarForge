# GrammarForge and ScriptForge reconstruction

This reconstruction replaces GrammarForge's active implementation with a generic compiled grammar engine and a resumable script runtime built on ReactionForge. GrammarForgeTesting is the behavioral reference. RF owns the shared globals, expression parser, numeric domains, reactive values, transactions, commands, graph codec, snapshots, durable actions, and scheduling. CDF adds game ownership and adapters around those facilities.

The library is version 1.0.0, with exact experimental RF 0.4.0 dependency metadata in [`reaction-forge.json`](../reaction-forge.json). CDF consumes the built GF distribution and its declarations through its own exact revision/hash manifest. The browser archive includes the pinned RF distribution and a working standalone workshop.

```mermaid
flowchart TD
    RF["RF foundation"] --> GF["Grammar compiler"]
    RF --> SF["Script runtime"]
    GF --> SF
    RF --> CDF["CDF game adapters"]
    GF --> CDF
    SF --> CDF
    CDF --> App["Signal Forge"]
```

Arrows indicate the foundation consumed by the next layer. RF has no dependency
on GF, SF, or CDF.

## Repository provenance and historical preservation

| Repository | Selected reference | Reason |
| --- | --- | --- |
| GrammarForge | `4bbdff99f6e7224cfca0788b0d34772a1949230c` | Original public main; preserved as `reference/pre-rf-reconstruction-2026-12-09` before replacement. |
| GrammarForgeTesting | `93050f52ae509511b6112c2878e7bd9dcf42b27d` | Most recent grammar, script, and checkpoint reference. |
| ReactionForge | `3bbae40164a8acfe27feba094555f61f155e2ce5` | Latest `work/instance-mutation-guards`, including the native/reactive work missing from main. |
| CrimsonDragonForge2 | `2843ec9c2c6d700a2820db363970193922a30c63` | Latest instance-guard branch, including the modern standalone Signal Forge application. |

The reference source snapshots were checked against Git blob hashes before use. The benchmark loader repeats that check for every required GrammarForgeTesting file. The original repository history remains intact. Reconstruction uses `work/rf-gf-sf-reconstruction`; the verified replacement becomes GF main by a forward update. RF and CDF publish their corresponding development branches without replacing unrelated branches. GrammarForgeTesting remains a reference, and EmberAdventuresCDF is outside this change.

## What the original measurements showed

The old grammar engine represented grammar alternatives, terms, cursors, and AST execution through an interconnected object hierarchy. Tokenization tried expressions against remaining source substrings; several patterns searched far beyond the current cursor before a failed match was discarded. On long repeated inputs, this dominated the overall parser cost. The original grammar CPU profile attributed about 95.1% of sampled time to the lexer subtree. The largest self samples were `getNextToken` and unsuccessful comment/number regular expressions.

The original script baseline already had a resumable compiled checkpoint path, alongside general AST execution. It repeatedly copied portable input/checkpoint data, used name-oriented execution scopes, and retained multiple layers of AST wrappers. The mixed script profile recorded 317 ms in `copyValue`, 314 ms in `_copyDataProperty`, 134 ms in rule callbacks, and 102 ms in block-scope creation, out of 2,617 ms of samples. These diagnostic profiles informed the implementation; profile time is not used as a substitute for unprofiled benchmark timing.

RF's existing Equation parser was reusable, but evaluation recursively dispatched AST nodes, constructed parameter Maps, and copied call-stack Sets. It already supported typed values and BigNumber, so a separate GF formula engine would have repeated both behavior and ownership. The RF reconstruction keeps the parser/API and moves reusable resolution work into compilation.

The evidence includes [grammar profile analysis](../benchmarks/grammar-profile.json), [script profile analysis](../benchmarks/script-profile.json), compressed original profiles in [`benchmarks/profiles`](../benchmarks/profiles), and RF's own expression profile and before/after results under `docs/verification/grammar-script-reconstruction` in the RF repository.

## Selected grammar architecture

Grammar compilation resolves token and rule references, rejects non-consuming repetitions and left recursion, and computes nullable/FIRST information to a fixed point. It also compiles capture significance and semantic-role projections. This makes arbitrary tagged grammars reusable: statement roles do not depend on one application's child ordering.

The lexer uses sticky matches at the current cursor. Compatible adjacent expressions share a compiled matcher while preserving first-definition priority. Patterns requiring the original suffix context, such as anchors, boundaries, and lookbehind, retain that behavior; patterns with captures/backreferences that cannot safely share a matcher stay separate. This avoids changing grammar semantics to obtain a timing improvement.

Each parse uses an index cursor over one token array, per-parse diagnostics, and selective memoization for overlapping alternatives. It does not copy a token-stream object at each branch. A caller can choose complete memoization or no memoization for its workload. Caches end with the parse instead of retaining source strings indefinitely.

Compact ASTs keep source spans, source spellings, operator/statement tags, and meaningful grouping, while removing redundant aliases and empty operator tails. Immutable metadata and semantic-role descriptors are shared with the compiled grammar. Full ASTs remain available for applications that need every named rule. Transform callbacks execute after parsing, so speculative alternatives do not repeat host effects.

The result remains a general-purpose grammar library. Zon, Cuppa3, Exp1, and CADL are fixtures/examples; none provides game behavior inside the production engine. See [grammar documentation](grammars.md) for syntax, token priority, transforms, custom numeric conversion, AST representation, and diagnostics.

## Shared globals and expressions

`RF.GlobalVariableRegistry` is the owner; `RF.Globals` is its default instance. A registration explicitly binds an uppercase identifier to an RF variable. Duplicate registration and invalid identifiers throw. `replace`, `remove`, and the registration disposer have defined identity semantics, including after rollback. Disposing a registration does not dispose a variable owned by another subsystem.

Compiled expressions retain the registry and keyed accessors, rather than copying its contents or retaining an obsolete variable. Reads participate in RF's normal dependency discovery: changes to a selected variable or its binding invalidate dependents, while unrelated registrations do not. Removal produces a precise unresolved-global error. A session may supply a separate RF registry to all its equations/scripts; this is useful when multiple independently saved games coexist.

Uppercase identifiers such as `Gold` and `ProductionRate` resolve globally. Lowercase identifiers such as `duration` remain explicit locals or parameters. The old ability to declare an uppercase local is intentionally removed. The existing RF Equation constructors and typed facade remain; generic callers use `RF.compileExpression` and `RF.Expressions`.

The RF compiler lowers expressions to compact instructions and shared operators. Its frozen expression AST is also available to SF, which lowers calls into its suspendable execution model. Typed Equation instances discard their private AST once compiled because their public facade does not need it. An early closure-per-node experiment retained roughly 6.68 KB per equation and was rejected; compact instructions reduced that to about 2.61 KB.

Generic expressions and scripts preserve lazy, operand-returning `&&`/`||`
semantics from the reference language, with RF's numeric truth testing for zero
Fractions and BigNumbers. The existing typed Equation boolean contract remains
strict. Shared null-coalescing ASTs also lower lazily, so a skipped branch cannot
run a host effect. Decimal, hexadecimal, binary, and octal integer literals use
the same RF literal conversion, including values beyond Number's safe range in
the exact domain.

Number, Fraction/BigFraction, and BigNumber use RF's arithmetic. Numeric source spelling survives tokenization, so exact domains need not round a literal through Number first. Fraction remainder, integer powers, rounding, and rational square roots were implemented on RF's own Fraction types. Unsupported irrational/transcendental operations require an explicit approximate conversion. Mixing Fraction and BigNumber is rejected instead of silently choosing a lossy domain.

## Script execution and checkpoints

ScriptForge compiles either its generic source dialect or a tagged GF AST into a reusable instruction plan. Name resolution assigns local lexical slots during compilation. Each execution owns its instruction pointer, operand stack, local environments, explicit call frames, output, and suspension state. Prepared code and layout metadata are shared across independent executions.

This explicit frame representation supports nested functions, lexical closures, recursion, loops, decisions, and generic yields without relying on a suspended native JavaScript stack. It avoids a second recursive AST interpreter for the default script path. Custom rule functions remain trusted JavaScript extensions; those native callback frames cannot themselves suspend and serialize.

`prepare()` computes a SHA-256 program identity once. Identity includes source/grammar/parameters, the compiler contract, numeric choices, and the application's explicit host version. Ordinary transient execution does not need asynchronous preparation. Compatible independently configured forges can reuse prepared programs, allowing a fresh CDF session to reconstruct its commands, globals, and host context before restoration.

A checkpoint records the next instruction and continuation rather than replaying completed effects. Validation covers wire fields, program identity, lexical layouts, frames, stack lengths, slots, return positions, closures, decisions, lifecycle state, and configured depth limits. RF's graph codec preserves local aliases, cycles, undefined values, and supported exact values, while rejecting accessors and unsupported runtime instances. Non-portable input primitives are rejected before script effects. Diagnostic elapsed time is excluded from saved authority, so identical execution is deterministic under CDF replay.

Trusted in-memory staging uses RF's descriptor-safe `SnapshotCodec.cloneGraph`
operation, avoiding a temporary serialization followed by validation of the
runtime's own freshly produced wire data. External restore still validates the
wire format and continuation schema. Compile-time elimination of empty lexical
blocks removes otherwise repeated loop allocations while retaining scopes with
bindings, function roots, and iterator state.

Effectful segments use RF transactions. Local callbacks, native calls, custom operators, borrowed host inputs, and non-portable iterators are conservatively treated as potentially effectful. Pure arithmetic/local work avoids that overhead. Journaling covers the continuation state as well as registered RF values, so a failed segment or outer rollback restores both. Arbitrary JavaScript mutations and external I/O require their existing host ownership/transaction contract.

SF actions are RF Commands, triggers subscribe to RF Actions, and continuations expose native RF SnapshotHelpers. There is no additional scheduler, reactive graph, persistence service, or durable-action framework. The [durable example](../examples/durable-script.cjs) runs a continuation through the existing RF PersistentActionRunner and SnapshotPersistence, reloads a fresh world, and demonstrates decision-receipt deduplication.

Ordinary checkpoint restoration resumes after the saved prefix. It does not make effects after the last durable save crash-atomic. Applications use RF's existing durable actions and idempotent external receipts for that stronger guarantee. See [ScriptForge documentation](scripts.md) for the full API and lifecycle contract.

## CDF integration

CDF's `GameSession.createScripts()` creates an owned `GameScripts` service. It exposes expressions, requirements, compiled programs, synchronous effects/commands, bindings to existing game commands, gameplay event handlers, and tracked resumable executions. It adds game ownership and argument mapping; parsing, numeric operators, continuation storage, and transactions remain in GF/RF.

`run`, effect adapters, and command/event handlers require synchronous completion. If a script suspends in one of those adapters, the operation throws and rolls back. A deliberately resumable quest instead uses `createExecution`, which tracks the native SF snapshot helper in the session. A fresh `GameSession.fromSave` reconstructs the same prepared program and bindings, then restores the saved continuation without repeating its completed prefix.

The exact GF pin includes GF version, source commit, bundle hash, and the full RF dependency identity. Build checks verify that GF and CDF pin the same RF bytes. Browser and Node loaders load RF, then GF, then CDF; identity tests verify one RF instance. CDF vendors the GF distribution/declarations, not a second GF/SF source implementation.

The existing modern Signal Forge application remains the practical integration surface. Its test binds the actual factory's BigNumber currency into the shared registry, runs an authored purchase, and verifies the same RF command journal can undo/redo it. Other tests cover reactive replacement, transaction failure, fresh-game continuation restore, command replay, and replay of a saved script's start/resume commands. CDF's existing browser regression suite remains a gate.

## Comparative performance

All figures are local Linux x64 Node 24.22.3 measurements. Both comparisons use byte-verified reference sources, warmup, five samples, and medians. The grammar comparison uses separate VM contexts; the final script comparison uses one ordinary JavaScript realm, as detailed below. Samples are preserved in JSON; timing is not a CI pass/fail assertion. GC heap deltas measure retained JavaScript heap, not total RSS or a universal object size. The workloads run sequentially while unrelated test/benchmark jobs are idle.

### Grammar compilation, parsing, and scaling

The final representative rerun includes the completed semantic-role/capture projection. It supersedes the earlier initialization and representative parse numbers.

| Workload | Reference | Rebuilt | Change |
| --- | ---: | ---: | --- |
| New Zon grammar instance | 5.322 ms | 1.539 ms | 3.46× faster |
| Small parse | 100.58 µs | 41.18 µs | 2.44× faster |
| Parse 1,024 repeated statements | 1,105.68 ms | 52.23 ms | 21.17× faster |
| Retained compact AST, 10,000 objects | 1,499 bytes/AST | 1,824 bytes/AST | 21.7% larger |

The old constructor also prepares its legacy executable grammar machinery; the new `Grammar` constructor compiles parsing/transform metadata, and script compilation is measured separately. The comparison is the published construction API workload, not a claim that both constructors perform identical internal work.

The full scaling run below precedes the final static role-projection pass. Its lexer implementation is unchanged by that pass. The final 1,024-statement parse rerun above confirms the overall large-input result; the earlier parser samples remain available rather than being relabeled as a later run.

| Repeated statements | Reference tokenize | Rebuilt tokenize | Tokenization change | Reference parse | Rebuilt parse |
| --- | ---: | ---: | ---: | ---: | ---: |
| 64 | 5.880 ms | 0.336 ms | 17.53× faster | 9.162 ms | 2.740 ms |
| 256 | 66.521 ms | 1.408 ms | 47.23× faster | 81.750 ms | 11.696 ms |
| 1,024 | 1,036.380 ms | 5.509 ms | 188.13× faster | 1,088.817 ms | 49.293 ms |

The lexer scales approximately with input size on this workload instead of repeatedly searching the unconsumed suffix. This does not imply linear behavior for every arbitrary user-supplied regular expression or ambiguous grammar.

The compact AST memory regression is real: the new representation retains source spans, raw lexemes, and useful shared rule descriptors. The optional full tree retains about 5,472 bytes per small AST. Compact mode removes most wrapper overhead, but richer diagnostic metadata has a measurable cost. See [final grammar evidence](../benchmarks/grammar-final-results.json) and [full scaling evidence](../benchmarks/grammar-results.json).

### RF expression compilation and reuse

| Workload | Original RF | Rebuilt RF | Change |
| --- | ---: | ---: | --- |
| Equation construction and first evaluation | 5.63 µs | 9.41 µs | 1.67× slower |
| Reused Number equation | 225.89 ns | 100.02 ns | 2.26× faster |
| Two nested subequation calls | 616.55 ns | 587.49 ns | 1.05× faster |
| Reused BigNumber equation | 1,206.08 ns | 745.33 ns | 1.62× faster |
| Retained heap per equation | 1,864 bytes | 2,609 bytes | 40.0% larger |

These measurements favor compile-once/evaluate-many use. The compiler performs more validation and retains the lowered plan; it is deliberately not reconstructed for every update. New shared-local, shared-global, and Fraction workloads have no equivalent old API and are reported as absolute measurements in RF's evidence rather than fabricated speedups. The final finite-number comparison and logical-result consistency regressions are correctness follow-ups to this measured arithmetic kernel.

RF's final direct graph-copy benchmark, on the pinned distribution, measures
4.32–5.96× faster owned copies than its encode/decode roundtrip: the 10,000-Number
array falls from 7.78 ms to 1.52 ms, and a nested continuation graph with aliases,
cycles, and exact values falls from 75.89 µs to 17.56 µs. This is the shared copy
operation, not a claim that a complete script checkpoint improves by that ratio.

### Script compilation, execution, and checkpoints

The final script comparison runs both engines in one ordinary JavaScript realm,
with the original lexical names isolated inside a private function. Dedicated
measurement kernels and full prewarming remove a misleading early tiny-script
speedup caused by optimization tiering. Earlier VM-context measurements are
retained separately and are not combined with these results.

| Workload | Reference | Rebuilt | Measured change |
| --- | ---: | ---: | --- |
| Compile and prepare a script plan | 194.04 µs | 209.99 µs | 1.08× slower |
| Independent tiny pure script | 0.967 µs | 1.569 µs | 1.62× slower |
| One host action | 0.401 µs | 4.869 µs | 12.15× slower; adds RF Command admission and an atomic transaction |
| Recursive factorial execution | 5.101 µs | 9.137 µs | 1.79× slower |
| Nested function and lexical mutation | 10.336 µs | 14.902 µs | 1.44× slower |
| Foreach, 100 values | 39.81 µs | 38.19 µs | 1.04× faster |
| Foreach, 1,000 values | 386.72 µs | 317.39 µs | 1.22× faster |
| Foreach, 10,000 values | 4.208 ms | 3.510 ms | 1.20× faster |
| Checkpoint serialization | 6.572 µs | 14.905 µs | 2.27× slower |
| Checkpoint restoration | 9.206 µs | 59.982 µs | 6.52× slower |
| Start, save, restore, and answer | 17.000 µs | 111.338 µs | 6.55× slower |
| Batch of 64 tiny independent scripts | 49.14 µs | 86.89 µs | 1.77× slower |
| Batch of 1,024 tiny independent scripts | 0.849 ms | 1.551 ms | 1.83× slower |

These are real remaining regressions. The large lexer/parser improvements do
not imply that every script workload is faster. The reference action path calls
a callback directly; the rebuilt path performs RF command admission and atomic
state staging. The reference general executor reuses synchronous execution
state; new recursive/nested runs own independent serializable frames. Those
contracts explain some cost, but they do not erase the measured difference.

The new checkpoint handles lexical environments, closures, recursive call
stacks, aliases, cycles, and RF typed atoms. Its representative payload is 1,207
bytes versus 380 bytes for the original restricted checkpoint. External restore
retains complete graph and continuation validation. Internal owned copies no
longer build a temporary wire representation, empty lexical loop blocks no
longer allocate environments, and RF SnapshotHelper staging decodes once.

At 10,000 retained runs, completed execution heap falls from 13,070,728 to
6,594,416 bytes (**49.55% less**). Waiting execution heap falls from 16,572,088
to 11,741,752 bytes (**29.15% less**). These measurements keep each execution
alive through GC; they measure retained heap rather than peak allocations.

See [final script evidence](../benchmarks/script-results.json) for exact source,
bundle, and RF hashes, individual samples, and heap measurements. The
[script performance guide](script-performance.md) documents the rejected costs
and the profiling evidence.
Small-run dispatch and validated checkpoint restoration remain the main
performance limitations for a future iteration; the current implementation
preserves the required continuation and transaction guarantees.

## Reproducing verification and benchmarks

Use a source checkout with development dependencies installed for the build,
test, and benchmark commands. The installed Node entry and browser distribution
run without those development tools.

```sh
npm ci
npm test
npm run test:types
npx playwright install chromium
npm run test:browser
node build.js --check
python3 tools/package.py

# Keep an unmodified checkout at the pinned reference revision.
npm run benchmark -- --reference=/absolute/path/to/GrammarForgeTesting --output-dir=/tmp/gf-bench
# A smaller smoke run or one suite:
npm run benchmark -- --reference=/absolute/path/to/GrammarForgeTesting --suite=scripts --quick
```

`benchmarks/reference-manifest.json` verifies reference Git blob hashes before execution. The benchmark driver uses separate processes for grammar and script heap measurements. `--expose-gc` is supplied by the driver. The result JSON includes samples and environment information. The final report pairs this evidence with the source revisions and CI run links at publication.

The regression suite preserves all 124 executable grammar fixture outputs and the original recursion behavior, and adds focused grammar, numeric, global/local, lexical scope, checkpoint corruption, rollback, persistence, and CDF cases. TypeScript fixtures compile actual public consumers. The browser workshop tests shared live RF values, custom parsing, script suspension/save/resume/restore, desktop/mobile layout, and single-instance dependency identity. Distribution tests verify exact hashes and rejection of missing/mismatched dependencies.

CI installs from the lockfile, runs Node/types/browser gates, and verifies committed GF distribution bytes match a clean build. The deterministic packaging script uses sorted entries and fixed ZIP timestamps. Main publication is followed by a successful exact-revision CI run before its experimental browser/types distribution is released.

### Final validation records

| Repository | Node tests | Browser tests | Additional gates |
| --- | ---: | ---: | --- |
| RF | 446 passed | 44 passed | Types, example build, exact published bundle hash |
| GF/SF | 84 passed | 1 passed, exercising desktop and mobile | Public TypeScript consumers, build determinism, both archives, Node package contents |
| CDF | 147 passed | 27 passed | Public TypeScript consumers, dependency integrity, modern Signal Forge, save/replay, disposal ownership |

RF is pinned to published revision
[`28d698319c542892fcae75cbc04b91a2bb5617cf`](https://github.com/andro951/ReactionForge/commit/28d698319c542892fcae75cbc04b91a2bb5617cf),
whose [exact-revision CI run passed](https://github.com/andro951/ReactionForge/actions/runs/48267777076).
The GF/CDF rows record the final local candidate gates; their publication gate
also runs the repository CI against the exact pushed commits. GF's final bundle
is `1807561d43d19dd174cbd12687d36266d47ba8663c7285afb92d122fcd336eb4`.
Local GF logs, archive digests, and environment details are in
[the verification record](verification/reconstruction/local-validation.json).
CDF keeps its corresponding records and exact GF pin in its own repository.

## Intentional changes and remaining limits

The obsolete GF class hierarchy, old loader, duplicate prototype extensions, and parallel script execution paths are removed from the active tree. The historical branch retains them for comparison. Compatibility is at useful grammar/language behavior and documented extension points, rather than private classes or old checkpoint wire formats.

Uppercase locals must migrate to lowercase or explicit global registration. Invalid numeric values and malformed continuations fail earlier and more precisely. Portable checkpoint identity is versioned; old GFT checkpoints require an application migration instead of being accepted as the new wire schema. Applications must change `hostVersion` when callback behavior changes without changing source text.

Left-recursive grammars are rejected with diagnostics; this is not a generalized left-recursive parser. Arbitrary regular expressions can still be expensive. Parse depth, instruction counts, and call depth are bounded and configurable. Native synchronous JavaScript cannot be interrupted mid-call or serialized mid-frame. Trusted extensions remain unrestricted JavaScript; portable-data checks are serialization constraints, not a new permission system.

Automatic trigger scripts and synchronous CDF effect adapters cannot leave a waiting continuation. Native objects/functions/iterators require transient or explicitly non-portable execution, or an authored portable representation. Exact Fraction arithmetic does not approximate irrational values. Runtime limits and persistent action receipts retain their existing RF ownership.

Cold compilation and retained memory did not improve universally. The measured tradeoffs are published alongside the speedups, with separate source hashes for runs performed before final correctness metadata changes. Further optimization should target real application profiles while preserving these correctness and integration contracts.
