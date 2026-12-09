"use strict";
const test=require('node:test');
const assert=require('node:assert/strict');
const {GF}=require('./helpers/load.cjs');
const {reference,migratedSource,makeFixture}=require('./helpers/reference-fixtures.cjs');

for(const fixture of reference.fixtures)test(`authoritative ${fixture.name} execution preserves all ${fixture.programs.length} outputs`,()=>{
  const {grammar,output}=makeFixture(GF,fixture);
  for(const [index,program] of fixture.programs.entries()){
    output.length=0;
    grammar.exec(migratedSource(fixture,program.source));
    assert.deepEqual(fixture.name==='cadl'?output:grammar.lastExecution.output,program.expected,`${fixture.name} program ${index}`);
    assert.equal(grammar.lastExecution.status,'finished');
  }
});

test('legacy optional callback handles and custom non-arithmetic Maps preserve semantics',()=>{
  const fixture=reference.fixtures.find(x=>x.name==='cadl'),{grammar,output}=makeFixture(GF,fixture);
  for(const source of ['draw cat','draw cat()']){output.length=0;grammar.exec(source);assert.deepEqual(output,fixture.programs[0].expected);}
  output.length=0;grammar.exec('quiet cat(mood="sleepy"); draw quiet;');
  assert.deepEqual(output,fixture.programs[5].expected.slice(0,1));
});

test('all three original recursion tests preserve opt-in and disabled behavior',()=>{
  const fixture=reference.fixtures.find(x=>x.name==='zon');
  const {grammar}=makeFixture(GF,fixture);
  const factorial='fact(n) { if (n == 0) return 1; return n * fact(n - 1); } print(fact(5));';
  const mutual='helper(n) { if (n == 0) return 1; return caller(n - 1); } caller(n) { if (n == 0) return 0; return helper(n - 1); } print(helper(5));';
  grammar.exec(factorial);assert.deepEqual(grammar.lastExecution.output,[120]);
  grammar.exec(mutual);assert.deepEqual(grammar.lastExecution.output,[0]);
  grammar.disableRecursion();
  for(const source of [factorial,mutual])assert.throws(()=>grammar.exec(source),/recursion/i);
  grammar.exec('addOne(n) { return n + 1; } print(addOne(addOne(1)));');
  assert.deepEqual(grammar.lastExecution.output,[3]);
});

test('uppercase locals are rejected explicitly instead of hiding required global registration',()=>{
  const {grammar}=makeFixture(GF,reference.fixtures.find(x=>x.name==='zon'));
  assert.throws(()=>grammar.exec('let SomeVar = 1; print(SomeVar);'),/lowercase|global/i);
});
