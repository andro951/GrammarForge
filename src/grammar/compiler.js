// The grammar language is parsed once into small records. All rule/token
// references become numeric indices; runtime parsing never resolves a name.
function gfScanGrammar(source) {
  const result = [];
  let i = 0;
  const push = (kind, value, start) => result.push({ kind, value, start, end: i });
  while (i < source.length) {
    const c = source[i], start = i;
    if (/\s/.test(c)) { i++; continue; }
    if (c === '#' || source.startsWith('//', i)) {
      while (i < source.length && source[i] !== '\n') i++;
      continue;
    }
    if (source.startsWith('/*', i)) {
      const end = source.indexOf('*/', i + 2);
      if (end < 0) throw new GrammarError('Unclosed grammar comment', source, start, source.length);
      i = end + 2; continue;
    }
    if (c === '/' && result[result.length - 1]?.kind === 'define') {
      i++; let bracket = false, escaped = false, closed = false;
      while (i < source.length) {
        const current = source[i++];
        if (escaped) { escaped = false; continue; }
        if (current === '\\') { escaped = true; continue; }
        if (current === '[') bracket = true;
        else if (current === ']') bracket = false;
        else if (current === '/' && !bracket) { closed = true; break; }
      }
      if (!closed) throw new GrammarError('Unclosed regular expression', source, start, i);
      while (i < source.length && /[a-z]/i.test(source[i])) i++;
      push('regex', source.slice(start, i), start); continue;
    }
    if (c === '"' || c === "'") {
      i++; let value = '', closed = false;
      while (i < source.length) {
        const current = source[i++];
        if (current === c) { closed = true; break; }
        if (current === '\\') {
          if (i === source.length) break;
          const escape = source[i++]; value += ({n:'\n',r:'\r',t:'\t'})[escape] ?? escape;
        } else value += current;
      }
      if (!closed) throw new GrammarError('Unclosed literal', source, start, i);
      push('literal', value, start); continue;
    }
    if (/[A-Za-z_]/.test(c)) {
      i++; while (i < source.length && /[A-Za-z0-9_]/.test(source[i])) i++;
      push('name', source.slice(start, i), start); continue;
    }
    if (c === ':') {
      if(source.startsWith('::=',i))i+=3;else if(source.startsWith(':=',i))i+=2;else i++;
      push('define', source.slice(start, i), start); continue;
    }
    if (source.startsWith('...', i)) { i += 3; push('...', '...', start); continue; }
    const pair = source.slice(i, i + 2);
    if (['||','&&','==','!=','<=','>=','-#','+#'].includes(pair)) { i += 2; push('symbol', pair, start); continue; }
    i++; push(c, c, start);
  }
  result.push({ kind: 'eof', value: '', start: source.length, end: source.length });
  return result;
}

function gfCompileGrammar(source, options = {}) {
  if (typeof source !== 'string') throw new TypeError('Grammar must be a string.');
  const tokens = gfScanGrammar(source), rules = [], definitions = [], expressions = [];
  let cursor = 0;
  const current = () => tokens[cursor];
  const fail = message => { throw new GrammarError(message, source, current().start, current().end); };
  const match = kind => current().kind === kind ? tokens[cursor++] : null;
  const require = kind => match(kind) || fail(`Expected ${kind}, found ${current().value || 'end of grammar'}`);
  const isDefinition = () => {
    if (current().kind !== 'name') return false;
    let index = cursor + 1;
    if (tokens[index]?.kind === '{') { while (tokens[index] && tokens[index].kind !== '}' && tokens[index].kind !== 'eof') index++; index++; }
    return tokens[index]?.kind === 'define';
  };
  const metadata = () => {
    const values = [];
    require('{');
    while (current().kind !== '}') { if (current().kind === 'eof') fail('Unclosed metadata'); values.push(tokens[cursor++].value); }
    require('}');
    if (!values.length) fail('Metadata must contain a tag');
    return values;
  };
  const stringify = word => {
    if (word.kind === 'group') return '(' + word.alternatives.map(x => x.expression).join(' | ') + ')';
    if (word.kind === 'repeat') return stringify(word.word) + word.quantifier + (word.delimiterExplicit ? '<' + stringify(word.delimiter) + '>' : '');
    return word.kind === 'literal' && word.quoted ? JSON.stringify(word.name) : word.name;
  };
  const atom = () => {
    const start = current().start;
    if (match('(')) {
      const alternatives = readAlternatives(true);
      require(')');
      return { kind: 'group', alternatives, start };
    }
    const token = tokens[cursor++];
    if (token.kind === 'name') return { kind: /^[A-Z][A-Z0-9_]*$/.test(token.value) ? 'token' : 'rule', name: token.value, start };
    if (token.kind === 'literal') return { kind:'literal', name:token.value, quoted:true, start };
    if (['eof','define','{','}','|',')','*','+','?','...','<','>'].includes(token.kind)) fail(`Expected grammar term, found ${token.value || 'end of grammar'}`);
    return { kind:'literal', name:token.value, quoted:false, start };
  };
  const readWord = () => {
    let word = atom();
    while (['?','*','+','...'].includes(current().kind)) {
      const quantifier = tokens[cursor++].kind;
      let delimiter = quantifier === '...' ? {kind:'token',name:'COMMA',start:word.start} : null, delimiterExplicit = false;
      if (match('<')) {
        if (quantifier !== '...') fail('A delimiter is allowed only after ...');
        delimiter = atom(); require('>'); delimiterExplicit = true;
      }
      word = { kind:'repeat', quantifier, word, delimiter, delimiterExplicit, start:word.start };
    }
    return word;
  };
  function readAlternatives(group = false) {
    const alternatives = [];
    do {
      const start = current().start, words = [];
      while (!['|',')','{','eof'].includes(current().kind) && !(isDefinition() && !group)) words.push(readWord());
      if (!words.length) fail('An alternative must contain at least one term (use an optional term for an empty match)');
      const meta = current().kind === '{' ? metadata() : [];
      const expression = words.map(stringify).join(' ');
      const record = { id:expressions.length, words, tag:meta[0] ?? null, metadata:meta, expression, start, alternative:alternatives.length, first:new Set(), nullable:false };
      expressions.push(record); alternatives.push(record);
    } while (match('|'));
    return alternatives;
  }
  while (current().kind !== 'eof') {
    const name = require('name'), meta = current().kind === '{' ? metadata() : [];
    require('define');
    if (/^[A-Z][A-Z0-9_]*$/.test(name.value)) {
      if (meta.length) fail('Token tags belong after the regular expression');
      const literal = require('regex'), lastSlash = literal.value.lastIndexOf('/');
      let regex;
      try { regex = new RegExp(literal.value.slice(1,lastSlash),literal.value.slice(lastSlash+1)); }
      catch (error) { throw new GrammarError(`Invalid token expression: ${error.message}`,source,literal.start,literal.end); }
      let tag = null;
      if (match('(')) { tag = require('name').value; require(')'); }
      else if (current().kind === 'name' && !isDefinition()) tag = tokens[cursor++].value;
      definitions.push(new TokenDefinition(name.value, regex, tag));
    } else {
      if (meta.length > 1) fail('Rule metadata must contain one tag');
      rules.push({ id:rules.length, name:name.value, tag:meta[0] ?? null, alternatives:readAlternatives(), first:new Set(), nullable:false, start:name.start });
    }
  }
  if (!rules.length) fail('Grammar must define at least one rule');
  if (definitions.length && options.tokens?.length) throw new Error('Provide token definitions in the grammar or options, not both.');
  const roleTags=new Set(['stmt','sl','block','exp','stmt_exp','var']);
  for(const rule of rules){
    const role=rule.alternatives.find(exp=>roleTags.has(exp.tag));
    if(role){
      if(rule.tag||rule.alternatives.some(exp=>exp.tag!==role.tag||exp.metadata.length!==1))throw new GrammarError(`Move role tag ${role.tag} to rule ${rule.name}`,source,role.start);
      rule.tag=role.tag;for(const exp of rule.alternatives){exp.tag=null;exp.metadata=[];}
    }
  }
  const tokenDefinitions=definitions.length?definitions.slice():(options.tokens||[]).slice();
  const literalNames=new Set(tokenDefinitions.map(x=>x.type)),literalValues=new Set();
  const addLiteral=word=>{
    if(word.kind==='repeat'){addLiteral(word.word);if(word.delimiter)addLiteral(word.delimiter);return;}
    if(word.kind!=='literal'||!word.quoted)return;
    if(!word.name.length)throw new GrammarError('A quoted literal cannot be empty',source,word.start);
    if(literalValues.has(word.name))return;literalValues.add(word.name);
    let id=literalNames.size,name='GF_LITERAL_'+id;
    while(literalNames.has(name))name='GF_LITERAL_'+(++id);
    literalNames.add(name);tokenDefinitions.push(new TokenDefinition(name,new RegExp(word.name.replace(/[.*+?^${}()|[\]\\]/g,'\\$&'))));
  };
  for(const exp of expressions)for(const word of exp.words)addLiteral(word);
  const lexer = new Lexer(tokenDefinitions, options);
  const byName = new Map();
  for (const rule of rules) {
    if (byName.has(rule.name)) throw new GrammarError(`Duplicate rule name: ${rule.name}`,source,rule.start);
    byName.set(rule.name,rule);
  }
  const visitWords = (words, fn) => { for (const word of words) { fn(word); if (word.kind === 'group') for (const exp of word.alternatives) visitWords(exp.words,fn); else if (word.kind === 'repeat') visitWords([word.word,...(word.delimiter ? [word.delimiter] : [])],fn); } };
  for (const rule of rules) for (const exp of rule.alternatives) visitWords(exp.words, word => {
    if (word.kind === 'rule') {
      const target = byName.get(word.name);
      if (!target) throw new GrammarError(`Unknown rule: ${word.name}`,source,word.start);
      word.ref = target.id;
    } else if (word.kind === 'token') {
      const id = lexer.tokenIds.get(word.name);
      if (id === undefined) throw new GrammarError(`Unknown token: ${word.name}`,source,word.start);
      word.ref = id;
      word.keep = lexer.tokenDefinitions[id].tag !== null && lexer.tokenDefinitions[id].tag !== 'IGNORE' || lexer.parseTokenFunctions.has(word.name);
    }
    word.first = new Set(); word.nullable = false;
  });
  const union = (target, values) => { let changed=false;for (const x of values) if (!target.has(x)) {target.add(x);changed=true;}return changed; };
  const updateWord = word => {
    let changed = false, nullable = false;
    switch (word.kind) {
      case 'token': changed = union(word.first,['t:'+word.ref]); break;
      case 'literal': changed = union(word.first,['v:'+word.name]); break;
      case 'rule': changed = union(word.first,rules[word.ref].first); nullable = rules[word.ref].nullable; break;
      case 'group':
        for(const exp of word.alternatives){ changed=updateExpression(exp)||changed; changed=union(word.first,exp.first)||changed; nullable ||= exp.nullable; }
        break;
      case 'repeat':
        changed=updateWord(word.word)||changed;changed=union(word.first,word.word.first)||changed;
        if(word.delimiter)changed=updateWord(word.delimiter)||changed;
        nullable=word.quantifier!=='+'||word.word.nullable;break;
    }
    if(nullable&&!word.nullable){word.nullable=true;changed=true;}
    return changed;
  };
  function updateExpression(exp) {
    let changed=false, nullable=true;
    for(const word of exp.words){changed=updateWord(word)||changed;if(nullable)changed=union(exp.first,word.first)||changed;nullable&&=word.nullable;}
    if(nullable&&!exp.nullable){exp.nullable=true;changed=true;}
    return changed;
  }
  let changed;
  do { changed=false;for(const rule of rules)for(const exp of rule.alternatives){changed=updateExpression(exp)||changed;changed=union(rule.first,exp.first)||changed;if(exp.nullable&&!rule.nullable){rule.nullable=true;changed=true;}} } while(changed);
  const leadingRules = word => {
    if(word.kind==='rule')return [word.ref];
    if(word.kind==='repeat')return leadingRules(word.word);
    if(word.kind==='group')return word.alternatives.flatMap(exp=>leadingSequence(exp.words));
    return [];
  };
  const leadingSequence = words => {const ids=[];for(const word of words){ids.push(...leadingRules(word));if(!word.nullable)break;}return ids;};
  const edges=rules.map(rule=>rule.alternatives.flatMap(exp=>leadingSequence(exp.words))), marks=new Uint8Array(rules.length), path=[];
  const checkRecursion = id => {
    if(marks[id]===2)return;
    if(marks[id]===1)throw new GrammarError(`Left recursion: ${[...path.slice(path.indexOf(id)),id].map(x=>rules[x].name).join(' -> ')}`,source,rules[id].start);
    marks[id]=1;path.push(id);for(const child of edges[id])checkRecursion(child);path.pop();marks[id]=2;
  };
  for(const rule of rules)checkRecursion(rule.id);
  for(const rule of rules)for(const exp of rule.alternatives)visitWords(exp.words,word=>{
    if(word.kind==='repeat'&&word.quantifier!=='?'&&word.word.nullable)throw new GrammarError('Repeated term can match empty input',source,word.start);
    if(word.kind==='repeat'&&word.delimiter?.nullable)throw new GrammarError('List delimiter can match empty input',source,word.start);
  });
  for(const rule of rules){
    rule.memoize=false;
    for(let i=0;i<rule.alternatives.length;i++)for(let j=i+1;j<rule.alternatives.length;j++){
      const left=rule.alternatives[i],right=rule.alternatives[j];
      if(left.nullable||right.nullable||Array.from(left.first).some(key=>right.first.has(key))||Array.from(left.first).some(key=>key.startsWith('v:'))||Array.from(right.first).some(key=>key.startsWith('v:')))rule.memoize=true;
    }
  }
  for(const exp of expressions){
    exp.expected=Array.from(exp.first,key=>key.startsWith('t:')?lexer.tokenDefinitions[Number(key.slice(2))].type:JSON.stringify(key.slice(2)));
    exp.firstTokenIds=new Set(Array.from(exp.first).filter(x=>x.startsWith('t:')).map(x=>Number(x.slice(2))));
    exp.firstValues=new Set(Array.from(exp.first).filter(x=>x.startsWith('v:')).map(x=>x.slice(2)));
  }
  const refreshCaptures=()=>{
    const transforms=options.transforms;
    const hasTransform=key=>Object.prototype.toString.call(transforms)==='[object Map]'?transforms.has(key):transforms&&Object.prototype.hasOwnProperty.call(transforms,key);
    for(const rule of rules){
      rule.significant=!!rule.tag;
      for(const exp of rule.alternatives){
        exp.owner=rule;
        exp.preserve=!!options.functions?.some(fn=>fn.ruleName===rule.name&&fn.expressionString===exp.expression)||hasTransform(rule.name)||hasTransform(rule.name+':'+exp.expression)||hasTransform('tag:'+exp.tag);
        rule.significant||=!!exp.tag||!!exp.preserve;
      }
    }
    const hasCapture=word=>{
      if(word.kind==='token'){const tag=lexer.tokenDefinitions[word.ref].tag;return tag!==null&&tag!=='IGNORE'||lexer.parseTokenFunctions.has(word.name)||hasTransform('token:'+word.name);}
      if(word.kind==='literal')return options.keepLiterals===true;
      if(word.kind==='rule')return rules[word.ref].significant;
      if(word.kind==='repeat')return hasCapture(word.word);
      return word.alternatives.some(exp=>exp.words.some(hasCapture));
    };
    let progress;
    do{progress=false;for(const rule of rules)if(!rule.significant&&rule.alternatives.some(exp=>exp.words.some(hasCapture))){rule.significant=true;progress=true;}}while(progress);
    for(const rule of rules)for(const exp of rule.alternatives)visitWords(exp.words,word=>{word.keep=hasCapture(word);});
    for(const exp of expressions){
      exp.captureCount=exp.words.reduce((total,word)=>total+(word.keep?1:0),0);
      exp.fallbackCapture=!exp.captureCount&&!exp.tag&&!gfExecutionTags.has(exp.owner?.tag);
      exp.outputCount=exp.captureCount||(exp.fallbackCapture?exp.words.length:0);
    }
    const inferredRoles=new Map();
    const roleOfRule=(id,seen)=>{
      const rule=rules[id];
      if(roleTags.has(rule.tag))return rule.tag;
      if(inferredRoles.has(id))return inferredRoles.get(id);
      if(seen.has(id))return null;
      seen=new Set(seen);seen.add(id);
      const alternatives=rule.alternatives.map(exp=>rolesOfExpression(exp,seen));
      const first=alternatives[0];
      const role=typeof first==='string'&&alternatives.every(x=>x===first)?first:null;
      inferredRoles.set(id,role);return role;
    };
    const rolesOfExpression=(exp,seen)=>{
      const roles=exp.words.filter(word=>word.keep||exp.fallbackCapture).map(word=>roleOfWord(word,seen));
      return roles.length===1?roles[0]:roles;
    };
    const roleOfWord=(word,seen=new Set())=>{
      if(word.kind==='rule')return roleOfRule(word.ref,seen);
      if(word.kind==='repeat')return Object.freeze({[word.quantifier==='?'?'optional':'repeat']:roleOfWord(word.word,seen)});
      if(word.kind==='group'){
        const alternatives=word.alternatives.map(exp=>rolesOfExpression(exp,seen));
        return alternatives.every(x=>JSON.stringify(x)===JSON.stringify(alternatives[0]))?alternatives[0]:null;
      }
      return null;
    };
    const freezeRole=role=>{if(Array.isArray(role)){role.forEach(freezeRole);Object.freeze(role);}else if(role&&typeof role==='object')Object.values(role).forEach(freezeRole);return role;};
    for(const rule of rules)for(const exp of rule.alternatives){
      const roles=Object.freeze(exp.words.filter(word=>word.keep||exp.fallbackCapture).map(word=>freezeRole(roleOfWord(word))));
      const tag=exp.tag??(gfExecutionTags.has(rule.tag)?rule.tag:null);
      exp.nodeDefinition=Object.freeze({rule:rule.name,ruleTag:rule.tag,tag,metadata:Object.freeze(exp.metadata),alternative:exp.alternative,expression:exp.expression,roles});
    }
  };
  refreshCaptures();
  return { source, rules, byName, expressions, lexer, refreshCaptures };
}
