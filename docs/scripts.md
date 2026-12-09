# ScriptForge

ScriptForge compiles source or a tagged GrammarForge tree into a reusable instruction plan. Each execution owns its local slots, operand stacks, call frames, output, and suspension state. ReactionForge supplies globals, expression operations, numeric domains, transactions, snapshots, commands, and durable actions.

The examples below use `GF` for `GrammarForge` and `RF` for `GF.reactionForge`. In a source checkout, Node can load them with `const GF = require('./'); const RF = GF.reactionForge;`. In a browser, load the pinned RF distribution before `dist/grammarForge.js`. Examples containing `await` belong in an async function or a module.

## Compile once and start independent executions

```js
const globals = new RF.GlobalVariableRegistry('game');
const gold = new RF.NumberVariable('game.gold', 10);
globals.register('Gold', gold);

const forge = new GF.ScriptForge({globals, hostVersion: 'game-rules-v1'});
const reward = forge.compile('reward', `
  Gold = Gold + amount;
  print(Gold);
  return Gold;
`, {parameters: ['amount']});

const first = reward.start({amount: 3});
first.status; // 'finished'
first.result; // 13
first.output; // [13]

const second = reward.start({amount: 2});
second.result; // 15
```

`ScriptForge` is a host environment. It holds the chosen global registry, native function bindings, action definitions, trigger subscriptions, and an optional application `context`. The default registry is `RF.Globals`. Use one registry consistently across an application's equations, scripts, and CDF adapters.

`forge.compile(name, source, options)` returns an immutable `ScriptProgram`; it does not execute or register it. Invalid syntax, unresolved local reads, invalid action usage, and unsupported tags throw a diagnostic immediately. Compilation does not create a disabled placeholder script. `program.start(bindings, options)` creates a new `ScriptExecution` and runs synchronously until completion or suspension. `program.createExecution(options)` instead returns a `ready` execution whose `start(bindings)` can be called later.

Parameters are explicit, distinct lowercase names. Start bindings can be an ordinary data record or a Map, and their keys must match the declared parameters exactly. Ordinary portable input data is copied through RF's value-graph facilities so independent executions do not share mutable caller data accidentally. Supported aliases and cycles within those inputs are preserved.

Useful compilation options are `parameters`, `numericType`, `grammar`, `hostVersion`, `portable`, `allowRecursion`, and `allowShadowing`. Programs compiled directly through `ScriptForge` default to portable execution with recursion enabled and shadowing disabled. Execution options can select another compatible `forge`, an application `context`, instruction/call/time limits, a profiling clock, or borrowed host inputs. The immutable plan is shared; these per-run choices do not rewrite it.

### Temporary and retained execution

Use `program.run(bindings, options)` for a calculation or synchronous effect whose interpreter state is no longer needed after the call:

```js
const amount = reward.run({amount: 2});
// Returns 17 and releases the temporary interpreter state.

const receipt = RF.transaction(() => reward.run({amount: 1}));
receipt.journal.undo(); // Reverts the RF gold change.
```

Both entry points use the same compiled instructions and VM. Their ownership contracts differ:

| Entry point | Interpreter lifetime | Output and time diagnostics | Suspension and persistence |
| --- | --- | --- | --- |
| `program.run()` | Temporary; returns the result and disposes its execution | Output collection and wall-clock measurement disabled by default | Must finish synchronously; rejects a yield or decision inside the segment's rollback boundary |
| `program.start()` or `createExecution()` | Retained until the host releases or disposes it; continuation participates in an enclosing RF journal | Output retained; wall-clock measurement enabled by default | Supports yield, decisions, checkpoint/restore and RF snapshot tracking |

`run` keeps RF command admission, gameplay transactions, nested savepoints, dependency discovery, and instruction/call/time limits. Its temporary continuation is not added to gameplay undo history. This prevents a journal from retaining a completed interpreter that the caller intended to discard. A script invoked as an RF calculation can read dependencies, while RF's calculation guard rejects authoritative writes. Set `measureTime: true` or supply `now` to collect time diagnostics; a finite `maxExecutionTime` always enables clock checks. The low-level `{lifetime: 'transient'}` execution option exposes the same synchronous contract when an adapter needs an execution handle during the call.

Input ownership is independent of execution lifetime. `run` and `start` both copy ordinary input graphs by default. Deliberately pass `{borrowInputs: true}` for arbitrary host objects or in-place host mutation; that execution cannot checkpoint. The application `context` is the configured borrowed host context and is not serialized as part of a continuation.

Retained portable execution owns its mutable state. Reading `yielded`, `result`, or `output` produces a detached graph; aliases within one returned graph remain aliases. Native functions, action callbacks, getters, and custom operators can modify their received values synchronously. At a committed segment boundary, state that crossed such a host boundary is detached once so a callback retaining an argument cannot later modify the saved continuation. Checkpoint capture is also detached. The explicit borrowed-input and nonportable modes retain their host ownership contract.

Portable authored IR literals are copied and frozen when compiled. Each execution lazily owns one literal graph, including shared references and cycles, even across custom callback fragments. A closure returned by a temporary or retained execution can be supplied to another execution of the same program; its captured slots are copied and retain initialized/uninitialized distinctions. A closure from another compiled program is rejected instead of being reinterpreted under unrelated function IDs. The JavaScript callback implementations themselves remain host-owned behavior governed by `hostVersion`.

### Names and scopes

Identifiers beginning with an uppercase letter resolve through the authoritative RF global registry. `Gold` reads the currently registered variable, and `Gold = value` writes that variable. Replacement, removal, and re-registration affect existing compiled programs; the program does not retain an obsolete variable or copy the registry on every run. Register globals before an execution needs them.

Lowercase names identify parameters, lexical locals, and native functions. Local declarations, function parameters, and loop variables cannot begin uppercase. Names are case-sensitive and must begin with a letter; an underscore or dollar sign can occur after the first letter. Blocks and functions have lexical scopes. The default rejects shadowing of an enclosing local; compile with `{allowShadowing: true}` when a language deliberately permits it.

Functions capture their lexical environment, support recursive and mutually recursive calls, and can return closures. Calls must supply the declared number of arguments. `{allowRecursion: false}` rejects a recursive call at execution time. Nested calls use explicit frames, so tagged script functions can suspend inside recursion and resume in a fresh execution.

## Default source dialect

The supplied dialect is a generic convenience grammar. An application can supply another `Grammar` with the same semantic roles and tags.

| Construct | Example and behavior |
| --- | --- |
| Declaration | `let amount = 2;` or `let amount;`. An omitted initializer yields `null`. `var` and `const` are grammar aliases for the same local declaration; `const` does not introduce a separate immutability rule. |
| Assignment and updates | `amount = amount + 1;`, `amount++`, `--amount`, and corresponding registered global writes. |
| Block | `{ ... }` or `begin ... end`; `do` is an alias for `begin`. |
| Condition | `if (amount > 0) { ... } else { ... }`. Parentheses and the optional `then` keyword also have grammar variants. |
| Loops | `while (amount > 0) { ... }` and `foreach (item in values) { ... }`, with `break` and `continue`. `for`/`of` are aliases for `foreach`/`in`; a colon can also separate the variable and iterable. |
| Function | `function add(a, b) { return a + b; }`; `fn` and the original `add(a, b) { ... }` declaration form are also accepted. |
| Output | `print(value);` appends a value to the execution's output array. It does not write to a global console. `print();` appends an empty string. |
| Return | `return value;` finishes the current function. A bare return, or reaching its end, returns `undefined`. |
| Collections | `[1, 2, 3]`, `{name: "Ada", count: 2}`, `values[0]`, and `record.name`. Member calls retain their receiver. |
| Suspension | `yield(value)` or `@Decide(player, prompt, choices)` returns the supplied resume value or selected choice when execution continues. |
| Host action | `@Spend(3)` invokes a registered action; `@Spend?(3)` and `@Spend available(3)` query availability. |

Semicolons are optional where the grammar can identify the next statement. Comments use `#`, `//`, or `/* ... */`. String tokens preserve the original quote-stripping semantics; this is not a JavaScript escape decoder. An authored grammar can install its own token converter when escape processing is needed.

Arithmetic and comparison use RF's operators: `+`, `-`, `*`, `/`, `%`, `^` (also `**`), `==`, `!=`, `<`, `<=`, `>`, and `>=`, together with unary `+`, `-`, and `!`. Power is right-associative, and `-2^2` evaluates as `-(2^2)`. Logical `&&` and `||` short-circuit and return the selected operand, using RF truthiness. The conditional operator `condition ? yes : no` evaluates only the selected branch. Arrays and records are values; arbitrary host mutation remains subject to the application's ownership rules.

Portable `foreach` execution requires an array, which supplies a serializable iterator position. A non-portable program can iterate native JavaScript iterables. Synchronous host objects and iterators can be passed with `{borrowInputs: true}` on the execution; that execution cannot create portable checkpoints.

### Exact numeric domains

```js
const exact = forge.compile('exact', 'return 0.1 + 0.2;', {
  numericType: 'fraction'
});
exact.start().result.toString(); // '3/10'

const large = forge.compile('large', 'return 9007199254740993 + 1;', {
  numericType: 'fraction'
});
large.start().result.toString(); // '9007199254740994'
```

`numericType` is `number` by default; `fraction` and `bigNumber` select RF's other numeric domains. Source lexemes remain available to the shared literal parser, so exact literals are not rounded through Number first. Fraction/BigFraction arithmetic and large-number arithmetic use RF directly. Fraction operations that require irrational or transcendental results need an explicit approximate conversion; incompatible numeric domains are not silently mixed.

## Native functions, getters, and actions

Native functions have lowercase names. They can be supplied in the forge's `functions` option or added with `defineFunction`; its returned disposer removes that particular binding. RF's expression builtins remain available unless the forge supplies a function of the same name.

```js
const removeLabel = forge.defineFunction('label', value => `Reward: ${value}`);
const labelProgram = forge.compile('label-reward', 'return label(Gold);');
labelProgram.start().result; // 'Reward: 15' after the earlier examples

forge.defineGetter('DoubleGold', () => gold.value * 2, {
  type: RF.VariableType.NUMBER
});
```

`defineGetter` creates an RF dependent variable and registers it under the uppercase name. Its reads participate in ordinary RF dependency discovery. `forge.dispose()` removes registrations owned by the forge and unsubscribes its triggers; it does not remove a later replacement registered under the same name.

Actions use RF Commands and can be checked before execution:

```js
forge.defineAction('Spend', {
  parameters: [{name: 'amount'}],
  available: ([amount]) => amount >= 0 && amount <= gold.value,
  execute: ([amount], {host, execution}) => {
    gold.value -= amount;
  }
});

const spend = forge.compile('spend', `
  if (@Spend?(3)) @Spend(3);
  return Gold;
`);
```

The action context contains `{host, execution, program, forge}`. `host` is the configured application context; the execution and program are available when called from a script. Parameters can have an optional suffix, marked with `{optional: true}`. Unknown actions, invalid argument counts, and using an ordinary effect action as a value are compilation errors. An unavailable action does not execute its effect.

Ordinary action definitions discard callback return values. Set `returnsValue: true` explicitly for an action intended to produce a script value. Passing an existing `RF.Command` to `defineAction` keeps the command as the action implementation and exposes its result. `actionAvailable(name, args)` and `runAction(name, args)` are the host-side equivalents. `defineScriptAction`, `scriptActionAvailable`, and `runScriptAction` retain their compatibility forms.

When a command already exists, adapt its arguments and context directly:

```js
forge.defineAction('Spend', {
  command: spendCommand,
  parameters: [{name: 'amount'}],
  arguments: ([amount]) => ({amount}),
  context: action => action.host,
  returnsValue: true
});
```

This binding executes the existing command once. Its validators, modifiers, preparation, consequences, return value, rollback, and rejection remain authoritative. The adapters run synchronously under RF's read-only calculation guard, so they cannot mutate RF state while mapping inputs. Ordinary execution performs no preliminary availability query; `@Spend?` or `actionAvailable` explicitly requests an inspection. An unavailable command skips its effect and produces `undefined` in the script. A command binding cannot replace command admission through an additional `available` or `execute` callback.

Native functions, grammar callbacks, custom operators, and actions complete synchronously. Returning a Promise from a native function or operator does not suspend the script. Use a script yield or player decision to express a continuation, and use RF's existing durable work facilities for asynchronous effects. JavaScript extensions remain unrestricted; ordinary object mutations and external I/O need their existing host transaction or idempotency contract.

## Yields and player decisions

```js
const question = forge.compile('question', `
  let bonus = yield("Choose a bonus");
  return Gold + bonus;
`);

const run = question.start();
run.status;  // 'yielded'
run.yielded; // 'Choose a bonus'
run.resume(5);
run.status;  // 'finished'
```

`resume(value)` is valid only for a generic yield. The supplied value becomes the yield expression's result. Player decisions use a separate API that checks player identity, decision identity, and available choice IDs:

```js
const choiceProgram = forge.compile('choose', `
  return @Decide("player", "Take the reward?", ["yes", "no"]);
`);
const choiceRun = choiceProgram.start();
const decision = choiceRun.getDecision('player');
// {id: 1, prompt: 'Take the reward?', choices: ['yes', 'no']}
choiceRun.answer('player', decision.id, 'yes');
choiceRun.result; // 'yes'
```

A decision puts the run in `waiting`. `getDecision` returns `null` for another player or a run without an outstanding decision. Wrong players, stale IDs, and unknown choices fail without advancing the continuation. Choice IDs must be distinct nonempty strings. `PlayerDecision` exposes the same validation for host adapters; returning one from an ordinary action does not itself suspend execution.

## Portable checkpoints and fresh environments

```js
await question.prepare();
const paused = question.start();
const saved = paused.save(); // JSON text; checkpoint() returns the data object

const restored = question.restore(saved);
restored.resume(5);
```

`prepare()` computes a reusable SHA-256 identity using Web Crypto. It is required before taking or restoring a portable checkpoint, and is unnecessary for ordinary transient execution. The identity includes the program name, source, authored grammar or IR identity, parameters, numeric domain, compiler contract, selected compilation options, explicit `hostVersion`, and immutable lowered instruction semantics. RF encodes authored values for this identity, preserving distinctions such as `undefined`/`null`, `-0`/`0`, exact numeric atoms, aliases, cycles, and custom tagged token values. Reusing an IR label does not allow different literals or executable instructions to accept each other's checkpoints.

Set `hostVersion` to an application-controlled revision and change it when native callbacks, action semantics, or other host behavior changes without changing the source. The checkpoint does not serialize executable JavaScript or infer a callback version from its function body.

An execution can checkpoint in `ready`, `yielded`, `waiting`, or `finished` state. Capturing an actively running or disposed execution is invalid. `program.restore(checkpointOrText, options)` returns a new execution; `execution.restore(checkpointOrText)` replaces the state of an existing execution after validation. `program.load` is an alias for `restore`.

Checkpoints contain the continuation after its completed prefix: instruction positions, active frames, lexical environments, operand stacks, local closures, iterator positions, output, result, and outstanding suspension. RF's value-graph codec preserves shared references, cycles, undefined values, and supported exact numeric values. The decoder validates the program identity, complete field shapes, frame and scope layouts, stack lengths, return positions, decision data, lifecycle, and configured call-depth limit before applying state. Portable data excludes accessors, hidden or symbolic fields, sparse arrays, native functions, and unsupported runtime objects.

The current checkpoint contract is version 2. It uses RF's existing graph format for compact private continuation tuples plus graph-node indices for environments and closures. Public programs and instruction descriptors remain named immutable records. The previous experimental version 1 checkpoint/compiler contract is intentionally incompatible and rejects before mutation; migrate saved application data through the matching historical runtime when required. There is no heuristic legacy-state admission or second value serializer.

Elapsed wall-clock profiling is deliberately transient. `workTime` accumulates observed active segment time on that execution; waiting contributes no time. A newly restored execution starts its own `workTime` at zero. The saved authority retains the instruction count, not elapsed clock readings, so identical script transitions can produce identical saves and deterministic CDF replay.

Reconstruct the host environment when loading a new application session:

```js
const nextGlobals = new RF.GlobalVariableRegistry('reloaded-game');
nextGlobals.register('Gold', new RF.NumberVariable('game.gold', 20));
const nextForge = new GF.ScriptForge({
  globals: nextGlobals,
  hostVersion: 'game-rules-v1'
});
// Recreate the same functions/actions on nextForge when the program uses them.
const reloaded = question.restore(saved, {forge: nextForge});
reloaded.resume(5);
reloaded.result; // 25
```

A compatible forge can reuse the prepared plan with the same host version. The registry and action/function lookups come from the new execution's forge. In a new process, compile the same program and call `prepare()` again before restoring it. Use the same registrations and stable identities; a changed host version or program rejects the checkpoint.

## Transactions, snapshots, and durable saves

Effectful execution segments use RF transactions. A failed segment rolls back RF values and the continuation together, leaving an earlier committed suspension available for retry. The same continuation participates in an enclosing RF transaction: if the outer transaction rolls back, the script's state and registered effects roll back with it. Native callbacks and other potentially effectful operations retain that transaction boundary. Pure local arithmetic can use the lighter path.

ScriptExecution is an RF snapshot source. Track it beside the state it changes:

```js
await question.prepare();
const snapshots = new RF.SnapshotManager();
const group = snapshots.createGroup('game');
const tracked = question.createExecution();
group.track('gold', gold);
group.track('script', tracked);
tracked.start();

const payload = RF.SnapshotCodec.encode(snapshots.captureAll());
tracked.resume(5);
snapshots.restore(RF.SnapshotCodec.decode(payload, snapshots), {clean: true});
tracked.status; // 'yielded', restored together with gold
```

`createSnapshotHelper(id)` and `snapshotSources` provide the native RF integration. Applications do not need a second script save service or scheduler. Rebuild the same groups, variables, program, and execution registrations before restoring in a fresh process.

Dispose retained executions outside an active transaction or reactive calculation, and release their application/snapshot registrations as part of retirement. Disposal releases frames and snapshot references and closes native iterators once. It invalidates old journals before replay can touch any associated gameplay state. Direct retained progress outside a transaction also invalidates earlier receipts. A stale snapshot helper or a previously prepared restore token cannot resurrect a disposed execution. Disposal finalizes state even when a native iterator reports a cleanup error; the error is then reported to the caller. `forge.dispose()` removes only the registrations and subscriptions it owns; external RF observation handles retain their own disposal lifetime.

A checkpoint resumes after its saved prefix. It does not make an external side effect after the latest durable save safe to repeat after a crash. For durable decisions and effects, use RF's `SnapshotPersistence`, `PersistentActionRunner`, and receipt contracts. The source-checkout example [`examples/durable-script.cjs`](../examples/durable-script.cjs) supplies `registerDurableScript`, a small host adapter:

```js
const {registerDurableScript} = require('./examples/durable-script.cjs');
const persistence = new RF.SnapshotPersistence(snapshots, store);
const runner = new RF.PersistentActionRunner(persistence);

// Prepare a program using @Decide, or yield({player, prompt, choices}).
await durableProgram.prepare();
registerDurableScript(RF, GF, runner, 'quest', durableProgram);
const begun = runner.begin('quest', {}, {id: 'quest-1'});
await begun.ticket.durable;
```

The runner's action record owns the script checkpoint, and the same persistence commit captures the domain state. Re-register definitions and loaded actions, restore the RF snapshot, then resume through the runner's decision receipt. The executable regression reloads a fresh world and verifies that an identical response is deduplicated. Follow-up I/O remains under RF's durable work and application idempotency rules. The helper handles one configured player and validates yielded decision data; applications can author other adapters without changing SF.

## Event triggers and metadata

```js
const tick = forge.defineTrigger('Tick', {parameters: ['duration']});
const production = forge.compile('production', 'Gold = Gold + duration;', {
  parameters: ['duration']
});
forge.register(production, {triggers: ['Tick']});
tick.fire({duration: 2});
```

Triggers subscribe to RF Action events. Pass an existing event with `{event}` or let the forge create and own one. Trigger bindings must match its declared parameters. `disallowedActions` constrains action use during that trigger, including actions defined later. All automatically triggered programs must finish synchronously; suspension fails and rolls back the trigger transaction. Own a resumable execution explicitly when a quest or workflow needs to wait.

`forge.register(program)` uses the program's metadata triggers or `['Manual']`. Registration is explicit and names must be unique. `unregister(name)` removes a program from the forge and trigger lists. `Manual` records a manually started program without subscribing it to another event.

An optional metadata header ends with a line of three or more hyphens:

```text
Title: Gather reward
Description: A reusable authored script.
Triggers: Manual
MaxExecutionTime: 100
---
return Gold;
```

Supported labels are `Title`, `Description`, `Author`, `Version`, `Triggers`, and `MaxExecutionTime`; labels are case-insensitive. Descriptions can span lines. A header requires `Triggers`, duplicate or unknown labels fail, and `Manual` cannot be combined with automatic triggers. `MaxExecutionTime` is a positive millisecond budget of at most 10,000 in metadata. Without a header, the default trigger metadata is `Manual`.

## Authored grammars and extension callbacks

The generic grammar remains independent of the default source dialect. Give variable rules the `var` role, expressions `exp`, statements `stmt`, and scopes `block`. Alternative tags supply execution meaning. Compiled role projections preserve grouping through optional and repeated terms, allowing a dialect to change operand order:

```js
const grammar = new GF.Grammar(String.raw`
  program : stmt*
  stmt {stmt} : expression INTO variable {assign no_declare}
    | SAY expression {print}
    | RETURN expression {return}
  expression {exp} : INT | variable {get}
  variable {var} : NAME
  INTO : /into/
  SAY : /say/
  RETURN : /return/
  INT : /[0-9]+/ (int)
  NAME : /[a-z][a-z0-9_]*/ (KEEP)
`);
const authored = grammar.compile('7 into score say score return score');
const authoredRun = authored.start();
authoredRun.output; // [7]
authoredRun.result; // 7
```

Supported statement tags include `declare`, `assign`, `print`, `return`, `if`, `while`, `foreach`, `break`, `continue`, and `func_declare`. Expression tags include `get`, `par`, `func_call`, `ternary`, arrays/objects, actions/availability, yields, member/index access, updates, and operator tags. The role projection locates the semantic operands; significant grouping still determines operator lists and associativity. See [grammar authoring](grammars.md) for the syntax and AST contract.

`grammar.compile(sourceOrAst, options)` uses the same instruction compiler and VM. Its default is `{portable: false}` for compatibility with arbitrary grammar callbacks and host values. Select `portable: true`, provide a stable host version, and call `prepare()` when the authored language needs checkpoints. `grammar.exec(sourceOrAst, bindings, options)` runs synchronously and returns the final result; it exposes the completed run through `grammar.lastExecution` and rejects a suspension. `GF.compileTaggedAst(ast, {grammar, source, ...options})` is the direct helper, and a `ScriptForge` can accept `{grammar}` or the compatibility constructor `(grammar, options)`.

Execution callbacks use `RuleFunctionDefinition`, independently of post-parse `grammar.transform` handlers:

```js
const words = new GF.Grammar(String.raw`
  program : stmt
  stmt {stmt} : RETURN word {return}
  word {exp} : NAME
  RETURN : /return/
  NAME : /[a-z]+/ (KEEP)
`, {
  functions: [new GF.RuleFunctionDefinition('word', 'NAME', node => {
    return node.exec().toUpperCase();
  })]
});
words.exec('return hello'); // 'HELLO'
```

A callback receives the significant child handle, or an array when several children are present. Repeated/grouped children preserve their arrays. Handles expose parsed value/raw text, rule/tag metadata, spans, and `.exec()` bound to that run's lexical environment. A missing optional child is an `{empty: true}` handle whose `.exec()` returns `undefined`. Selected callback nodes survive compact parsing. A native callback cannot suspend its JavaScript stack; put resumable logic in tagged script functions.

`grammar.replaceOpFunction(tag, callback)` replaces an operator for subsequently compiled plans. Binary tags include `+`, `-`, `*`, `/`, `%`, comparisons, and logical operators; unary signs use `+#` and `-#`. Existing plans retain the callback selected when they were compiled. Default instructions call RF's operators. Overridden binary callbacks receive both evaluated operands, so a custom logical operator does not inherit the default short-circuit behavior. Change `hostVersion` and recompile when replacing semantics used by portable programs.

A `RuleFunctionDefinition` on an operator rule can also select an operator tag at runtime. For example, a callback on `op_add`/`ADD` can return `'-'`. The original callback evaluation order is retained: a unary selector runs before its operand; a binary selector runs after both operands. A custom logical selector therefore receives the eager operand evaluation of that extension contract. The selected operation uses RF's operators or the compiled per-grammar override, and callback effects remain inside the script transaction.

For applications that already own structured syntax, `forge.compileIR(name, body, options)` accepts the public `ScriptStatement`/`ScriptExpression` shapes. RF's expression AST can be embedded in those statements. IR compilation requires stable `source` text or an explicit `identity`; keep that identity synchronized with the authored IR. `GF.compileScript(source, options)` provides a convenience wrapper for ordinary source compilation. Public declaration types are in [`types/script-forge.d.ts`](../types/script-forge.d.ts).

## Limits, diagnostics, and verification

The forge defaults to an instruction limit of 100,000 per uninterrupted segment and a maximum call depth of 256. Configure these on the forge or individual execution. A millisecond budget can be supplied through metadata or execution options, with an injectable `now` clock. Budgets are checked around synchronous work; native JavaScript cannot be interrupted in the middle of a call. Exceeding a budget rolls back the segment's RF effects and continuation.

`ScriptError` includes the program name, source, zero-based position/`sourceStart`, one-based line and column, and an underlying cause where available. Grammar parsing errors retain `GrammarError` source offsets. CRLF metadata offsets are preserved. Runtime failures throw and remain available as `execution.error`; the last committed lifecycle state is retained. `instructionsExecuted`, `workTime`, `output`, `result`, and `status` expose useful run diagnostics.

The retained suite checks all 26 original ZonScript output fixtures, the original draw/decision checkpoint scenario across a fresh host, malformed checkpoint/data guards, trigger/getter behavior, action availability and return contracts, and deterministic continuation saves. The broader grammar suite preserves 124 executable outputs, including non-arithmetic CADL callbacks. Focused runtime coverage adds recursive suspensions, closure aliases, exact numeric values, transaction rollback, snapshots, host rebinding, and durable-response deduplication. These fixtures are test/example data; application behavior is not embedded in the production runtime. Benchmark methodology and measured tradeoffs are in the [reconstruction report](reconstruction-report.md).
