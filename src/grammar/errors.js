/** A grammar or input failure with stable, zero-based source offsets. */
let GrammarError = class GrammarError extends SyntaxError {
  constructor(message, source = '', start = 0, end = start, details = {}) {
    const offset = Math.max(0, Math.min(start, source.length));
    let line = 1, lineStart = 0;
    for (let i = 0; i < offset; i++) {
      const c=source.charCodeAt(i);
      if(c===13){line++;lineStart=i+1;}
      else if(c===10){if(i===0||source.charCodeAt(i-1)!==13)line++;lineStart=i+1;}
    }
    const column = offset - lineStart + 1;
    super(`${message} (${line}:${column})`);
    this.name = 'GrammarError';
    this.sourceStart = this.start = offset;
    this.sourceEnd = this.end = Math.max(offset, end);
    this.line = line;
    this.column = column;
    Object.assign(this, details);
  }
};
GF.GrammarError = GrammarError;
