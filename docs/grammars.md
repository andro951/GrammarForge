# GrammarForge grammars

`GrammarForge.Grammar` compiles a grammar once and can parse any number of independent inputs. Grammars, tokens, ASTs and parse cursors are ordinary data; they create no reactive nodes. The executable script layer consumes the same tagged AST and RF's arithmetic and expression operations.

```js
const grammar = new GrammarForge.Grammar(String.raw`
root : INT...<SEMI>
INT : /[0-9]+/ (int)
SEMI : /;/
`);
const ast = grammar.parse('1;2;3');
grammar.transform(ast); // [1, 2, 3]
```

## Grammar syntax

The first rule is the default start rule. `parse(source, {startRule: 'other'})` selects a different rule. Lowercase rule names refer to nonterminals; uppercase token names refer to regular expressions. Definitions accept `:`, `:=` and `::=`. Alternatives use `|`; groups use parentheses. `?`, `*`, `+` and `...` mean optional, zero or more, one or more, and zero or more comma-separated terms. `...<SEMI>` supplies a custom delimiter; its delimiter can itself be a parenthesized sequence. Nested optionals remain supported. A trailing delimiter is rejected unless the grammar explicitly accepts one.

Quoted literal terms such as `"hello"` and `"("` create implicit literal tokens after explicit token definitions. Explicit token priority remains authoritative. Empty quoted literals are rejected. Unquoted ordinary symbols retain their previous meaning. `#`, `//` and `/* ... */` comments are supported in grammar definitions.

Rule metadata comes before the colon, such as `expression {exp} : ...`. Alternative metadata comes at the end, such as `LET variable EQ expression {declare}`. GrammarForge retains arbitrary tags for application transforms; ScriptForge recognizes documented execution tags. A legacy role tag on every alternative of a rule is normalized to the rule role. Mixed placement produces an actionable compilation error.

Compilation resolves every rule/token reference, computes nullability and FIRST sets to a fixed point, and rejects direct or indirect left recursion, unknown symbols, duplicate declarations, and repetitions or list delimiters that could loop without consuming input. Right recursion is supported. Applications can change the default parse-depth limit of 512 with `maxDepth`; exceeding it yields a source-position error.

## Tokens

The lexer is ordered: the first matching definition wins. It does not silently change to longest-match tokenization. Existing grammars which intentionally tokenize `gogogo` as three `GO` tokens continue to work.

Built-in tags are `int`, `float`, `bool`, `string`, `KEEP` and `IGNORE`. `int` requires a finite safe integer by default. `float` requires a finite Number. Strings retain the existing quote-stripping behavior; use a custom converter when a language needs escape processing. Any other retained token tag is available to applications. Default `COMMA`, `WHITESPACE` and `SYMBOL` definitions are added only if the grammar did not provide them. Token definition arrays are never mutated.

Ordinary patterns are compiled into sticky expressions, with compatible adjacent patterns combined while maintaining priority. Capturing groups are counted correctly. Patterns with numeric/named backreferences or named captures remain separate. Patterns using start anchors, word boundaries or lookbehind retain the original remaining-substring context, avoiding changes to their meaning. Flags stay with their original groups. Any token matching empty text at the cursor throws immediately, including an ignored token.

`grammar.setParseTokenFunction('INT', token => ...)` adds a converter for a token type. Converters see `raw`, `type`, `tag`, `start` and `end`; they run once per retained token during a parse and should be pure. A converter also marks an otherwise untagged token as significant. Different grammars maintain independent converters.

Use `{numeric: 'fraction'}` to turn source numeric lexemes into RF exact values, `{numeric: 'bigNumber'}` for RF's large-number domain, or supply a `(raw, tag) => value` converter. The domain can be selected at construction or per parse. The source spelling is always preserved in `raw`, including integer literals beyond Number's safe range when an exact domain is selected. This path calls RF's shared literal parser and adds no arithmetic implementation to GF.

`parseTokens(tokens, originalSource)` also accepts a token array from another compatible lexer or from JSON. Tokens require `type`, `raw`, `start` and `end`. Numeric token IDs are resolved against the receiving grammar, preventing stale IDs from a different lexer from silently selecting the wrong terminal.

## ASTs and transforms

Rule nodes expose `kind`, `rule`, `ruleTag`, `tag`, `metadata`, `alternative`, `expression`, `children`, `start` and `end`. Token nodes expose `kind`, `type`, `tag`, `value`, `raw`, `start` and `end`. Immutable metadata is shared with the compiled grammar, avoiding a copy on every node. `JSON.stringify` emits the complete portable node description.

`children` contains significant tokens and nonterminals. Capture significance propagates through rule references, so punctuation-only alias rules are omitted alongside ordinary untagged punctuation. When a sequence has no significant captures at all, its raw matched terms remain available, preserving the original untagged-grammar behavior. Registered token transforms also make those tokens significant. A parenthesized sequence with one significant child produces that child; one with several produces an array. Repetitions always produce arrays; absent optional terms produce `null`. This stable grouping preserves nested argument lists and operator associativity.

Each rule node also exposes a shared `roles` projection aligned with `children`. It records declared roles such as `var` and `exp`, preserving optional/repeated/grouped structure. ScriptForge can therefore locate operands by role even when an authored grammar puts a value before its assignment target or a loop body before its condition. This metadata is compiled once and survives compact alias removal and JSON conversion.

Compact parsing is the default. It removes untagged one-child aliases and empty operator tails, and no-op `exp`/`var`/ternary wrappers. It preserves statement, block and operator tags, the root, and nodes selected by registered rule functions/transforms. Variable names remain retained tokens. Pass `{compact: false}` for the complete named rule tree. When supplying transforms only after parsing, either register them at construction so their nodes are preserved or request the full tree.

`grammar.transform(ast, handlers, context)` performs a bottom-up, post-parse transformation. Handlers can be an object or Map. The lookup order is `rule:expression`, `tag:tagName`, then the rule name. A rule handler receives `(transformedChildren, originalNode, context)`. Token handlers use `token:TOKEN_NAME` and receive `(value, token, context)`. With no handler, a single transformed child collapses to that value and other child lists remain arrays. Transforms never run during speculative parsing.

For execution callbacks, use `RuleFunctionDefinition(rule, expression, callback)` in `options.functions`. ScriptForge supplies `.exec()`-capable per-run handles to these callbacks. They remain unrestricted JavaScript extensions, and game-specific operations stay in the application. Native JavaScript callback frames cannot be serialized while running; use tagged scripts/actions when suspension is required.

## Reuse and diagnostics

Each parse owns its cursor, converted-token cache, error state and memo tables. A failed input cannot poison the next parse. Memoization defaults to rules with overlapping FIRST sets; `memoize: true` uses all rules and `false` disables it. Caches are released after the parse; parsed source strings are never retained by a process-wide cache. `metrics: {}` can collect rule calls, alternatives, nodes and memo hits for a workload.

`GrammarError` extends `SyntaxError` and supplies zero-based `sourceStart`/`sourceEnd` and one-based line/column, including CRLF input. Parse failures report the furthest attempted token and expected alternatives. All input must be consumed. The library does not change Array or other host prototypes.

## Reference fixtures

`examples/fixtures/reference-grammars.json` records all 124 grammar programs from GrammarForgeTesting revision `93050f52ae509511b6112c2878e7bd9dcf42b27d`: Zon, three expression-grammar variants, prefix notation, Cuppa3 and CADL. Original callback source is retained as trusted test/example data. CADL was created by Thomas Williams and adapted to GrammarForge by Isaac Richards. These application grammars are fixtures, not production dependencies.

The new uppercase-global/lowercase-local rule is intentional. Execution tests rename the previous `SomeVar` local and uppercase CADL local names; original fixture source remains unchanged for traceability. All source grammars remain independently usable.
