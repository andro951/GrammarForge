"use strict";
const http=require("node:http"),fs=require("node:fs"),path=require("node:path");
const root=path.resolve(__dirname,"..");
function createServer(){return http.createServer((req,res)=>{
    let name;try{name=decodeURIComponent(new URL(req.url,"http://localhost").pathname);}catch{res.writeHead(400).end();return;}
    const file=path.resolve(root,"."+(name==="/"?"/index.html":name));
    if(!file.startsWith(root+path.sep)){res.writeHead(403).end();return;}
    fs.readFile(file,(error,data)=>{if(error){res.writeHead(404).end("Not found");return;}
        res.setHeader("Content-Type",({".html":"text/html; charset=utf-8",".js":"text/javascript; charset=utf-8",".json":"application/json",".css":"text/css"})[path.extname(file)]??"application/octet-stream");res.end(data);});
});}
if(require.main===module)createServer().listen(Number(process.env.PORT??8080),"127.0.0.1",()=>console.log("GrammarForge: http://127.0.0.1:"+(process.env.PORT??8080)));
module.exports={createServer};
