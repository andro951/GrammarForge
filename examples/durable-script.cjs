'use strict';

// A host adapter, not another scheduler. The RF action record owns the script
// checkpoint; the same SnapshotPersistence commit also captures domain state.
const registerDurableScript = (RF, GF, runner, name, program, {
  forge = program.forge, player = 'player', context = forge.context, version = 1
} = {}) => {
  if (!program.id) throw new Error('Prepare the reusable script program before registering durable execution.');
  const transition = run => {
    if (run.status === 'finished')
      return {state:'committed',outcome:RF.SnapshotCodec.encodeGraph(run.result),followUps:[]};
    let request;
    if (run.status === 'waiting') {
      const decision = run.getDecision(player);
      if (!decision) throw new Error(`This adapter handles decisions for '${player}'.`);
      request = {player,prompt:decision.prompt,choices:decision.choices};
    } else if (run.status === 'yielded') {
      const yielded = run.yielded;
      request = new GF.PlayerDecision(yielded?.player,yielded?.prompt,yielded?.choices);
      if (request.player !== player) throw new Error(`This adapter handles decisions for '${player}'.`);
    } else throw new Error('The script did not produce a resumable decision or result.');
    return {state:'waiting',progress:run.checkpoint(),choices:[...request.choices],data:{player,prompt:request.prompt}};
  };
  runner.register(name,{
    version,
    start: bindings => transition(program.start(bindings,{forge,context})),
    resume: (bindings,checkpoint,choice) => {
      const run = program.restore(checkpoint,{forge,context});
      if (run.status === 'waiting') run.answer(player,run.getDecision(player).id,choice);
      else run.resume(choice);
      return transition(run);
    }
  });
};

module.exports = {registerDurableScript};
