"use strict";
const {test}=require("node:test"),assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path");
const {chromium}=require("playwright"),{createServer}=require("../tools/serve.cjs");
test("packaged browser workshop computes, parses, suspends and restores on desktop and mobile",async()=>{
    const packed=process.env.GF_PACKAGED_CHROMIUM==="1"?require("@sparticuz/chromium"):null,pkg=packed?.default??packed;
    const browser=await chromium.launch({headless:true,executablePath:process.env.GF_BROWSER_EXECUTABLE??(pkg?await pkg.executablePath():undefined),args:pkg?pkg.args.filter(arg=>arg!=="--single-process"):["--no-sandbox"]});
    const server=createServer();await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
    const url=`http://127.0.0.1:${server.address().port}`;
    fs.mkdirSync(path.join(__dirname,"../test-results"),{recursive:true});
    try{for(const [label,viewport] of [["desktop",{width:1440,height:1100}],["mobile",{width:390,height:844}]]){
        const page=await browser.newPage({viewport}),errors=[];page.on("pageerror",error=>errors.push(error.message));
        await page.goto(url);await page.waitForFunction(()=>document.getElementById("expression-result").textContent==="16");
        assert.equal(await page.locator("#fraction-result").textContent(),"1/2");
        await page.locator("#gold").fill("20");await page.waitForFunction(()=>document.getElementById("expression-result").textContent==="26");
        await page.locator("#parse").click();assert.match(await page.locator("#parse-result").textContent(),/34/);
        await page.locator("#run").click();await page.waitForFunction(()=>workshop.execution?.status==="yielded");
        assert.equal(await page.evaluate(()=>workshop.gold.value),21);
        await page.locator("#save").click();await page.locator("#resume").click();await page.waitForFunction(()=>workshop.execution.status==="finished");
        assert.equal(await page.evaluate(()=>workshop.gold.value),26);
        await page.locator("#restore").click();await page.waitForFunction(()=>workshop.execution.status==="yielded");assert.equal(await page.evaluate(()=>workshop.gold.value),21);
        await page.locator("#resume").click();assert.equal(await page.evaluate(()=>workshop.gold.value),26);
        assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
        assert.equal(await page.evaluate(()=>GrammarForge.reactionForge===ReactionForge&&GrammarForge.Globals===ReactionForge.Globals),true);
        await page.screenshot({path:path.join(__dirname,`../test-results/workshop-${label}.png`),fullPage:true});assert.deepEqual(errors,[]);await page.close();
    }}finally{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));await browser.close();}
});
