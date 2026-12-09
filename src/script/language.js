// The default statement dialect is generic. Applications can provide any tagged Grammar.
const scriptLanguageSource=String.raw`
program : stmt*
stmt {stmt} : FUNCTION var LPAREN var... RPAREN block {func_declare}
 | var LPAREN var... RPAREN block {func_declare}
 | LET var EQUALS exp SEMI? {declare}
 | LET var SEMI? {declare no_value}
 | var EQUALS exp SEMI? {assign no_declare}
 | PRINT LPAREN exp? RPAREN SEMI? {print}
 | PRINT exp SEMI? {print}
 | IF LPAREN exp RPAREN THEN? stmt (ELSE stmt)? {if}
 | IF exp THEN? stmt (ELSE stmt)? {if}
 | WHILE LPAREN exp RPAREN stmt {while}
 | WHILE exp stmt {while}
 | FOREACH LPAREN LET? var (IN | COLON) exp RPAREN stmt {foreach}
 | FOREACH LET? var (IN | COLON) exp stmt {foreach}
 | RETURN exp? SEMI? {return}
 | BREAK SEMI? {break}
 | CONTINUE SEMI? {continue}
 | block
 | exp SEMI?
block {block} : LBRACE stmt* RBRACE
 | BEGIN stmt* END
exp {exp} : exp_or (QUESTION exp COLON exp)? {ternary}
exp_or : exp_and (op_or exp_and)*
exp_and : exp_cmp (op_and exp_cmp)*
exp_cmp : exp_add (op_cmp exp_add)*
exp_add : exp_mul (op_add exp_mul)*
exp_mul : exp_unary (op_mul exp_unary)*
exp_unary : op_unary exp_unary | exp_pow
exp_pow : postfix (op_pow exp_pow)?
postfix : atom suffix* {postfix}
suffix : LPAREN exp... RPAREN {call_suffix}
 | LBRACKET exp RBRACKET {index_suffix}
 | DOT NAME {member_suffix}
atom : num | STRING | BOOL | NIL {null}
 | LPAREN exp RPAREN {par}
 | LBRACKET exp... RBRACKET {array}
 | LBRACE pair... RBRACE {object}
 | available | action
 | YIELD LPAREN exp? RPAREN {yield}
 | INC var {pre_inc} | DEC var {pre_dec}
 | var INC {post_inc} | var DEC {post_dec}
 | var {get}
pair : (NAME | STRING) COLON exp
action : ATSYM NAME (LPAREN exp... RPAREN)? {action}
available : ATSYM NAME (AVAILABLE | QUESTION) (LPAREN exp... RPAREN)? {available}
op_or : OR {||}
op_and : AND {&&}
op_cmp : EQ {==} | NE {!=} | LTE {<=} | GTE {>=} | LT {<} | GT {>}
op_add : ADD {+} | SUB {-}
op_mul : MUL {*} | DIV {/} | MOD {%}
op_unary : NOT {!} | SUB {-#} | ADD {+#}
op_pow : POW {^}
num : FLOAT | INT
var {var} : NAME
COMMENT_H : /#.*$/m (IGNORE)
COMMENT_S : /\/\/.*$/m (IGNORE)
COMMENT_B : /\/\*[\s\S]*?\*\// (IGNORE)
FUNCTION : /(?:function|fn)(?![A-Za-z0-9_$])/
LET : /(?:let|const|var)(?![A-Za-z0-9_$])/
PRINT : /print(?![A-Za-z0-9_$])/
IF : /if(?![A-Za-z0-9_$])/
THEN : /then(?![A-Za-z0-9_$])/
ELSE : /else(?![A-Za-z0-9_$])/
WHILE : /while(?![A-Za-z0-9_$])/
FOREACH : /(?:foreach|for)(?![A-Za-z0-9_$])/
IN : /(?:in|of)(?![A-Za-z0-9_$])/
RETURN : /return(?![A-Za-z0-9_$])/
BREAK : /break(?![A-Za-z0-9_$])/
CONTINUE : /continue(?![A-Za-z0-9_$])/
BEGIN : /(?:begin|do)(?![A-Za-z0-9_$])/
END : /end(?![A-Za-z0-9_$])/
YIELD : /yield(?![A-Za-z0-9_$])/
AVAILABLE : /available(?![A-Za-z0-9_$])/
BOOL : /(?:true|false)(?![A-Za-z0-9_$])/ (bool)
NIL : /null(?![A-Za-z0-9_$])/
LPAREN : /\(/
RPAREN : /\)/
LBRACE : /\{/
RBRACE : /\}/
LBRACKET : /\[/
RBRACKET : /\]/
SEMI : /;/
COLON : /:/
COMMA : /,/
DOT : /\./
ATSYM : /@/
QUESTION : /\?/
OR : /\|\|/
AND : /&&/
EQ : /==/
NE : /!=/
LTE : /<=/
GTE : />=/
LT : /</
GT : />/
EQUALS : /=/
INC : /\+\+/
DEC : /--/
ADD : /\+/
SUB : /-/
POW : /(?:\*\*|\^)/
MUL : /\*/
DIV : /\//
MOD : /%/
NOT : /!/
FLOAT : /(?:\d+\.\d*|\.\d+)(?:[eE][+-]?\d+)?/ (float)
INT : /(?:0[bB][01]+|0[oO][0-7]+|0[xX][0-9A-Fa-f]+|\d+(?:[eE][+-]?\d+)?)/ (int)
STRING : /"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/ (string)
NAME : /[A-Za-z_$][A-Za-z0-9_$]*/ (KEEP)
`;
const scriptGrammars=new Map();
const sfScriptGrammar=numericType=>{
  if(!scriptGrammars.has(numericType))scriptGrammars.set(numericType,new Grammar(scriptLanguageSource,{numeric:numericType==='fraction'?'fraction':'number'}));
  return scriptGrammars.get(numericType);
};
const sfScriptMetadata=source=>{
  const marker=/^\s*-{3,}\s*(?:\r\n|\r|\n|$)/m.exec(source);
  if(!marker)return {source,offset:0,metadata:{triggers:['Manual']}};
  const header=source.slice(0,marker.index),metadata={},labels=new Set(['title','description','author','version','triggers','maxexecutiontime']);
  const matches=[...header.matchAll(/^([A-Za-z]+)\s*:\s*/gm)];
  if(!matches.length||header.slice(0,matches[0].index).trim())throw new ScriptError('Invalid script metadata header.',source,0);
  for(let index=0;index<matches.length;index++){const match=matches[index],label=match[1].toLowerCase();if(!labels.has(label))throw new ScriptError(`Unknown metadata label '${match[1]}'.`,source,match.index);if(sfOwn(metadata,label))throw new ScriptError(`Duplicate metadata label '${match[1]}'.`,source,match.index);metadata[label]=header.slice(match.index+match[0].length,matches[index+1]?.index??header.length).trim();}
  if(!metadata.triggers)throw new ScriptError('Script metadata requires Triggers.',source,0);
  metadata.triggers=metadata.triggers.split(/[,\s]+/).filter(Boolean);
  if(metadata.triggers.includes('Manual')&&metadata.triggers.length!==1)throw new ScriptError('Manual scripts cannot use additional triggers.',source,0);
  if(metadata.maxexecutiontime!==undefined){const time=Number(metadata.maxexecutiontime);if(!Number.isFinite(time)||time<=0||time>10000)throw new ScriptError('MaxExecutionTime must be positive and at most 10000 milliseconds.',source,0);metadata.maxExecutionTime=time;}
  const offset=marker.index+marker[0].length;return {source:source.slice(offset),offset,metadata};
};
const sfOffsetAst=(node,offset)=>{
  if(node===null)return null;if(Array.isArray(node))return node.map(child=>sfOffsetAst(child,offset));
  const result=Object.assign(Object.create(Object.getPrototypeOf(node)),node,{start:node.start+offset,end:node.end+offset});if(node.children)result.children=node.children.map(child=>sfOffsetAst(child,offset));return result;
};
