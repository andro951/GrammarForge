"use strict";
const fs = require("node:fs");
const path = require("node:path");
const {spawnSync} = require("node:child_process");

// Separate processes keep retained reference/runtime objects from one suite
// from changing the next suite's heap baseline. Timing is evidence, not a gate.
const argument = name => process.argv.find(value => value.startsWith(name + "="))?.slice(name.length + 1);
const suite = argument("--suite") ?? "all";
if (!["all", "grammar", "scripts"].includes(suite)) throw Error("--suite must be all, grammar, or scripts.");
const directory = argument("--output-dir");
if (directory) fs.mkdirSync(directory, {recursive: true});
for (const name of suite === "all" ? ["grammar", "scripts"] : [suite]) {
    const output = directory ? path.join(directory, name + "-results.json") : null;
    const result = spawnSync(process.execPath, ["--expose-gc", path.join(__dirname, name + ".cjs"),
        ...(process.argv.includes("--quick") ? ["--quick"] : [])], {
        cwd: path.join(__dirname, ".."),
        env: {...process.env, ...(argument("--reference") ? {GF_REFERENCE_DIR: path.resolve(argument("--reference"))} : {})},
        encoding: "utf8", maxBuffer: 16 * 1024 * 1024
    });
    if (result.error) throw result.error;
    if (result.stderr) process.stderr.write(result.stderr);
    if (result.status !== 0) process.exit(result.status ?? 1);
    const evidence = JSON.parse(result.stdout);
    const json = JSON.stringify(evidence, null, 2) + "\n";
    if (output) {fs.writeFileSync(output, json); console.log(name + ": " + output);}
    else process.stdout.write(json);
}
