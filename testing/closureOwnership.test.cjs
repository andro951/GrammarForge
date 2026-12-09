'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {RF, GF} = require('./helpers/load.cjs');

async function compile(source, parameters = ['callable']) {
  const forge = new GF.ScriptForge({globals:new RF.GlobalVariableRegistry('closure-ownership')});
  const program = forge.compile('closure-ownership', source, {parameters});
  await program.prepare();
  return program;
}

test('a transient returned closure becomes an owned retained continuation with its captured environment', async () => {
  const program = await compile('let count=5;function next(){return ++count;}if(callable==null)return next;yield("saved");return [callable(),callable()];');
  const closure = program.run({callable:null});
  assert.equal(Array.isArray(closure), false, 'closures preserve their public opaque record shape');
  const run = program.start({callable:closure});
  const saved = run.save();
  const restored = program.restore(saved);
  run.resume();
  restored.resume();
  assert.deepEqual(run.result, [6,7]);
  assert.deepEqual(restored.result, [6,7], 'restoration neither loses nor replays captured writes');
  const independent = program.start({callable:closure});
  independent.resume();
  assert.deepEqual(independent.result, [6,7], 'owned import leaves the caller closure graph unchanged');
});

for (const lifetime of ['transient','retained']) {
  test(`${lifetime} returned closures preserve uninitialized captures across owned import and restore`, async () => {
    const program = await compile('function read(){return later();}if(callable==null)return read;function later(){return 99;}yield("saved");return callable();');
    const closure = lifetime === 'transient' ? program.run({callable:null}) : program.start({callable:null}).result;
    const run = program.start({callable:closure});
    const saved = run.save();
    const restored = program.restore(saved);
    for (const execution of [run,restored]) {
      assert.throws(() => execution.resume(), /later.*not initialized/);
      assert.equal(execution.status, 'yielded', 'failed captured reads preserve the prior continuation');
      assert.equal(execution.save(), saved);
    }
  });
}

test('an initialized empty captured array remains distinct from an uninitialized local sentinel', async () => {
  const program = await compile('let value=[];function read(){return value;}if(callable==null)return read;yield("saved");return callable();');
  const closure = program.run({callable:null});
  const run = program.start({callable:closure});
  const restored = program.restore(run.save());
  run.resume();
  restored.resume();
  assert.deepEqual(run.result, []);
  assert.deepEqual(restored.result, []);
});

test('tagged callback fragments share one owned literal pool throughout each execution', async () => {
  const source = {items:[1]};
  const grammar = new GF.Grammar('program : RETURN expr {return}\nexpr {exp} : VALUE VALUE\nRETURN : /return/\nVALUE : /x/', {
    functions:[new GF.RuleFunctionDefinition('expr', 'VALUE VALUE', nodes => {
      const first = nodes[0].exec();
      first.items.push(2);
      const second = nodes[1].exec();
      return {same:first===second, first, second};
    })]
  });
  grammar.setParseTokenFunction('VALUE', () => source);
  const forge = new GF.ScriptForge({globals:new RF.GlobalVariableRegistry('literal-ownership'), grammar});
  const program = forge.compile('literal-ownership', 'return x x');
  await program.prepare();
  source.items.push(99);
  for (const result of [program.run(), program.start().result, program.run()]) {
    assert.equal(result.same, true, 'separate callback child executions preserve authored aliases');
    assert.equal(result.first, result.second);
    assert.deepEqual(result.first.items, [1,2]);
  }
  assert.deepEqual(source.items, [1,99], 'runs own the literal graph without mutating the source');
});
