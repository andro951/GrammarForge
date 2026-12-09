import GF = require("../..");
const globals = new ReactionForge.GlobalVariableRegistry("typed-game");
const gold = new ReactionForge.NumberVariable("gold", 10);
const unregister = globals.register("Gold", gold);
const expression = ReactionForge.compileExpression<number>("Gold + amount", {globals, localNames:["amount"]});
const amount: number = expression.evaluate({amount:2});
const fraction = new GF.Fraction(1, 3);
const grammar = new GF.Grammar("root : INT\nINT : /[0-9]+/ (int)");
const ast = grammar.parse("12");
const value: unknown = grammar.transform(ast);
const forge = new GF.ScriptForge({globals,hostVersion:"typed-v1"});
const program = forge.compile("reward", "Gold = Gold + amount; return Gold;", {parameters:["amount"]});
async function roundTrip(): Promise<void> {
    await program.prepare();
    const execution = program.start({amount});
    const status: string = execution.status;
    const result: unknown = execution.result;
    const checkpoint = execution.checkpoint();
    const restored = program.restore(checkpoint);
    const manager = new ReactionForge.SnapshotManager();
    manager.createGroup("script").track("execution",restored);
    void [result,status,fraction,value];
    unregister();
}
void roundTrip;
