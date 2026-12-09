"use strict";
const {test}=require("node:test"),assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path"),vm=require("node:vm"),crypto=require("node:crypto");
const root=path.resolve(__dirname,"..");
test("the standalone distribution matches its manifest and shares the existing RF instance",()=>{
    const {RF,GF}=require("./helpers/load.cjs"),manifest=require("../dist/grammar-forge.manifest.json"),pin=require("../reaction-forge.json");
    assert.equal(crypto.createHash("sha256").update(fs.readFileSync(path.join(root,"dist/grammarForge.js"))).digest("hex"),manifest.sha256);
    assert.equal(GF.reactionForge,RF);assert.equal(GF.Globals,RF.Globals);assert.equal(GF.Equation,RF.Equation);assert.equal(GF.Fraction,RF.Fraction);
    assert.equal(GF.version,require("../package.json").version);assert.equal(GF.reactionForgeSha256,pin.sourceSha256);
});
test("browser loading rejects missing, mismatched and duplicate foundations without installing a parallel RF",()=>{
    const source=fs.readFileSync(path.join(root,"dist/grammarForge.js"),"utf8");
    assert.throws(()=>vm.runInNewContext(source,{}),/ReactionForge/);
    assert.throws(()=>vm.runInNewContext(source,{ReactionForge:{Equation(){},SnapshotCodec:{},version:"0.0.0"}}),/requires ReactionForge/);
    const {RF,GF}=require("./helpers/load.cjs");
    assert.throws(()=>vm.runInNewContext(source,{ReactionForge:RF,GrammarForge:GF}),/already loaded/);
});
