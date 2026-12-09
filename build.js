"use strict";
const fs = require("node:fs");
const path = require("node:path");
const {createHash} = require("node:crypto");
const root = __dirname;
const read = file => fs.readFileSync(path.join(root, file), "utf8");
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const version = require("./package.json").version;
const exactVersion = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
if (!exactVersion.test(version)) throw Error("GrammarForge requires an exact X.Y.Z version.");
const rf = JSON.parse(read("reaction-forge.json"));
if (!exactVersion.test(rf.version) || !/^[a-f0-9]{40}$/.test(rf.sourceCommit ?? "") ||
    !/^[a-f0-9]{64}$/.test(rf.sourceSha256 ?? "")) throw Error("ReactionForge needs an exact version, source commit and bundle SHA-256.");
const rfBytes = fs.readFileSync(path.join(root, rf.output));
if (hash(rfBytes) !== rf.sourceSha256 || !rfBytes.toString("utf8").startsWith(`// ReactionForge version: ${rf.version}\n`))
    throw Error("The installed ReactionForge dependency does not match its verified pin.");
const files = [], publicNames = [];
for (const module of ["grammar", "script"]) {
    const manifest = JSON.parse(read(`src/${module}/manifest.json`));
    for (const file of manifest.files) {
        if (typeof file !== "string" || file.includes("..") || !file.endsWith(".js")) throw Error("Invalid source manifest path.");
        files.push(`src/${module}/${file}`);
    }
    for (const name of manifest.exports) {
        if (!/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(name) || publicNames.includes(name)) throw Error("Invalid or duplicate public declaration: " + name);
        publicNames.push(name);
    }
}
const binding = name => `${name}:{enumerable:true,get:()=>${name},set:value=>{${name}=value;}}`;
const bundle = [
    `// GrammarForge version: ${version}`,
    `// ReactionForge dependency: ${rf.version}`,
    `// ReactionForge SHA-256: ${rf.sourceSha256}`,
    '(()=>{"use strict";',
    'const RF=globalThis.ReactionForge;if(!RF?.Equation||!RF?.SnapshotCodec)throw Error("Load the pinned ReactionForge build before GrammarForge.");',
    `if(RF.version!==${JSON.stringify(rf.version)})throw Error("GrammarForge requires ReactionForge ${rf.version}.");`,
    'if(globalThis.GrammarForge)throw Error("GrammarForge is already loaded.");const GF={};',
    ...files.map(file => `// ${file}\n` + read(file).replace(/^"use strict";\s*/, "")),
    `Object.defineProperties(GF,{${publicNames.map(binding).join(",")}});`,
    `Object.defineProperties(GF,{version:{value:${JSON.stringify(version)},enumerable:true},reactionForgeVersion:{value:${JSON.stringify(rf.version)},enumerable:true},reactionForgeSha256:{value:${JSON.stringify(rf.sourceSha256)},enumerable:true},reactionForge:{value:RF,enumerable:true},Globals:{enumerable:true,get:()=>RF.Globals},Equation:{enumerable:true,get:()=>RF.Equation},Fraction:{enumerable:true,get:()=>RF.Fraction}});`,
    'globalThis.GrammarForge=GF;if(typeof module!=="undefined"&&module.exports)module.exports=GF;})();',
    ""
].join("\n");
const manifest = JSON.stringify({name:"GrammarForge",version,sha256:hash(bundle),sourceFiles:files,
    reactionForge:{version:rf.version,sourceCommit:rf.sourceCommit,sha256:rf.sourceSha256}},null,2)+"\n";
for (const [file,bytes] of [["dist/grammarForge.js",bundle],["dist/grammar-forge.manifest.json",manifest]]) {
    if (process.argv.includes("--check")) {
        if (!fs.existsSync(path.join(root,file)) || read(file)!==bytes) throw Error("Generated distribution is stale: "+file);
    } else {
        fs.mkdirSync(path.dirname(path.join(root,file)),{recursive:true});
        fs.writeFileSync(path.join(root,file),bytes);
    }
}
console.log(`GrammarForge ${version}: ${files.length} source modules, SHA-256 ${hash(bundle)}`);
