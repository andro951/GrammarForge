declare namespace GrammarForge {
  class GrammarError extends SyntaxError {
    constructor(message: string, source?: string, start?: number, end?: number, details?: Record<string, unknown>);
    readonly sourceStart: number;
    readonly sourceEnd: number;
    readonly start: number;
    readonly end: number;
    readonly line: number;
    readonly column: number;
    readonly expected?: readonly string[];
    readonly found?: string | null;
  }
  class TokenDefinition {
    constructor(type: string, regex: RegExp, tag?: string | null);
    readonly type: string;
    readonly regex: RegExp;
    readonly tag: string | null;
  }
  interface TokenNode<T = unknown> {
    readonly kind: 'token';
    readonly type: string;
    readonly id: number;
    readonly tag: string | null;
    readonly value: T;
    readonly raw: string;
    readonly start: number;
    readonly end: number;
    toJSON(): object;
  }
  interface TokenInput {
    readonly type: string;
    readonly raw: string;
    readonly start: number;
    readonly end: number;
    readonly id?: number;
  }
  type SyntaxValue = RuleNode | TokenNode | SyntaxValue[] | null;
  type CaptureRole = string | null | readonly CaptureRole[] | {readonly optional: CaptureRole} | {readonly repeat: CaptureRole};
  interface RuleNode {
    readonly kind: 'rule';
    readonly rule: string;
    readonly ruleTag: string | null;
    readonly tag: string | null;
    readonly metadata: readonly string[];
    readonly alternative: number;
    readonly expression: string;
    readonly roles: readonly CaptureRole[];
    readonly children: readonly SyntaxValue[];
    readonly start: number;
    readonly end: number;
    toJSON(): object;
  }
  interface ParseMetrics {
    tokens: number;
    ruleCalls: number;
    memoHits: number;
    memoEntries: number;
    alternatives: number;
    nodes: number;
    maxDepth: number;
  }
  interface ParseOptions {
    startRule?: string;
    /** Keep full aliases when false; otherwise retain semantic tags and selected transforms. */
    compact?: boolean;
    /** Selective caching only for overlapping FIRST sets; caches live for one parse. */
    memoize?: boolean | 'selective';
    maxDepth?: number;
    metrics?: Partial<ParseMetrics>;
    numeric?: 'number' | 'fraction' | 'bigNumber' | NumericTokenParser;
  }
  type TokenParser = (token: TokenNode<string>) => unknown;
  type NumericTokenParser = (raw: string, tag: 'int' | 'float') => unknown;
  type GrammarTransform<C = unknown> = (children: unknown[], node: RuleNode, context: C) => unknown;
  interface GrammarOptions extends ParseOptions {
    tokens?: readonly TokenDefinition[];
    functions?: readonly RuleFunctionDefinition[];
    transforms?: Record<string, GrammarTransform> | Map<string, GrammarTransform>;
    parseTokens?: Iterable<readonly [string, TokenParser]>;
    defaults?: boolean;
    keepLiterals?: boolean;
    allowFunctionRecursion?: boolean;
  }
  class Lexer {
    constructor(definitions?: readonly TokenDefinition[], options?: GrammarOptions);
    readonly tokenDefinitions: readonly TokenDefinition[];
    tokenize(source: string): TokenNode<string>[];
    setParseTokenFunction(type: string, fn: TokenParser): this;
    convert(token: TokenNode<string>, source: string, numeric?: 'number' | 'fraction' | 'bigNumber' | NumericTokenParser): TokenNode;
  }
  interface ExecutionNode {
    readonly empty?: boolean;
    exec(): unknown;
  }
  type RuleFunctionArguments = ExecutionNode | RuleFunctionArguments[];
  class RuleFunctionDefinition {
    constructor(ruleName: string, expressionString: string, func: (children: any) => unknown);
    readonly ruleName: string;
    readonly expressionString: string;
    readonly func: (children: any) => unknown;
  }
  class Grammar {
    constructor(source: string, options?: GrammarOptions);
    constructor(source: string, functions: readonly RuleFunctionDefinition[], tokens?: readonly TokenDefinition[]);
    readonly source: string;
    readonly grammar: string;
    readonly lexer: Lexer;
    readonly functions: readonly RuleFunctionDefinition[];
    allowFunctionRecursion: boolean;
    tokenize(source: string): TokenNode<string>[];
    parse(source: string, options?: ParseOptions): RuleNode;
    parseTokens(tokens: readonly TokenInput[], source: string, options?: ParseOptions): RuleNode;
    transform<C = unknown>(ast: SyntaxValue, handlers?: Record<string, GrammarTransform<C>> | Map<string, GrammarTransform<C>>, context?: C): unknown;
    setParseTokenFunction(type: string, fn: TokenParser): this;
    disableRecursion(): this;
  }
  function compileGrammar(source: string, options?: GrammarOptions): Grammar;
}
