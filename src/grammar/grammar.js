let RuleFunctionDefinition = class RuleFunctionDefinition {
  constructor(ruleName, expressionString, func) {
    if(typeof ruleName!=='string'||typeof expressionString!=='string'||typeof func!=='function')throw new TypeError('A rule function needs a rule name, expression, and function.');
    this.ruleName=ruleName;this.expressionString=expressionString;this.func=func;
    Object.freeze(this);
  }
};

let Grammar = class Grammar {
  constructor(source, options = {}, tokens) {
    if(Array.isArray(options))options={functions:options,tokens:tokens||undefined};
    if(options===null)options={tokens:tokens||undefined};
    this.source=this.grammar=source;
    this.options={...options};
    this.compiled=gfCompileGrammar(source,options);
    this.rules=this.compiled.rules;
    this.expressions=this.compiled.expressions;
    this.lexer=this.compiled.lexer;
    this.functions=options.functions||[];
    for(const fn of this.functions){
      const rule=this.compiled.byName.get(fn.ruleName);
      if(!rule)throw new Error(`Rule function references unknown rule ${fn.ruleName}`);
      if(!rule.alternatives.some(exp=>exp.expression===fn.expressionString))throw new Error(`Rule function references unknown alternative ${fn.ruleName}: ${fn.expressionString}`);
    }
    this.allowFunctionRecursion=options.allowFunctionRecursion!==false;
  }
  tokenize(source){return this.lexer.tokenize(source);}
  parse(source,options={}){return gfParse(this.compiled,source,{...this.options,...options});}
  parseTokens(tokens,source='',options={}){return gfParse(this.compiled,source,{...this.options,...options,tokens});}
  setParseTokenFunction(type,fn){
    this.lexer.setParseTokenFunction(type,fn);
    // A custom parser makes that token meaningful even without a grammar tag.
    const mark=word=>{if(word.kind==='token'&&word.name===type)word.keep=true;if(word.kind==='group'){for(const exp of word.alternatives)for(const child of exp.words)mark(child);word.keep=word.alternatives.some(exp=>exp.words.some(x=>x.keep));}if(word.kind==='repeat'){mark(word.word);word.keep=word.word.keep;}};
    for(const rule of this.rules)for(const exp of rule.alternatives)for(const word of exp.words)mark(word);
    for(const exp of this.expressions)exp.captureCount=exp.words.reduce((total,word)=>total+(word.keep?1:0),0);
    return this;
  }
  transform(ast,handlers=this.options.transforms||{},context) {
    const lookup=key=>handlers instanceof Map?handlers.get(key):Object.prototype.hasOwnProperty.call(handlers,key)?handlers[key]:undefined;
    const visit=node=>{
      if(node===null)return null;
      if(Array.isArray(node))return node.map(visit);
      if(node.kind==='token'){const handler=lookup('token:'+node.type);return handler?handler(node.value,node,context):node.value;}
      const children=node.children.map(visit);
      const handler=lookup(node.rule+':'+node.expression)||lookup('tag:'+node.tag)||lookup(node.rule);
      return handler?handler(children,node,context):children.length===1?children[0]:children;
    };
    return visit(ast);
  }
  disableRecursion(){this.allowFunctionRecursion=false;return this;}
};
GF.Grammar=Grammar;
GF.RuleFunctionDefinition=RuleFunctionDefinition;
GF.compileGrammar=(source,options)=>new Grammar(source,options);
