let TokenDefinition = class TokenDefinition {
  constructor(type, regex, tag = null) {
    if (typeof type !== 'string' || !/^[A-Z][A-Z0-9_]*$/.test(type)) throw new TypeError('Token type must be an uppercase identifier.');
    if (Object.prototype.toString.call(regex) !== '[object RegExp]') throw new TypeError(`Token ${type} needs a regular expression.`);
    if (tag !== null && typeof tag !== 'string') throw new TypeError('Token tag must be a string or null.');
    this.type = type; this.regex = regex; this.tag = tag;
    Object.freeze(this);
  }
};

// These patterns inspect text before the cursor. Legacy token rules ran on the
// remaining substring, so retain that context for these uncommon patterns only.
function gfRegexNeedsSlice(source){
  let bracket=false;
  for(let i=0;i<source.length;i++){
    const c=source[i];
    if(c==='\\'){if(!bracket&&(source[i+1]==='b'||source[i+1]==='B'))return true;i++;continue;}
    if(c==='['){bracket=true;continue;}
    if(c===']'){bracket=false;continue;}
    if(!bracket&&(c==='^'||source.startsWith('(?<=',i)||source.startsWith('(?<!',i)))return true;
  }
  return false;
}
function gfCaptureCount(source){
  let count=0,bracket=false;
  for(let i=0;i<source.length;i++){
    if(source[i]==='\\'){i++;continue;}
    if(source[i]==='['){bracket=true;continue;}
    if(source[i]===']'){bracket=false;continue;}
    if(!bracket&&source[i]==='('&&source[i+1]!=='?')count++;
  }
  return count;
}
const gfTokenNode=class{
  constructor(definition,value,raw,start,end){this.definition=definition;this.value=value;this.raw=raw;this.start=start;this.end=end;}
  get kind(){return 'token';}get type(){return this.definition.type;}get id(){return this.definition.id;}get tag(){return this.definition.tag;}
  toJSON(){return{kind:'token',type:this.type,id:this.id,tag:this.tag,value:this.value,raw:this.raw,start:this.start,end:this.end};}
};

let Lexer = class Lexer {
  constructor(definitions = [], options = {}) {
    if (!Array.isArray(definitions)) throw new TypeError('Token definitions must be an array.');
    this.parseTokenFunctions = new Map(options.parseTokens || []);
    const all = definitions.map(d => d instanceof TokenDefinition ? d : new TokenDefinition(d.type, d.regex, d.tag ?? null));
    const names = new Set();
    for (const definition of all) {
      if (names.has(definition.type)) throw new Error(`Duplicate token type: ${definition.type}`);
      names.add(definition.type);
    }
    if (options.defaults !== false) {
      for (const definition of [new TokenDefinition('COMMA', /,/), new TokenDefinition('WHITESPACE', /\s+/, 'IGNORE'), new TokenDefinition('SYMBOL', /[^a-zA-Z0-9_\s:|()*+?'"`;]/)]) {
        if (!names.has(definition.type)) { all.push(definition); names.add(definition.type); }
      }
    }
    this.tokenDefinitions = Object.freeze(all);
    const entries = all.map((definition, id) => {
      const flags = definition.regex.flags.replace(/[gy]/g, '');
      const sliced = gfRegexNeedsSlice(definition.regex.source);
      return { definition, id, nodeDefinition:Object.freeze({type:definition.type,id,tag:definition.tag}), sliced, flags, regex: new RegExp(definition.regex.source, flags + (sliced ? '' : 'y')) };
    });
    this.nodeDefinitions=Object.freeze(entries.map(entry=>entry.nodeDefinition));
    this.entries=[];
    for(let i=0;i<entries.length;){
      const entry=entries[i++], block=[entry];
      const mergeable=e=>!e.sliced&&!e.flags.includes('v')&&!/\\[1-9]|\\k<|\(\?<[^=!]/.test(e.definition.regex.source);
      if(mergeable(entry))while(i<entries.length&&entries[i].flags===entry.flags&&mergeable(entries[i]))block.push(entries[i++]);
      if(block.length===1){this.entries.push(entry);continue;}
      let capture=1;
      const captures=block.map(e=>{const at=capture;capture+=1+gfCaptureCount(e.definition.regex.source);return at;});
      this.entries.push({regex:new RegExp(block.map(e=>'('+e.definition.regex.source+')').join('|'),entry.flags+'y'),sliced:false,block,captures});
    }
    this.tokenIds = new Map(all.map((d, i) => [d.type, i]));
    this.numeric = options.numeric || 'number';
    if(typeof this.numeric!=='function'&&!['number','fraction','bigNumber'].includes(this.numeric))throw new TypeError('Numeric token domain must be number, fraction, bigNumber, or a converter.');
  }

  setParseTokenFunction(type, fn) {
    if (!this.tokenIds.has(type)) throw new Error(`Unknown token type: ${type}`);
    if (typeof fn !== 'function') throw new TypeError('Token parser must be a function.');
    this.parseTokenFunctions.set(type, fn);
    return this;
  }

  tokenize(source) {
    if (typeof source !== 'string') throw new TypeError('Source must be a string.');
    const tokens = [], entries = this.entries;
    let offset = 0;
    while (offset < source.length) {
      let found = false, tail;
      for (let i = 0; i < entries.length; i++) {
        let entry = entries[i];
        let match;
        if (entry.sliced) {
          if (tail === undefined) tail = source.slice(offset);
          match = entry.regex.exec(tail);
          if (match && match.index !== 0) match = null;
        } else {
          entry.regex.lastIndex = offset;
          match = entry.regex.exec(source);
        }
        if (match === null) continue;
        if(entry.block){let selected=0;while(match[entry.captures[selected]]===undefined)selected++;entry=entry.block[selected];}
        const raw = match[0], start = offset;
        if (!raw.length) throw new GrammarError(`Token ${entry.definition.type} matched empty input`, source, offset, offset, { token: entry.definition.type });
        offset += raw.length;
        found = true;
        if (entry.definition.tag !== 'IGNORE') {
          tokens.push(new gfTokenNode(entry.nodeDefinition,raw,raw,start,offset));
        }
        break;
      }
      if (!found) throw new GrammarError(`Unexpected character ${JSON.stringify(source[offset])}`, source, offset, offset + 1);
    }
    return tokens;
  }

  convert(token, source, numeric=this.numeric) {
    const custom = this.parseTokenFunctions.get(token.type);
    if (custom) return new gfTokenNode(token.definition,custom(token),token.raw,token.start,token.end);
    let value = token.raw;
    switch (token.tag) {
      case 'int':
      case 'float':
        if (typeof numeric === 'function') value = numeric(token.raw, token.tag);
        else if (numeric === 'fraction'||numeric==='bigNumber') value = RF.Expressions.literal(token.raw,numeric);
        else {
          value = Number(token.raw);
          if (!Number.isFinite(value) || token.tag === 'int' && !Number.isSafeInteger(value)) throw new GrammarError(`Numeric token ${token.raw} is outside the supported ${token.tag} range`, source, token.start, token.end);
        }
        break;
      case 'bool': value = token.raw === 'true'; break;
      case 'string': value = token.raw.slice(1, -1); break;
    }
    return value === token.value ? token : new gfTokenNode(token.definition,value,token.raw,token.start,token.end);
  }
};
GF.TokenDefinition = TokenDefinition;
GF.Lexer = Lexer;
