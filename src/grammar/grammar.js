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
  parseTokens(tokens,source='',options={}){
    if(!Array.isArray(tokens))throw new TypeError('Tokens must be an array.');
    const normalized=tokens.map(token=>{
      const id=this.lexer.tokenIds.get(token?.type);
      if(id===undefined)throw new TypeError(`Unknown token type: ${token?.type}`);
      if(typeof token.raw!=='string'||!Number.isSafeInteger(token.start)||!Number.isSafeInteger(token.end)||token.start<0||token.end<token.start)throw new TypeError('Tokens require raw source text and valid source offsets.');
      const definition=this.lexer.nodeDefinitions[id];
      return token.definition===definition?token:new gfTokenNode(definition,token.raw,token.raw,token.start,token.end);
    });
    return gfParse(this.compiled,source,{...this.options,...options,tokens:normalized});
  }
  setParseTokenFunction(type,fn){
    this.lexer.setParseTokenFunction(type,fn);
    // Recompute the small static projection, including references to previously
    // punctuation-only alias rules. Existing AST definitions remain immutable.
    this.compiled.refreshCaptures();
    return this;
  }
  transform(ast,handlers=this.options.transforms||{},context) {
    const lookup=key=>Object.prototype.toString.call(handlers)==='[object Map]'?handlers.get(key):Object.prototype.hasOwnProperty.call(handlers,key)?handlers[key]:undefined;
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
