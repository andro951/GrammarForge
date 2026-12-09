declare namespace GrammarForge {
  type ScriptBindings = Readonly<Record<string, unknown>> | ReadonlyMap<string, unknown>;
  type ScriptNumericType = ReactionForge.ExpressionNumericType;
  type ScriptStatus = 'ready' | 'running' | 'waiting' | 'yielded' | 'finished' | 'disposed';
  type NativeScriptFunction = (...args: never[]) => unknown;
  interface ScriptSourceLocation { readonly line: number; readonly column: number; }
  class ScriptError extends Error {
    constructor(message: string, source?: string, position?: number, scriptName?: string, cause?: unknown);
    readonly source: string; readonly position: number; readonly sourceStart: number;
    readonly line: number; readonly column: number; readonly scriptName: string;
    readonly scriptLocation: ScriptSourceLocation;
  }
  class PlayerDecision {
    constructor(player: string, prompt: string, choices: readonly string[]);
    readonly player: string; readonly prompt: string; readonly choices: readonly string[];
  }
  interface ScriptDecision { readonly id: number; readonly prompt: string; readonly choices: readonly string[]; }
  interface ScriptCheckpoint {
    readonly version: 2;
    /** SHA-256 of source, lowered semantics, RF value graphs, compiler contract and explicit host version. */
    readonly program: string;
    readonly state: ReactionForge.PortableValueGraph;
    /** Validated RF graph node indices for continuation-owned runtime records. */
    readonly environments: readonly number[];
    readonly closures: readonly number[];
  }
  interface ScriptMetadata {
    readonly title?: string; readonly description?: string; readonly author?: string;
    readonly version?: string; readonly triggers?: readonly string[]; readonly maxExecutionTime?: number;
  }
  interface ScriptActionContext<C = unknown> {
    readonly host: C;
    readonly execution: ScriptExecution<unknown, C> | null;
    readonly program: ScriptProgram<unknown, C> | null;
    readonly forge: ScriptForge<C>;
  }
  interface ScriptActionParameter { readonly name: string; readonly optional?: boolean; readonly description?: string; }
  interface ScriptActionDefinition<C = unknown, A extends readonly unknown[] = readonly unknown[], R = unknown> {
    execute(args: A, context: ScriptActionContext<C>): R;
    available?(args: A, context: ScriptActionContext<C>): boolean;
    parameters?: readonly ScriptActionParameter[];
    /** Ordinary effect actions discard callback results unless explicitly enabled. */
    returnsValue?: boolean;
    description?: string;
  }
  interface ScriptCommandBinding<C, Context, Input, Plan, Result> {
    readonly command: ReactionForge.Command<Context, Input, Plan, Result>;
    /** Synchronous read-only adaptation; the command owns all admission checks. */
    arguments?(args: readonly unknown[], context: ScriptActionContext<C>): Input;
    context?(context: ScriptActionContext<C>): Context;
    parameters?: readonly ScriptActionParameter[];
    returnsValue?: boolean;
  }
  interface ScriptForgeOptions<C = unknown> {
    globals?: ReactionForge.GlobalVariableRegistry;
    functions?: Record<string, NativeScriptFunction> | ReadonlyMap<string, NativeScriptFunction>;
    hostVersion?: string; context?: C; instructionLimit?: number; maxCallDepth?: number; grammar?: Grammar;
  }
  interface ScriptCompileOptions {
    parameters?: readonly string[]; numericType?: ScriptNumericType; hostVersion?: string;
    grammar?: Grammar; portable?: boolean; allowRecursion?: boolean; allowShadowing?: boolean;
    operators?: Record<string, NativeScriptFunction> | ReadonlyMap<string, NativeScriptFunction>;
  }
  interface ScriptExecutionOptions<C = unknown> {
    forge?: ScriptForge<C>; context?: C; instructionLimit?: number; maxCallDepth?: number;
    maxExecutionTime?: number; now?: () => number; trigger?: string | null;
    /** Borrow host references for synchronous/transient work; disables portable checkpoints. */
    borrowInputs?: boolean;
    /** Retained runs participate in rollback/replay; transient runs must finish synchronously. */
    lifetime?: 'retained' | 'transient';
    /** Defaults to true for start/createExecution, false for run unless now is supplied. */
    measureTime?: boolean;
    /** Transient-only output suppression. Retained continuations always preserve output. */
    captureOutput?: boolean;
  }
  interface ScriptInstruction {
    readonly op: number; readonly position: number; readonly stack: number; readonly layout: number;
    readonly [operand: string]: unknown;
  }
  interface ScriptFunctionPlan {
    readonly id: number; readonly name: string; readonly parameters: readonly string[];
    readonly root: number; readonly code: readonly ScriptInstruction[];
  }
  interface ScriptLayout {
    readonly id: number; readonly parent: number | null; readonly kind: 'block' | 'function' | 'loop';
    readonly names: readonly string[]; readonly iterator: number | null;
  }
  class ScriptProgram<T = unknown, C = unknown> {
    private constructor();
    readonly forge: ScriptForge<C>; readonly name: string; readonly key: string; readonly source: string;
    readonly parameters: readonly string[]; readonly numericType: ScriptNumericType; readonly hostVersion: string;
    readonly portable: boolean; readonly allowRecursion: boolean; readonly metadata: ScriptMetadata;
    readonly functions: readonly ScriptFunctionPlan[]; readonly layouts: readonly ScriptLayout[];
    readonly fragments: readonly ScriptFunctionPlan[]; readonly literals: readonly unknown[];
    readonly hasEffects: boolean; readonly hasCustom: boolean;
    readonly id: string | null;
    /** Computes the reusable portable identity. Execution itself does not require awaiting this. */
    prepare(): Promise<this>;
    createExecution(options?: ScriptExecutionOptions<C>): ScriptExecution<T, C>;
    start(bindings?: ScriptBindings, options?: ScriptExecutionOptions<C>): ScriptExecution<T, C>;
    /** Temporary synchronous execution. Journals gameplay changes, releases interpreter state. */
    run(bindings?: ScriptBindings, options?: Omit<ScriptExecutionOptions<C>, 'lifetime'>): T | undefined;
    restore(checkpoint: ScriptCheckpoint | string, options?: ScriptExecutionOptions<C>): ScriptExecution<T, C>;
    load(checkpoint: ScriptCheckpoint | string, options?: ScriptExecutionOptions<C>): ScriptExecution<T, C>;
  }
  class ScriptExecution<T = unknown, C = unknown> implements ReactionForge.SnapshotSource {
    constructor(program: ScriptProgram<T, C>, options?: ScriptExecutionOptions<C>);
    readonly program: ScriptProgram<T, C>; readonly forge: ScriptForge<C>; readonly context: C;
    readonly lifetime: 'retained' | 'transient';
    readonly status: ScriptStatus; readonly result: T | undefined; readonly output: readonly unknown[];
    readonly instructionsExecuted: number; readonly workTime: number; readonly error: unknown;
    readonly yielded: unknown;
    start(bindings?: ScriptBindings): this;
    getDecision(player: string): ScriptDecision | null;
    answer(player: string, id: number, choice: string): this;
    resume(value?: unknown): this;
    checkpoint(): ScriptCheckpoint;
    save(): string;
    restore(checkpoint: ScriptCheckpoint | string): this;
    readonly snapshotSources: readonly ReactionForge.IntegerVariable[];
    createSnapshotHelper(id: string): ReactionForge.SnapshotHelper;
    dispose(): void;
  }
  interface ScriptEvent {
    subscribe(callback: (bindings?: ScriptBindings) => void): () => unknown;
    call(bindings?: ScriptBindings): void;
    dispose?(): void;
  }
  interface ScriptTriggerOptions {
    event?: ScriptEvent; parameters?: readonly string[]; disallowedActions?: Iterable<string>;
  }
  interface ScriptTrigger<C = unknown> {
    readonly name: string; readonly event: ScriptEvent; readonly parameters: readonly string[];
    readonly disallowedActions: ReadonlySet<string>; readonly scripts: ReadonlyMap<string, ScriptProgram<unknown, C>>;
    fire(bindings?: ScriptBindings): void;
  }
  type ScriptExpression = { readonly position?: number } & (
    { readonly kind: 'literal'; readonly value: unknown } |
    { readonly kind: 'reference'; readonly name: string } |
    { readonly kind: 'unary'; readonly operation: string; readonly child: ScriptExpression } |
    { readonly kind: 'binary'; readonly operation: string; readonly left: ScriptExpression; readonly right: ScriptExpression } |
    { readonly kind: 'conditional'; readonly condition: ScriptExpression; readonly whenTrue: ScriptExpression; readonly whenFalse: ScriptExpression } |
    { readonly kind: 'call'; readonly callee: ScriptExpression; readonly args: readonly ScriptExpression[] } |
    { readonly kind: 'member'; readonly object: ScriptExpression; readonly property: string | ScriptExpression; readonly computed: boolean } |
    { readonly kind: 'array'; readonly elements: readonly ScriptExpression[] } |
    { readonly kind: 'object'; readonly entries: readonly { readonly key: string; readonly value: ScriptExpression }[] } |
    { readonly kind: 'action'; readonly name: string; readonly args: readonly ScriptExpression[]; readonly available?: boolean } |
    { readonly kind: 'yield'; readonly value: ScriptExpression } |
    { readonly kind: 'update'; readonly name: string; readonly operation: '+' | '-'; readonly prefix: boolean }
  );
  type ScriptStatement = { readonly position?: number } & (
    { readonly kind: 'list'; readonly statements: readonly ScriptStatement[] } |
    { readonly kind: 'block'; readonly body: ScriptStatement } |
    { readonly kind: 'declare'; readonly name: string; readonly value: ScriptExpression } |
    { readonly kind: 'assign'; readonly name: string; readonly value: ScriptExpression; readonly declare?: boolean } |
    { readonly kind: 'expression' | 'print' | 'return'; readonly value: ScriptExpression } |
    { readonly kind: 'if'; readonly condition: ScriptExpression; readonly then: ScriptStatement; readonly otherwise?: ScriptStatement | null } |
    { readonly kind: 'while'; readonly condition: ScriptExpression; readonly body: ScriptStatement } |
    { readonly kind: 'foreach'; readonly name: string; readonly iterable: ScriptExpression; readonly body: ScriptStatement } |
    { readonly kind: 'break' | 'continue' } |
    { readonly kind: 'function'; readonly name: string; readonly parameters: readonly string[]; readonly body: ScriptStatement }
  );
  type ScriptIRCompileOptions = ScriptCompileOptions & ({ identity: string; source?: string } | { identity?: string; source: string });
  interface ScriptTaggedCompileOptions extends ScriptCompileOptions { grammar: Grammar; source?: string; }
  class ScriptForge<C = unknown> {
    constructor(options?: ScriptForgeOptions<C>);
    constructor(grammar: Grammar, options?: ScriptForgeOptions<C>);
    readonly globals: ReactionForge.GlobalVariableRegistry; readonly hostVersion: string; readonly context: C;
    readonly functions: Map<string, NativeScriptFunction>;
    readonly scripts: ReadonlyMap<string, ScriptProgram<unknown, C>>;
    defineFunction<A extends unknown[], R>(name: string, callback: (...args: A) => R): () => unknown;
    defineAction<A extends readonly unknown[], R>(name: string, definition: ScriptActionDefinition<C, A, R>): ReactionForge.Command<ScriptActionContext<C>, A, A, R>;
    defineAction<A, P, R>(name: string, command: ReactionForge.Command<ScriptActionContext<C>, A, P, R>): ReactionForge.Command<ScriptActionContext<C>, A, P, R>;
    defineAction<Context, Input, Plan, Result>(name: string, binding: ScriptCommandBinding<C, Context, Input, Plan, Result>): ReactionForge.Command<Context, Input, Plan, Result>;
    defineScriptAction(name: string, action: (args: readonly unknown[], context: ScriptActionContext<C>) => unknown, available?: (args: readonly unknown[]) => boolean, description?: string, parameters?: readonly ScriptActionParameter[] | null): ReactionForge.Command;
    actionAvailable(name: string, args?: readonly unknown[], execution?: ScriptExecution<unknown, C> | null): boolean;
    scriptActionAvailable(name: string, args?: readonly unknown[]): boolean;
    runAction(name: string, args?: readonly unknown[], execution?: ScriptExecution<unknown, C> | null): unknown;
    runScriptAction(name: string, args?: readonly unknown[]): unknown;
    defineGetter<T>(name: string, getter: () => T, options?: { type?: ReactionForge.TypeDescriptor }): ReactionForge.DependentVariable<T>;
    compile<T = unknown>(name: string, source: string, options?: ScriptCompileOptions): ScriptProgram<T, C>;
    compileIR<T = unknown>(name: string, body: ScriptStatement, options: ScriptIRCompileOptions): ScriptProgram<T, C>;
    compileTagged<T = unknown>(name: string, ast: SyntaxValue, options: ScriptTaggedCompileOptions): ScriptProgram<T, C>;
    register<T>(program: ScriptProgram<T, C>, options?: { triggers?: readonly string[] }): ScriptProgram<T, C>;
    unregister(name: string): boolean;
    defineTrigger(name: string, options?: ScriptTriggerOptions): ScriptTrigger<C>;
    dispose(): void;
  }
  interface GrammarCompileOptions extends ScriptCompileOptions {
    name?: string; source?: string; forge?: ScriptForge; globals?: ReactionForge.GlobalVariableRegistry;
    functions?: Record<string, NativeScriptFunction>; context?: unknown;
  }
  interface Grammar {
    compile<T = unknown>(sourceOrAst: string | SyntaxValue, options?: GrammarCompileOptions): ScriptProgram<T>;
    exec(sourceOrAst: string | SyntaxValue, bindings?: ScriptBindings, options?: GrammarCompileOptions): unknown;
    readonly lastExecution?: ScriptExecution;
    /** Affects subsequently compiled plans. Bump hostVersion for portable semantic changes. */
    replaceOpFunction<A extends unknown[], R>(tag: string, callback: (...args: A) => R): this;
  }
  function compileScript<T = unknown, C = unknown>(source: string, options?: ScriptCompileOptions & ScriptForgeOptions<C> & { name?: string; forge?: ScriptForge<C> }): ScriptProgram<T, C>;
  function compileTaggedAst<T = unknown>(ast: SyntaxValue, options: ScriptTaggedCompileOptions & { name?: string; forge?: ScriptForge }): ScriptProgram<T>;
}
