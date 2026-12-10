# GrammarForge and ScriptForge

A reusable grammar compiler and resumable scripting runtime built on
ReactionForge. GrammarForge compiles authored grammars; ScriptForge compiles
their semantic trees into reusable instructions. RF owns globals, expressions,
exact arithmetic, reactive values, transactions, snapshots, durable actions,
and scheduling.

The active implementation is reconstructed from GrammarForgeTesting revision
`93050f52ae509511b6112c2878e7bd9dcf42b27d`. The former GrammarForge tree remains
retrievable on `reference/pre-rf-reconstruction-2026-12-09`; its implementation
is not shipped alongside this one.

## Try the standalone browser build

From a source checkout:

```sh
npm ci
npm run build
npm start
```

Open <http://127.0.0.1:8080>. The workshop demonstrates a reactive expression,
a custom list grammar, and a script saved/restored through RF snapshots. The
distribution is also checked in at `dist/grammarForge.js`, with a reproducible
SHA-256 manifest. Building requires no dependency download: the exact RF
distribution is installed and verified against `reaction-forge.json`.

Browser load order:

```html
<script src="vendor/reaction-forge/reactionForge.js"></script>
<script src="dist/grammarForge.js"></script>
```

Node:

```js
const GF = require("./");
const RF = GF.reactionForge;
```

The Node entry uses an existing `globalThis.ReactionForge`, or loads the exact
installed dependency if none exists. It never installs another reactive graph
beside an existing RF instance. A mismatched version fails explicitly. Browser
consumers load RF themselves. `GF.reactionForge === ReactionForge` identifies
the shared foundation.

## Globals and local parameters

```js
const gold = new RF.NumberVariable("game.gold", 10);
const rate = new RF.NumberVariable("game.rate", 2);
RF.Globals.register("Gold", gold);
RF.Globals.register("ProductionRate", rate);

const production = new RF.NumberEquation(
  "Production", "Gold + ProductionRate * duration",
  {parameters: ["duration"]}
);
production.getValue(3); // 16
```

Identifiers beginning with an uppercase letter are registered globals.
Identifiers beginning with a lowercase letter are local bindings or parameters.
Names are case-sensitive. Registration is explicit; duplicates and invalid
names fail. `replace()` requires an existing binding and returns its previous
variable. `remove()` removes a binding without disposing the variable. A
registration's disposable only removes that particular registration, so it
cannot accidentally remove a later replacement.

Compiled references use the authoritative registry on every read, including
after replacement, removal, rollback and re-registration. They do not copy the
registry into every expression or retain an obsolete variable. Reads inside an
RF calculation discover the ordinary variable and keyed binding dependencies.

RF also exposes the generic compiler used by this library:

```js
const expression = RF.compileExpression("Gold + rate * duration", {
  localNames: ["rate", "duration"]
});
expression.evaluate({rate: 2, duration: 3}); // 16
RF.compileExpression("1 / 3 + 1 / 6", {
  numericType: "fraction"
}).evaluate().toString(); // "1/2"
```

`GF.Equation` and `GF.Fraction` are RF aliases. There is one formula parser and
numeric implementation. Number, Fraction and BigNumber remain explicit numeric
domains; choose Fraction when exact rational arithmetic is required. A separate
RF registry can isolate an application or test, provided its Equation, GF/SF
and CDF consumers receive that same registry.

## Compile a grammar

```js
const grammar = new GF.Grammar(String.raw`
  list : INT...
  INT : /[0-9]+/ (int)
`);
const ast = grammar.parse("12, 34, 56");
grammar.transform(ast); // [12, 34, 56]
```

Grammar rules retain alternatives, groups, repetitions, optional terms,
delimited repetitions, literal terms, token tags, semantic tags, custom token
conversion and rule transformations. The compiler resolves rule references and
FIRST/nullable information once. The lexer matches at the current position;
the parser uses one cursor and selective memoization for overlapping choices.
Each parse owns its cursor, cache and diagnostics. No global parser singleton
or prototype patch is needed.

Use `{compact:false}` when a consumer needs every alias node. Compact mode
retains semantic tags, selected transformations, raw token information and
source spans while dropping transparent wrappers. `GrammarError` supplies
zero-based offsets and human-readable line/column diagnostics. Left-recursive
rules and empty repetitions fail at compilation instead of hanging.

See [grammar authoring](docs/grammars.md). Zon, Cuppa3, Exp1 and CADL are reference
fixtures/examples rather than application behavior inside the generic library.

## Compile and run a script

```js
const forge = new GF.ScriptForge({hostVersion: "my-app-v1"});
const program = forge.compile("reward", `
  Gold = Gold + 1;
  let bonus = yield("Choose a bonus");
  Gold = Gold + bonus;
  return Gold;
`);
await program.prepare();
const execution = program.start(); // yielded, Gold was incremented once
const checkpoint = execution.checkpoint();
const restored = program.restore(checkpoint);
restored.resume(5);
```

Compile once, then create independent executions. The generic source dialect
supports local declarations, assignments, functions, lexical scopes, recursion,
conditionals, loops, arrays/records, member access, host functions, actions,
availability checks, player decisions and generic yields. Applications can also
compile their own tagged GF grammar into the same runtime.

Locals occupy inexpensive lexical slots. Execution uses explicit instruction
pointers, operand stacks and call frames, so a suspended nested/recursive
function can be restored without depending on a live JavaScript call stack.
Code is shared across executions and can run against a new SF environment with
the same explicit host version.

`prepare()` computes a reusable SHA-256 identity for portable checkpoints. It
is not required for ordinary transient execution. Checkpoints reject different
programs/host versions and malformed continuations before applying them. RF's
value-graph codec preserves shared references, cycles, undefined values and
supported exact numeric values. Native JavaScript functions and host objects
are recreated by the application, not serialized as executable source.

## Use RF transactions and saves

```js
const manager = new RF.SnapshotManager();
const group = manager.createGroup("game");
const run = program.createExecution();
group.track("gold", gold);
group.track("script", run);
run.start();
const payload = RF.SnapshotCodec.encode(manager.captureAll());
// Reconstruct the same variable/program registrations before a fresh restore.
manager.restore(RF.SnapshotCodec.decode(payload, manager), {clean: true});
```

Script state and RF variable changes participate in the same transaction.
Failed segments and outer transaction rollback restore both effects and
continuation state. Snapshot helpers persist the continuation itself; GF/SF do
not create another save engine. An ordinary checkpoint resumes after its saved
prefix. External I/O still needs RF's durable action/receipt facilities and an
appropriate idempotency contract for crash recovery.

Host actions are RF Commands. Triggers subscribe to RF Actions; automatic
trigger scripts complete synchronously. RF owns timers, long-running jobs and
durable effects. There is no additional scheduler or background polling loop.
JavaScript extensions remain unrestricted, with replaceable public classes.

See [ScriptForge](docs/scripts.md) and CDF's `GameScripts` integration for gameplay
requirements, effects, commands, events, replay and native saved continuations.

## Verification and performance

Run these commands from the source checkout with development dependencies installed:

```sh
npm test
npm run test:types
npm run test:browser
node build.js --check
```

The suite retains executable-output fixtures from the authoritative source,
adds focused grammar/runtime/checkpoint regressions, compiles real TypeScript
consumers, and exercises the packaged browser build at desktop/mobile sizes.
CI also checks that committed distribution bytes match a clean build.

Benchmark comparison is reproducible against the pinned original checkout.
See [reconstruction report](docs/reconstruction-report.md) for measured results,
baseline provenance, tested revisions, tradeoffs and limitations. The benchmark
harness verifies original file blob hashes before running them; the original
engine is never a production dependency. Timing comparisons are evidence,
not flaky CI pass/fail thresholds.

## Gameplay foundation dependency update (1.0.1, experimental)

This distribution retains the accepted optimized grammar compiler and ScriptForge VM and pins ReactionForge 0.5.0 at source `28b77510de7f382f0998210e59be72ddda8e4f2c`, bundle SHA-256 `b7b39e72e5b6bbab8973e1768ed3b439d70940d5bd1c57733653c0b85fd5407c`. The 108 Node tests, declaration consumers, packaged browser workshop and reproducible distribution gate validate the shared dependency. Player automation composition is implemented by CDF.Game.GameAutomation using this existing ScriptForge execution path. No parser or VM is duplicated in CDF.

## Shared UI dependency refresh (1.0.2, experimental)

This packaging revision selects the exact ReactionForge 0.6.0 dependency recorded
in `reaction-forge.json`. It preserves the GrammarForge compiler and ScriptForge
runtime source from 1.0.1, including the existing program identity and checkpoint
contracts. The regenerated distribution has its own 1.0.2 identity and manifest;
published 1.0.1 assets remain unchanged.

The declaration archive includes every vendored RF declaration referenced by the
aggregate entry point. Browser consumers still load RF once before GrammarForge,
and CDF consumers must select that same exact RF version, revision and digest.

Local verification passes all 108 Node tests, the public TypeScript consumer and
the browser workshop at desktop/mobile sizes. All four distribution artifacts
reproduce byte for byte, and the existing TypeScript consumer also passes using
only declarations extracted from the types ZIP. See the
[verification record](docs/verification/dependency-refresh-1.0.2/local-validation.json).
