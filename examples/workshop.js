"use strict";
(()=>{
const RF=ReactionForge,GF=GrammarForge,$=id=>document.getElementById(id);
const globals=new RF.GlobalVariableRegistry("workshop");
const gold=new RF.NumberVariable("workshop.gold",10),rate=new RF.NumberVariable("workshop.rate",2),duration=new RF.NumberVariable("workshop.duration",3);
globals.register("Gold",gold);globals.register("ProductionRate",rate);
$("versions").textContent=`GF ${GF.version} / SF ${GF.version} / RF ${RF.version}`;
$("fraction-result").textContent=RF.compileExpression("1 / 3 + 1 / 6",{numericType:"fraction"}).evaluate().toString();
let expressionReader,stopExpression;
function bindExpression(){
    stopExpression?.();expressionReader?.dispose();
    try{
        const expression=RF.compileExpression($("expression").value,{globals,localNames:["duration"]});
        const result=new RF.NumberDependentVariable("workshop.result",()=>expression.evaluate({duration:duration.value}));
        expressionReader=new RF.ManualVariable(result);
        const render=()=>{try{$("expression-result").textContent=String(expressionReader.value);$("expression-error").textContent="";}catch(error){$("expression-error").textContent=error.message;$("expression-result").textContent="—";}};
        stopExpression=result.subscribe(render);render();
    }catch(error){$("expression-error").textContent=error.message;$("expression-result").textContent="—";}
}
for(const [id,variable] of [["gold",gold],["rate",rate],["duration",duration]])$(id).addEventListener("input",()=>{const value=Number($(id).value);if(Number.isFinite(value))variable.value=value;});
gold.subscribe(()=>{$("gold").value=String(gold.value);});
$("expression").addEventListener("change",bindExpression);bindExpression();
function parse(){try{const grammar=new GF.Grammar($("grammar").value),metrics={};const ast=grammar.parse($("grammar-input").value,{metrics});$("parse-result").textContent=JSON.stringify({values:grammar.transform(ast),tokens:metrics.tokens,ruleCalls:metrics.ruleCalls},null,2);}catch(error){$("parse-result").textContent=error.message;}}
$("parse").addEventListener("click",parse);parse();
const forge=new GF.ScriptForge({globals,hostVersion:"workshop-v1"});
let execution,manager,saved,runSequence=0;
function report(){
    $("script-result").textContent=JSON.stringify({status:execution?.status??"ready",gold:gold.value,result:execution?.result??null},null,2);
    $("resume").disabled=execution?.status!=="yielded";
    $("save").disabled=!execution;
    $("restore").disabled=!saved;
}
function fail(error){$("script-result").textContent=error.message;}
$("run").addEventListener("click",async()=>{
    $("run").disabled=true;
    try{
        const program=forge.compile("workshop"+(++runSequence),$("script").value);await program.prepare();
        manager?.dispose();execution?.dispose();manager=new RF.SnapshotManager();
        const group=manager.createGroup("workshop");execution=program.createExecution();group.track("gold",gold);group.track("execution",execution);saved=null;
        execution.start();report();
    }catch(error){fail(error);}finally{$("run").disabled=false;}
});
$("resume").addEventListener("click",()=>{try{execution.resume(Number($("answer").value));report();}catch(error){fail(error);}});
$("save").addEventListener("click",()=>{try{saved=RF.SnapshotCodec.encode(manager.captureAll());report();$("script-result").textContent+="\nState saved.";}catch(error){fail(error);}});
$("restore").addEventListener("click",()=>{try{manager.restore(RF.SnapshotCodec.decode(saved,manager),{clean:true});report();$("script-result").textContent+="\nState restored.";}catch(error){fail(error);}});
globalThis.workshop={globals,gold,rate,duration,get execution(){return execution;},get manager(){return manager;}};
})();
