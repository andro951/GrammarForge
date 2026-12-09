const gfParseFailure = Symbol('GrammarForge.parseFailure');
const gfEmptyChildren=Object.freeze([]);
const gfExecutionTags = new Set(['declare','assign','get','while','foreach','for','if','ternary','par','break','continue','return','func_declare','func_call','print','post_inc','post_dec','pre_inc','pre_dec','+','-','*','/','%','==','!=','<','<=','>','>=','&&','||','!','^','-#','+#']);
const gfRuleNode = class {
  constructor(definition,children,start,end){this.definition=definition;this.children=children;this.start=start;this.end=end;}
  get kind(){return 'rule';}get rule(){return this.definition.rule;}get ruleTag(){return this.definition.ruleTag;}
  get tag(){return this.definition.tag;}get metadata(){return this.definition.metadata;}get alternative(){return this.definition.alternative;}get expression(){return this.definition.expression;}
  get roles(){return this.definition.roles;}
  toJSON(){return {kind:'rule',rule:this.rule,ruleTag:this.ruleTag,tag:this.tag,metadata:this.metadata,alternative:this.alternative,expression:this.expression,roles:this.roles,children:this.children,start:this.start,end:this.end};}
};

function gfParse(compiled, source, options = {}) {
  const tokens = options.tokens || compiled.lexer.tokenize(source), rules = compiled.rules;
  const startRule = options.startRule === undefined ? rules[0] : compiled.byName.get(options.startRule);
  if (!startRule) throw new Error(`Unknown start rule: ${options.startRule}`);
  const memoMode = options.memoize ?? 'selective';
  const memo = memoMode === false ? null : rules.map(rule => memoMode === true || rule.memoize ? new Map() : null);
  const converted = new Array(tokens.length);
  const metrics = options.metrics;
  if (metrics) Object.assign(metrics,{tokens:tokens.length,ruleCalls:0,memoHits:0,memoEntries:0,alternatives:0,nodes:0,maxDepth:0});
  let cursor = 0, depth = 0, farthest = -1;
  const expected = new Set(), maxDepth = options.maxDepth ?? 512;
  const position = () => tokens[cursor]?.start ?? source.length;
  const recordFailure = (at, wanted) => {
    if (at > farthest) { farthest=at;expected.clear(); }
    if (at === farthest) for(const value of wanted)expected.add(value);
  };
  const canStart = expression => {
    if (expression.nullable) return true;
    const token=tokens[cursor];
    return !!token && (expression.firstTokenIds.has(token.id)||expression.firstValues.has(token.raw));
  };
  const expression = exp => {
    if(metrics)metrics.alternatives++;
    const begin=cursor, children=exp.outputCount?new Array(exp.outputCount):gfEmptyChildren;
    let captured=0;
    for(const word of exp.words) {
      const child=readWord(word);
      if(child===gfParseFailure){cursor=begin;return gfParseFailure;}
      if(word.keep||exp.fallbackCapture)children[captured++]=child;
    }
    return children;
  };
  function readRule(id) {
    if(metrics)metrics.ruleCalls++;
    const begin=cursor, table=memo?.[id], existing=table?.get(begin);
    if(existing!==undefined){if(metrics)metrics.memoHits++;if(existing.end<0)return gfParseFailure;cursor=existing.end;return existing.node;}
    const rule=rules[id];
    depth++;if(metrics&&depth>metrics.maxDepth)metrics.maxDepth=depth;
    if(depth>maxDepth)throw new GrammarError(`Maximum parse depth ${maxDepth} exceeded in ${rule.name}`,source,position(),position(),{rule:rule.name});
    let result=gfParseFailure;
    for(const exp of rule.alternatives) {
      if(rule.alternatives.length>1&&!canStart(exp)){recordFailure(cursor,exp.expected);continue;}
      const children=expression(exp);
      if(children===gfParseFailure)continue;
      const transparent=!rule.tag&&!exp.tag||(rule.tag==='exp'||rule.tag==='var')&&!exp.tag||exp.tag==='ternary'&&children.length===2&&children[1]===null;
      if(options.compact!==false&&id!==startRule.id&&transparent&&!exp.preserve){
        let meaningful=null,count=0;
        for(const child of children)if(child!==null&&(!Array.isArray(child)||child.length)){meaningful=child;count++;}
        if(count===1&&!Array.isArray(meaningful))result=meaningful;
      }
      if(result===gfParseFailure){
        result=new gfRuleNode(exp.nodeDefinition,children,tokens[begin]?.start??source.length,cursor>begin?tokens[cursor-1].end:tokens[begin]?.start??source.length);
        if(metrics)metrics.nodes++;
      }
      break;
    }
    depth--;
    if(table){table.set(begin,{end:result===gfParseFailure?-1:cursor,node:result});if(metrics)metrics.memoEntries++;}
    return result;
  }
  function readWord(word) {
    switch(word.kind) {
      case 'rule':return readRule(word.ref);
      case 'token': {
        const token=tokens[cursor];
        if(!token||token.id!==word.ref){recordFailure(cursor,[word.name]);return gfParseFailure;}
        const index=cursor++;
        if(!word.keep)return token;
        return converted[index]||(converted[index]=compiled.lexer.convert(token,source,options.numeric??options.numericType??compiled.lexer.numeric));
      }
      case 'literal': {
        const token=tokens[cursor];
        if(!token||token.raw!==word.name){recordFailure(cursor,[JSON.stringify(word.name)]);return gfParseFailure;}
        cursor++;return token;
      }
      case 'group': {
        for(const exp of word.alternatives){if(!canStart(exp))continue;const children=expression(exp);if(children!==gfParseFailure)return children.length===1?children[0]:children;}
        for(const exp of word.alternatives)recordFailure(cursor,exp.expected||Array.from(exp.first));
        return gfParseFailure;
      }
      case 'repeat': {
        const begin=cursor;
        if(word.quantifier==='?') {
          const child=readWord(word.word);
          if(child===gfParseFailure){cursor=begin;return null;}
          return child;
        }
        const children=[];
        while(true) {
          const at=cursor;
          if(children.length&&word.delimiter) {
            if(readWord(word.delimiter)===gfParseFailure){cursor=at;break;}
          }
          const child=readWord(word.word);
          if(child===gfParseFailure){cursor=at;break;}
          if(cursor===at)throw new GrammarError('Repeated term did not advance the input',source,position());
          children.push(child);
        }
        if(word.quantifier==='+'&&!children.length){cursor=begin;return gfParseFailure;}
        return children;
      }
    }
    throw new Error(`Unknown compiled grammar term: ${word.kind}`);
  }
  const ast=readRule(startRule.id);
  if(ast===gfParseFailure||cursor!==tokens.length) {
    if(ast!==gfParseFailure&&cursor>=farthest)recordFailure(cursor,['end of input']);
    const token=tokens[Math.max(0,farthest)], at=token?.start??source.length, end=token?.end??at;
    const wants=Array.from(expected).sort();
    throw new GrammarError(`Expected ${wants.join(' or ')||startRule.name}, found ${token?JSON.stringify(token.raw):'end of input'}`,source,at,end,{expected:wants,found:token?.type??null});
  }
  return ast;
}
