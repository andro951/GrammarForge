// Every grammar dialect lowers to the same small statement IR and RF expression AST.
const sfOperatorTags = new Set(['+', '-', '*', '/', '%', '^', '**', '==', '!=', '<', '<=', '>', '>=', '&&', '||', '!', '-#', '+#']);
const sfNodeName = node => {
  if (Array.isArray(node) && node.length === 1) return sfNodeName(node[0]);
  if (node?.kind === 'token' && typeof node.value === 'string') return node.value;
  if (node?.children?.length === 1) return sfNodeName(node.children[0]);
  throw new TypeError('Expected a variable name.');
};
const sfFlat = values => values.flat(Infinity).filter(value => value !== null && value !== undefined);
const sfNodePosition = node => node?.start ?? node?.position ?? 0;

// Roles are compiled from grammar tags before aliases are compacted. They keep
// statement meaning independent of a dialect's textual argument order.
const sfRoleArguments = node => {
  if(!Array.isArray(node?.roles))return null;
  const result=new Map();
  const add=(role,value,repeat,optional)=>{if(!result.has(role))result.set(role,[]);result.get(role).push({value,repeat,optional});};
  const names=descriptor=>typeof descriptor==='string'?[descriptor]:Array.isArray(descriptor)?descriptor.flatMap(names):descriptor&&typeof descriptor==='object'?names(descriptor.optional??descriptor.repeat):[];
  const visit=(descriptor,value,optional=false)=>{
    if(typeof descriptor==='string'){add(descriptor,value,false,optional);return;}
    if(Array.isArray(descriptor)){descriptor.forEach((child,index)=>visit(child,Array.isArray(value)?value[index]:null,optional));return;}
    if(!descriptor)return;
    if(sfOwn(descriptor,'optional')){
      if(value===null){for(const role of names(descriptor.optional))add(role,null,false,true);}
      else visit(descriptor.optional,value,true);
      return;
    }
    if(sfOwn(descriptor,'repeat')){
      const roles=new Set(names(descriptor.repeat));
      if(typeof descriptor.repeat==='string'){add(descriptor.repeat,value??[],true,optional);return;}
      for(const role of roles){
        const values=[];
        const collect=(desc,item)=>{if(desc===role)values.push(item);else if(Array.isArray(desc))desc.forEach((child,index)=>collect(child,item?.[index]));else if(desc?.optional)collect(desc.optional,item);};
        for(const item of value??[])collect(descriptor.repeat,item);add(role,values,true,optional);
      }
    }
  };
  node.roles.forEach((descriptor,index)=>visit(descriptor,node.children[index]));return result;
};
const sfTaggedChildren = node => {
  const children=node.children,roles=sfRoleArguments(node);if(!roles)return children;
  const scalar=(role,fallback,index=0)=>roles.get(role)?.filter(entry=>!entry.repeat)[index]?.value??children[fallback];
  const list=(role,fallback)=>roles.get(role)?.find(entry=>entry.repeat)?.value??children[fallback];
  const statement=(fallback,index=0)=>{
    const entries=roles.get('stmt')?.filter(entry=>!entry.repeat)??roles.get('block')?.filter(entry=>!entry.repeat);
    return entries&&index<entries.length?entries[index].value:children[fallback];
  };
  switch(node.tag){
    case 'get':case 'pre_inc':case 'pre_dec':case 'post_inc':case 'post_dec':return [scalar('var',0)];
    case 'declare':case 'assign':return [scalar('var',0),scalar('exp',1)];
    case 'print':case 'return':return [scalar('exp',0)];
    case 'while':return [scalar('exp',0),statement(1)];
    case 'foreach':return [scalar('var',0),scalar('exp',1),statement(2)];
    case 'if':return [scalar('exp',0),statement(1),statement(2,1)];
    case 'func_declare':return [scalar('var',0),list('var',1),scalar('block',2)??statement(2)];
    case 'func_call':return [scalar('var',0),list('exp',1)];
    default:return children;
  }
};

class ScriptLowerer {
  constructor(grammar, source = '', options = {}) {
    this.grammar = grammar; this.source = source; this.options = options;
    this.functions = new Map((grammar?.functions ?? []).map(definition => [`${definition.ruleName}\0${definition.expressionString}`, definition.func]));
    this.expressionCache = new WeakMap();
  }
  error(message, node) { throw new ScriptError(message, this.source, sfNodePosition(node), this.options.name); }
  callback(node) { return node?.kind === 'rule' ? this.functions.get(`${node.rule}\0${node.expression}`) : undefined; }
  operator(node,args,unary=false,position=sfNodePosition(node)) {
    if(this.callback(node))return {kind:'operator',operator:this.expression(node),args,unary,position};
    return unary?{kind:'unary',operation:node.tag.replace('#',''),child:args[0],position}
      :{kind:'binary',operation:node.tag,left:args[0],right:args[1],position};
  }
  expression(node) {
    if (node === null || node === undefined) return { kind: 'literal', value: undefined, position: 0 };
    if (Array.isArray(node)) {
      if (node.length === 1) return this.expression(node[0]);
      return { kind: 'array', elements: node.map(child => this.expression(child)), position: 0 };
    }
    if (this.expressionCache.has(node)) return this.expressionCache.get(node);
    const position = sfNodePosition(node), callback = this.callback(node);
    let result;
    if (callback) result = { kind: 'custom', node, callback, lowerer: this, position };
    else if (node.kind === 'token') {
      const value = node.tag === 'int' || node.tag === 'float'
        ? RF.Expressions.literal(node.raw, this.options.numericType ?? 'number') : node.value;
      result = { kind: 'literal', value, position };
    } else if (node.kind !== 'rule') {
      // Public RF AST is accepted directly by compileIR; grammar nodes are separate.
      result = node;
    } else {
      const children = sfTaggedChildren(node), tag = node.tag;
      if (node.ruleTag === 'var') result = { kind: 'literal', value: sfNodeName(node), position };
      else if (tag === 'get') result = { kind: 'reference', name: sfNodeName(children[0]), position };
      else if (tag === 'par') result = this.expression(children[0]);
      else if (tag === 'func_call') result = { kind: 'call', callee: { kind: 'reference', name: sfNodeName(children[0]), position }, args: sfFlat(children[1] ?? []).map(child => this.expression(child)), position };
      else if (['post_inc','post_dec','pre_inc','pre_dec'].includes(tag)) result = { kind: 'update', name: sfNodeName(children[0]), operation: tag.endsWith('inc') ? '+' : '-', prefix: tag.startsWith('pre'), position };
      else if (tag === 'ternary') {
        const optional = children[1];
        result = optional === null || optional?.length === 0 ? this.expression(children[0]) : {
          kind: 'conditional', condition: this.expression(children[0]), whenTrue: this.expression(optional[0]), whenFalse: this.expression(optional[1]), position
        };
      } else if (tag === 'array') result = { kind: 'array', elements: sfFlat(children).map(child => this.expression(child)), position };
      else if (tag === 'object') result = {kind:'object',entries:sfFlat(children).map(pair=>({key:sfNodeName(pair.children[0]),value:this.expression(pair.children[1])})),position};
      else if (tag === 'postfix') {
        result=this.expression(children[0]);
        for(const suffix of children[1]??[]){
          if(suffix.tag==='call_suffix')result={kind:'call',callee:result,args:sfFlat(suffix.children[0]??[]).map(child=>this.expression(child)),position:sfNodePosition(suffix)};
          else if(suffix.tag==='index_suffix')result={kind:'member',object:result,property:this.expression(suffix.children[0]),computed:true,position:sfNodePosition(suffix)};
          else if(suffix.tag==='member_suffix')result={kind:'member',object:result,property:sfNodeName(suffix.children[0]),computed:false,position:sfNodePosition(suffix)};
          else this.error('Unknown postfix expression suffix.',suffix);
        }
      }
      else if (tag === 'action' || tag === 'available' || node.rule === 'action' || node.rule === 'act_avail') result = {
        kind: 'action', name: sfNodeName(children[0]), args: sfFlat(children[1] ?? []).map(child => this.expression(child)), available: tag === 'available' || node.rule === 'act_avail', position: sfNodePosition(children[0])
      };
      else if (tag === 'yield') result = { kind: 'yield', value: this.expression(children[0]), position };
      else if (tag === 'index') result = { kind: 'member', object: this.expression(children[0]), property: this.expression(children[1]), computed: true, position };
      else if (tag === 'member') result = { kind: 'member', object: this.expression(children[0]), property: sfNodeName(children[1]), computed: false, position };
      else if (tag === 'null') result = { kind: 'literal', value: null, position };
      else if (children.length === 0) this.error(`Rule ${node.rule} has no expression meaning. Supply a rule function or execution tag.`, node);
      else if (children.length === 1) result = this.expression(children[0]);
      else if (children[0]?.kind === 'rule' && sfOperatorTags.has(children[0].tag)) result = this.operator(children[0],[this.expression(children[1])],true,position);
      else if (children.length === 2 && (children[1] === null || Array.isArray(children[1]))) {
        result = this.expression(children[0]);
        const rest = children[1];
        if (rest !== null && rest.length) {
          const pairs = Array.isArray(rest[0]) ? rest : [rest];
          for (const pair of pairs) {
            if (!Array.isArray(pair) || pair.length !== 2 || !sfOperatorTags.has(pair[0]?.tag)) this.error(`Cannot infer expression operators for rule ${node.rule}.`, node);
            result = this.operator(pair[0],[result,this.expression(pair[1])]);
          }
        }
      } else if (children.length === 3 && sfOperatorTags.has(children[1]?.tag)) result = this.operator(children[1],[this.expression(children[0]),this.expression(children[2])],false,position);
      else this.error(`Cannot infer expression behavior for rule ${node.rule}. Supply a rule function or execution tag.`, node);
    }
    this.expressionCache.set(node, result); return result;
  }
  statement(node) {
    if (node === null || node === undefined) return { kind: 'list', statements: [], position: 0 };
    if (Array.isArray(node)) return { kind: 'list', statements: sfFlat(node).map(child => this.statement(child)), position: sfNodePosition(node[0]) };
    const position = sfNodePosition(node), tag = node.tag, children = node.children?sfTaggedChildren(node):[], callback = this.callback(node);
    if (callback) return { kind: 'expression', value: this.expression(node), position };
    if (node.ruleTag === 'block' || tag === 'block') return { kind: 'block', body: this.statement(children[0]), position };
    if (tag === 'declare') return { kind: 'declare', name: sfNodeName(children[0]), value: children[1] ? this.expression(children[1]) : { kind:'literal',value:null,position }, position };
    if (tag === 'assign') return { kind: 'assign', name: sfNodeName(children[0]), value: this.expression(children[1]), declare: node.metadata.includes('no_declare'), position };
    if (tag === 'print') return { kind: 'print', value: children[0] ? this.expression(children[0]) : { kind:'literal',value:'',position }, position };
    if (tag === 'return') return { kind: 'return', value: this.expression(children[0]), position };
    if (tag === 'if') return { kind: 'if', condition: this.expression(children[0]), then: this.statement(children[1]), otherwise: children[2] ? this.statement(children[2]) : null, position };
    if (tag === 'while') return { kind: 'while', condition: this.expression(children[0]), body: this.statement(children[1]), position };
    if (tag === 'foreach') return { kind: 'foreach', name: sfNodeName(children[0]), iterable: this.expression(children[1]), body: this.statement(children[2]), position };
    if (tag === 'break' || tag === 'continue') return { kind: tag, position };
    if (tag === 'func_declare') return { kind: 'function', name: sfNodeName(children[0]), parameters: sfFlat(children[1] ?? []).map(sfNodeName), body: this.statement(children[2]), position };
    if (tag || node.ruleTag === 'exp' || node.ruleTag === 'stmt_exp') return { kind: 'expression', value: this.expression(node), position };
    if (children.length === 1) return this.statement(children[0]);
    // Statement-list dialects can put ignored delimiters around nested groups.
    const flat = sfFlat(children);
    if (!flat.length) return { kind:'list',statements:[],position };
    if (flat.every(child => child.kind === 'rule' && (child.ruleTag === 'stmt' || child.ruleTag === 'block'))) return { kind:'list',statements:flat.map(child=>this.statement(child)),position };
    return { kind: 'expression', value: this.expression(node), position };
  }
}
