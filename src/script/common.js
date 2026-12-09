// ScriptForge compiles once; a run owns only lexical slots, operand stacks and PCs.
const sfUninitialized = Object.freeze({ kind: 'ScriptForge.uninitialized' });
const sfLocalName = /^[a-z][A-Za-z0-9_$]*$/;
const sfGlobalName = /^[A-Z][A-Za-z0-9_$]*$/;
const sfName = /^[A-Za-z][A-Za-z0-9_$]*$/;
const sfEmptyNode = Object.freeze({ empty: true, exec: () => undefined });
const sfOwn = (object, key) => Object.prototype.hasOwnProperty.call(object, key);
const sfArray = (value, label = 'Array') => {
  if (!Array.isArray(value) || Reflect.ownKeys(value).length !== value.length + 1)
    throw new TypeError(`${label} must be a dense array without extra properties.`);
  for (let i = 0; i < value.length; i++) {
    const descriptor = Object.getOwnPropertyDescriptor(value, String(i));
    if (!descriptor || !sfOwn(descriptor, 'value') || !descriptor.enumerable)
      throw new TypeError(`${label} must contain enumerable data elements.`);
  }
  return value;
};
const sfFields = (value, fields, label = 'Compiled script checkpoint') => {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      ![Object.prototype, null].includes(Object.getPrototypeOf(value)) ||
      Reflect.ownKeys(value).length !== fields.length || fields.some(key => {
        const descriptor = Object.getOwnPropertyDescriptor(value, key);
        return !descriptor || !descriptor.enumerable || !sfOwn(descriptor, 'value');
      })) throw new TypeError(`Invalid ${label} fields.`);
  return value;
};
const sfInteger = (value, low = 0, high = Number.MAX_SAFE_INTEGER) => Number.isSafeInteger(value) && value >= low && value <= high;
const sfEntries = (value, label = 'Bindings') => {
  if (value instanceof Map) return [...value];
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new TypeError(`${label} must be a Map or a named record.`);
  return Reflect.ownKeys(value).map(key => {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (typeof key !== 'string' || !descriptor.enumerable || !sfOwn(descriptor, 'value'))
      throw new TypeError(`${label} require enumerable string data fields.`);
    return [key, descriptor.value];
  });
};
const sfClock = () => globalThis.performance?.now() ?? Date.now();

let ScriptError = class ScriptError extends Error {
  constructor(message, source = '', position = 0, scriptName = 'Script', cause) {
    const before = source.slice(0, position);
    const lines = before.split(/\r\n|\r|\n/);
    const line = lines.length, column = lines.at(-1).length + 1;
    super(`${scriptName}, line ${line}, column ${column}: ${message}`, { cause });
    this.name = 'ScriptError'; this.source = source; this.position = this.sourceStart = position;
    this.line = line; this.column = column; this.scriptName = scriptName;
    this.scriptLocation = Object.freeze({ line, column });
  }
};

let PlayerDecision = class PlayerDecision {
  constructor(player, prompt, choices) {
    sfArray(choices, 'Decision choices');
    if (typeof player !== 'string' || !player || typeof prompt !== 'string' || !prompt ||
        !choices.length || choices.some(choice => typeof choice !== 'string' || !choice) || new Set(choices).size !== choices.length)
      throw new TypeError('A decision requires a player, a prompt, and distinct choice IDs.');
    this.player = player; this.prompt = prompt; this.choices = Object.freeze([...choices]); Object.freeze(this);
  }
};

const sfOps = Object.freeze({ CONST: 0, LOAD: 1, GLOBAL: 2, FUNCTION: 3, INIT: 4, STORE: 5, SETGLOBAL: 6,
  POP: 7, DUP: 8, UNARY: 9, BINARY: 10, JUMP: 11, FALSE: 12, TRUE: 13, ENTER: 14, LEAVE: 15,
  CLOSURE: 16, CALL: 17, RETURN: 18, PRINT: 19, ARRAY: 20, OBJECT: 21, MEMBER: 22, METHOD: 23,
  ACTION: 24, AVAILABLE: 25, DECIDE: 26, YIELD: 27, ITER_INIT: 28, ITER_NEXT: 29, ITER_CLOSE: 30,
  CUSTOM: 31, UPDATE: 32, CALLNAME: 33, NOTNULL: 34, OPERATOR: 35 });

const sfDeepFreeze = value => {
  if (!value || typeof value !== 'object' || Object.isFrozen(value)) return value;
  for (const child of Object.values(value)) sfDeepFreeze(child);
  return Object.freeze(value);
};
