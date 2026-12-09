"use strict";
const test=require('node:test');
const assert=require('node:assert/strict');
const {RF,GF}=require('./helpers/load.cjs');
const reference=require('../examples/fixtures/reference-grammars.json');

test('all 124 authoritative grammar fixture programs parse in compact and full modes',()=>{
  let count=0;
  for(const fixture of reference.fixtures){
    const grammar=new GF.Grammar(fixture.grammar);
    for(const program of fixture.programs){
      for(const compact of [true,false]){
        const ast=grammar.parse(program.source,{compact});
        assert.equal(ast.kind,'rule');
        assert.equal(JSON.parse(JSON.stringify(ast)).rule,grammar.rules[0].name);
      }
      count++;
    }
  }
  assert.equal(count,124);
});

test('tokens preserve priority, captures, flags, backreferences and substring boundary semantics',()=>{
  const defs=[new GF.TokenDefinition('AB',/(a)(b)/,'KEEP'),new GF.TokenDefinition('ZZ',/(z)\1/,'KEEP'),new GF.TokenDefinition('WORD',/word/i,'KEEP'),new GF.TokenDefinition('X',/^x/,'KEEP'),new GF.TokenDefinition('B',/\bb/,'KEEP')];
  const lexer=new GF.Lexer(defs);
  assert.deepEqual(lexer.tokenize('ab zz WORD x b').map(x=>x.type),['AB','ZZ','WORD','X','B']);
  assert.deepEqual(lexer.tokenize('xb').map(x=>x.type),['X','B']);
  assert.equal(defs.length,5);
  assert.equal(new GF.Lexer(defs).tokenize('zz')[0].raw,'zz');
  const contextual=new GF.Lexer([new GF.TokenDefinition('A',/a/),new GF.TokenDefinition('B',/(?<!a)b/),new GF.TokenDefinition('NAMED',/(?<letter>c)\k<letter>/)]);
  assert.deepEqual(contextual.tokenize('ab cc').map(x=>x.type),['A','B','NAMED']);
  const priority=new GF.Lexer([new GF.TokenDefinition('GO',/go/),new GF.TokenDefinition('NAME',/[a-z]+/,'KEEP')]);
  assert.deepEqual(priority.tokenize('gogone').map(x=>x.raw),['go','go','ne']);
});

test('regex alternatives respect distinct flags and escaped capture-like characters',()=>{
  const lexer=new GF.Lexer([new GF.TokenDefinition('BRACKET',/[(]a[)]/),new GF.TokenDefinition('NEST',/(?:c(d))/),new GF.TokenDefinition('UPPER',/q/i),new GF.TokenDefinition('LOWER',/r/)]);
  assert.deepEqual(lexer.tokenize('(a) cd Q r').map(x=>x.type),['BRACKET','NEST','UPPER','LOWER']);
  assert.throws(()=>lexer.tokenize('R'),GF.GrammarError);
});

test('source spans, CRLF and EOF diagnostics retain original offsets',()=>{
  const grammar=new GF.Grammar('root : INT INT\nINT : /[0-9]+/ (int)');
  const [first,second]=grammar.parse(' \r\n  12 34').children;
  assert.equal(first.value,12);assert.equal(first.start,5);assert.equal(first.end,7);assert.equal(second.start,8);
  for(const [source,offset] of [['12 \r\n  ?',7],['12 34 \r\n  56',10],['12 \r\n  ',7]]){
    assert.throws(()=>grammar.parse(source),error=>error instanceof GF.GrammarError&&error.sourceStart===offset&&error.line===2);
  }
  assert.throws(()=>grammar.parse('12 \n '),error=>error.expected.includes('INT')&&error.found===null);
});

test('zero-width tokens cannot hang either retained or ignored lexing',()=>{
  for(const tag of [null,'IGNORE']){
    const lexer=new GF.Lexer([new GF.TokenDefinition('A',/a/),new GF.TokenDefinition('EMPTY',/(?=b)/,tag)]);
    assert.throws(()=>lexer.tokenize('ab'),error=>error instanceof GF.GrammarError&&error.sourceStart===1&&/empty input/.test(error.message));
  }
});

test('compiler rejects duplicate, missing, recursive and nullable-loop definitions',()=>{
  const invalid=[
    ['root : missing',/Unknown rule/],
    ['root : MISSING',/Unknown token/],
    ['root : N\nroot : N\nN : /n/',/Duplicate rule/],
    ['root : N\nN : /n/\nN : /m/',/Duplicate token/],
    ['root : root N\nN : /n/',/Left recursion/],
    ['root : N? other\nother : root\nN : /n/',/Left recursion/],
    ['root : (N?)*\nN : /n/',/empty input/],
    ['root : N...<(N?)>\nN : /n/',/delimiter can match empty/],
    ['root : N\nN : /[/',/Unclosed regular expression/],
    ['root : N {print\nN : /n/',/Unclosed metadata/],
    ['root :: N\nN : /n/',/Expected grammar term/],
  ];
  for(const [source,pattern] of invalid)assert.throws(()=>new GF.Grammar(source),pattern);
});

test('token streams can cross JSON and lexer-instance boundaries without stale token IDs',()=>{
  const grammar=new GF.Grammar('root : INT\nUNUSED : /unused/\nINT : /[0-9]+/ (int)');
  const source=' 42',tokens=JSON.parse(JSON.stringify(grammar.tokenize(source)));
  assert.equal(grammar.transform(grammar.parseTokens(tokens,source)),42);
  tokens[0].id=999;
  assert.equal(grammar.transform(grammar.parseTokens(tokens,source)),42);
  const external=new GF.Lexer([new GF.TokenDefinition('INT',/[0-9]+/,'int')]);
  assert.equal(grammar.transform(grammar.parseTokens(external.tokenize(source),source)),42);
  assert.throws(()=>grammar.parseTokens([{type:'INT',raw:'42',start:-1,end:1}],source),/offsets/);
});

test('alternatives backtrack without executing transforms and memoization is transparent',()=>{
  let calls=0;
  const grammar=new GF.Grammar('root : atom C | atom D\natom : A B\nA : /a/ (KEEP)\nB : /b/ (KEEP)\nC : /c/\nD : /d/',{transforms:{atom(children){calls++;return children.join('');}}});
  const full=grammar.parse('abd',{memoize:true,compact:false});
  assert.equal(calls,0);
  assert.deepEqual(JSON.parse(JSON.stringify(full)),JSON.parse(JSON.stringify(grammar.parse('abd',{memoize:false,compact:false}))));
  assert.equal(grammar.transform(full),'ab');assert.equal(calls,1);
  assert.throws(()=>grammar.parse('abx'),error=>error.sourceStart===2);
});

test('groups, nested optionals, repeated terms and custom delimiters preserve shape',()=>{
  const grammar=new GF.Grammar('root : LP INT...<SEMI> RP (NAME??)\nLP : /\\[/\nRP : /\\]/\nSEMI : /;/\nINT : /[0-9]+/ (int)\nNAME : /[a-z]+/ (KEEP)');
  assert.deepEqual(grammar.transform(grammar.parse('[1;2;3] name')),[[1,2,3],'name']);
  assert.deepEqual(grammar.transform(grammar.parse('[]')),[[],null]);
  assert.throws(()=>grammar.parse('[1;]'),GF.GrammarError);
});

test('quoted literal terms and expression-level role tags compile without special tokens',()=>{
  const grammar=new GF.Grammar('root : "hello" "(" INT ")"\nINT : /[0-9]+/ (int)');
  assert.equal(grammar.transform(grammar.parse('hello(42)')),42);
  const role=new GF.Grammar('root : value\nvalue : INT {exp}\nINT : /[0-9]+/ (int)');
  assert.equal(role.rules[1].tag,'exp');
  assert.equal(role.transform(role.parse('2')),2);
});

test('compact and full ASTs share semantics and custom transforms keep designated aliases',()=>{
  const grammar=new GF.Grammar('root : alias\nalias : INT\nINT : /[0-9]+/ (int)');
  const compact=grammar.parse('42'),full=grammar.parse('42',{compact:false});
  assert.equal(compact.children[0].kind,'token');assert.equal(full.children[0].rule,'alias');
  assert.equal(grammar.transform(compact),grammar.transform(full));
  const transformed=new GF.Grammar(grammar.source,{transforms:{alias:children=>children[0]*2}});
  assert.equal(transformed.transform(transformed.parse('42')),84);
});

test('token converters are independent across grammars and remain reentrant',()=>{
  const source='root : N+\nN : /[0-9]+/';
  const grammar=new GF.Grammar(source),other=new GF.Grammar(source);
  grammar.setParseTokenFunction('N',token=>Number(token.raw)*2);
  assert.deepEqual(grammar.transform(grammar.parse('1 2')),[2,4]);
  assert.deepEqual(other.transform(other.parse('1 2')),['1','2']);
  grammar.setParseTokenFunction('N',token=>{assert.equal(other.tokenize('3')[0].raw,'3');return Number(token.raw);});
  assert.deepEqual(grammar.transform(grammar.parse('1 2')),[1,2]);
});

test('capture analysis drops punctuation aliases and preserves all-raw fallback values',()=>{
  const grammar=new GF.Grammar('root : left INT right\nleft : LP\nright : RP\nLP : /\\(/\nRP : /\\)/\nINT : /[0-9]+/ (int)');
  assert.equal(grammar.transform(grammar.parse('(2)')),2);
  grammar.setParseTokenFunction('LP',token=>token.raw);
  assert.deepEqual(grammar.transform(grammar.parse('(2)')),['(',2]);
  const raw=new GF.Grammar('root : left right\nleft : A\nright : B\nA : /a/\nB : /b/');
  assert.deepEqual(raw.transform(raw.parse('ab')),['a','b']);
  const tokenTransform=new GF.Grammar('root : A\nA : /a/',{transforms:{'token:A':value=>value.toUpperCase()}});
  assert.equal(tokenTransform.transform(tokenTransform.parse('a')),'A');
});

test('semantic role projections preserve grammar order, lists and optional groups',()=>{
  const grammar=new GF.Grammar('root : exp INTO var (ELSE stmt)? (LP var... RP)?\nexp {exp} : INT\nvar {var} : NAME\nstmt {stmt} : INT {print}\nINTO : /into/\nELSE : /else/\nLP : /\\(/\nRP : /\\)/\nINT : /[0-9]+/ (int)\nNAME : /[a-z]+/ (KEEP)');
  const ast=grammar.parse('2 into total else 3 (first,second)');
  assert.deepEqual(ast.roles,['exp','var',{optional:'stmt'},{optional:{repeat:'var'}}]);
  assert.deepEqual(JSON.parse(JSON.stringify(ast)).roles,ast.roles);
  assert.equal(ast.children[0].kind,'token');
  assert.equal(ast.children[1].value,'total');
});

test('exact numeric token conversion uses RF source literals',()=>{
  const grammar=new GF.Grammar('root : NUMBER NUMBER\nNUMBER : /[0-9]+(?:\\.[0-9]+)?/ (float)',{numeric:'fraction'});
  const ast=grammar.parse('0.1 9007199254740993');
  assert.equal(RF.FractionBase.from(ast.children[0].value).toString(),'1/10');
  assert.equal(RF.FractionBase.from(ast.children[1].value).toString(),'9007199254740993');
  const ordinary=new GF.Grammar('root : INT\nINT : /[0-9]+/ (int)');
  assert.throws(()=>ordinary.parse('9007199254740993'),GF.GrammarError);
  assert.equal(RF.FractionBase.from(ordinary.parse('9007199254740993',{numeric:'fraction'}).children[0].value).toString(),'9007199254740993');
});

test('depth limits produce source-aware diagnostics and parsing does not mutate host prototypes',()=>{
  const before=Array.prototype.toString;
  const grammar=new GF.Grammar('root : LP root RP | INT\nLP : /\\(/\nRP : /\\)/\nINT : /[0-9]+/ (int)');
  assert.equal(grammar.transform(grammar.parse('(((1)))')),1);
  assert.throws(()=>grammar.parse('('.repeat(20)+'1'+')'.repeat(20),{maxDepth:10}),error=>error instanceof GF.GrammarError&&error.rule==='root');
  assert.equal(Array.prototype.toString,before);
});

test('parallel parses retain independent memo tables and source positions',async()=>{
  const grammar=new GF.Grammar('root : INT+\nINT : /[0-9]+/ (int)');
  const values=await Promise.all(Array.from({length:32},(_,i)=>Promise.resolve().then(()=>grammar.transform(grammar.parse(String(i))))));
  assert.deepEqual(values,Array.from({length:32},(_,i)=>[i]));
});
