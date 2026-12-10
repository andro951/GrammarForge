/// <reference path="geometry2d.d.ts" />
/// <reference path="levelCurves.d.ts" />
/// <reference path="work.d.ts" />
/** Global script API for application and extension authors. */
declare namespace ReactionForge {
    const version: string;
    type Id = string;
    interface DataIssue {path:string;code:string;message:string}
    class DataValidationError extends Error {readonly issues:ReadonlyArray<DataIssue>}
    class DataSchema {constructor(schema:object,options?:{maxIssues?:number;maxDepth?:number});readonly schema:object;validate(value:unknown,options?:{references?:(domain:string,id:string)=>boolean;path?:string}):{valid:boolean;issues:ReadonlyArray<DataIssue>};assert<T>(value:T,options?:{references?:(domain:string,id:string)=>boolean;path?:string}):T}
    const Extensions:{readonly apiVersion:1;isCalculating():boolean;inTransaction():boolean;consequencesSuppressed():boolean;registerDefinitionType(check:(value:unknown)=>boolean):()=>unknown;requireSnapshotFields<T>(value:T,fields:readonly string[]):T;registerSnapshotOption(source:object,option:SnapshotBinding|undefined):void;snapshotCollectionArray(value:unknown):unknown[]};
    type Disposer = (() => unknown) | {dispose(): unknown};
    type TypeDescriptor = object;
    const VariableType: {
        readonly BOOLEAN: TypeDescriptor; readonly INTEGER: TypeDescriptor; readonly NUMBER: TypeDescriptor;
        readonly STRING: TypeDescriptor; readonly ARRAY: TypeDescriptor; readonly RECORD: TypeDescriptor;
        readonly FRACTION: TypeDescriptor; readonly BIG_NUMBER: TypeDescriptor;
        nullable(type: TypeDescriptor): TypeDescriptor;
        reference(ctor: Function): TypeDescriptor;
    };
    interface Readable<T> {readonly value:T}
    interface Mutable<T> {value:T}
    class VariableBase<T=unknown> implements Readable<T> {protected constructor();readonly name:string;readonly valueType:TypeDescriptor;readonly value:T;subscribe(callback:()=>void):(()=>boolean)&{dispose():boolean};unsubscribe(callback:()=>void):boolean}
    interface SnapshotBinding {group:SnapshotGroup;id:string}
    interface SnapshotSource {readonly snapshotSources:readonly object[];createSnapshotHelper(id:string):SnapshotHelper}
    class Variable<T> extends VariableBase<T> implements Mutable<T> {constructor(name:string,value:T,options:{type:TypeDescriptor,snapshot?:SnapshotBinding});value:T}
    class IntegerVariable extends Variable<number> {constructor(name:string,value:number,options?:{snapshot?:SnapshotBinding})}
    class NumberVariable extends IntegerVariable {}
    class StringVariable extends Variable<string> {constructor(name:string,value:string,options?:{snapshot?:SnapshotBinding})}
    class BooleanVariable extends Variable<boolean> {constructor(name:string,value:boolean,options?:{snapshot?:SnapshotBinding})}
    class DependentVariable<T> extends VariableBase<T> implements Readable<T> {constructor(name:string,calculate:()=>T,options:{type:TypeDescriptor});readonly value:T}
    class ManualVariable<T=unknown> implements Readable<T> {constructor(variable:DependentVariable<T>);readonly value:T;readonly valueType:TypeDescriptor;dispose():void}
    class IntegerDependentVariable extends DependentVariable<number> {constructor(name:string,calculate:()=>number,options?:{type?:TypeDescriptor})}
    class NumberDependentVariable extends DependentVariable<number> {constructor(name:string,calculate:()=>number,options?:{type?:TypeDescriptor})}
    class BooleanDependentVariable extends DependentVariable<boolean> {constructor(name:string,calculate:()=>boolean,options?:{type?:TypeDescriptor})}
    class StringDependentVariable extends DependentVariable<string> {constructor(name:string,calculate:()=>string,options?:{type?:TypeDescriptor})}
    class Scope {add<T>(item:T):T;dispose():void}
    interface LiveSnapshotRecord {readonly id:string;readonly revision:bigint;readonly deleted:false;readonly values:Readonly<Record<string,unknown>>}
    interface DeletedSnapshotRecord {readonly id:string;readonly revision:bigint;readonly deleted:true}
    type SnapshotRecord=LiveSnapshotRecord|DeletedSnapshotRecord;
    class StateSnapshot {private constructor();readonly records:readonly SnapshotRecord[];readonly size:number;readonly empty:boolean}
    class SnapshotGroup {
        private constructor();readonly id:string;readonly manager:SnapshotManager;readonly revision:bigint;readonly size:number;readonly dirty:boolean;readonly isDisposed:boolean;
        markDirty():this;add<H extends SnapshotHelper>(helper:H,options?:{sources?:readonly object[]}):H;track(id:string,source:object):SnapshotHelper;remove(id:string,expectedHelper?:SnapshotHelper):boolean;
    }
    class SnapshotManager {
        readonly size:number;readonly dirtyCount:number;readonly readyCount:number;readonly pendingCount:number;readonly isDisposed:boolean;
        registerRestoreValidator(id:string,validate:(manager:SnapshotManager)=>boolean|string|void):Disposer;lockMutations(message?:string):{dispose():boolean};createGroup(id:string):SnapshotGroup;getGroup(id:string):SnapshotGroup|undefined;removeGroup(id:string):boolean;
        captureGroups(groups:Iterable<string|SnapshotGroup>):StateSnapshot;captureDirty():StateSnapshot;captureAll():StateSnapshot;
        beginSave(groups?:Iterable<string|SnapshotGroup>):StateSnapshot;completeSave(snapshot:StateSnapshot):boolean;failSave(snapshot:StateSnapshot):boolean;
        restore(records:unknown,options?:{clean?:boolean}):number;dispose():void;
    }
    class SeededRandom implements SnapshotSource {
        constructor(seed:number|string|bigint,options?:{snapshot?:SnapshotBinding;beforeMutation?:()=>void});readonly state:readonly number[];readonly snapshotSources:readonly object[];
        createSnapshotHelper(id:string):SnapshotHelper;restore(state:readonly number[]):this;nextUint32():number;next():number;integer(minimum:number,maximum:number):number;chance(probability:number):boolean;
        choose<T>(items:readonly T[]):T;weighted<T>(entries:readonly (readonly [T,number])[]):T;shuffle<T>(items:readonly T[]):T[];
    }
    /** Exact Fraction time exposed by EventTimeline. */
    interface TimelineTime {toString():string;toNumber():number;compareTo(value:TimelineTime|number):number}
    interface TimelineEvent {readonly timeline:EventTimeline;readonly time:TimelineTime;readonly priority:number}
    interface TimelineHandle {readonly time:TimelineTime;readonly order:bigint;readonly pending:boolean;cancel():boolean;dispose():boolean}
    interface TimelineEventOptions {priority?:number;failurePolicy?:"retry"|"record"}
    interface FailedTimelineEvent {readonly order:bigint;readonly name:string;readonly time:TimelineTime;readonly payload:unknown;readonly error:string;readonly uncertain:boolean}
    class EventTimeline implements SnapshotSource {
        constructor(options?:{time?:number|TimelineTime;maxEventsPerAdvance?:number;handlers?:Record<string,(payload:unknown,event:TimelineEvent)=>unknown>;snapshot?:SnapshotBinding;beforeMutation?:()=>void});
        readonly now:TimelineTime;readonly time:Readable<TimelineTime>;readonly size:number;readonly nextTime:TimelineTime|null;readonly isDisposed:boolean;readonly snapshotSources:readonly object[];readonly failedEvents:readonly FailedTimelineEvent[];
        createSnapshotHelper(id:string):SnapshotHelper;
        scheduleAt(time:number|TimelineTime,callback:(event:TimelineEvent)=>unknown,options?:TimelineEventOptions):TimelineHandle;
        scheduleAfter(delay:number|TimelineTime,callback:(event:TimelineEvent)=>unknown,options?:TimelineEventOptions):TimelineHandle;
        scheduleNamedAt(time:number|TimelineTime,name:string,payload:unknown,options?:TimelineEventOptions):TimelineHandle;
        scheduleNamedAfter(delay:number|TimelineTime,name:string,payload:unknown,options?:TimelineEventOptions):TimelineHandle;
        cancel(handle:TimelineHandle):boolean;retryFailed(order:bigint):TimelineHandle;discardFailed(order:bigint):boolean;
        advanceTo(time:number|TimelineTime):number;advance(elapsed:number|TimelineTime):number;advanceNext():number;clear():void;dispose():void;
    }
    interface TransactionReceipt<T> {result:T;journal:{undo():unknown;redo():unknown}|null}
    function transaction<T>(fn:()=>T,options?:{record?:boolean}):TransactionReceipt<T>;
    class SnapshotCodec {
        static encodeGraph(value:unknown,options?:{onNode?:(source:object,index:number)=>unknown}):PortableValueGraph;
        static decodeGraph<T=unknown>(value:unknown,options?:{onNode?:(value:object,index:number)=>unknown}):T;
        static cloneGraph<T>(value:T,options?:{onClone?:(source:object,target:object)=>unknown}):T;
        static captureValue<T>(value:T):DocumentReadOnly<T>;static encodeValue(value:unknown):unknown;static decodeValue(value:unknown):unknown;
        static encode(snapshot:unknown):unknown;static decode(payload:unknown,manager?:SnapshotManager|null):unknown;
        static stringify(snapshot:unknown):string;static parse(text:string,manager?:SnapshotManager|null):unknown;
    }
    interface PortableValueGraph {format:"ReactionForge.ValueGraph";version:1;root:unknown;nodes:unknown[]}

    type FractionInput=number|bigint|string|FractionBase;
    abstract class FractionBase {
        static from(value:FractionInput):FractionBase;static parse(source:string):FractionBase;
        readonly numerator:number|bigint;readonly denominator:number|bigint;readonly isZero:boolean;readonly clone:this;
        add(value:FractionInput):FractionBase;subtract(value:FractionInput):FractionBase;multiply(value:FractionInput):FractionBase;divide(value:FractionInput):FractionBase;
        mod(value:FractionInput):FractionBase;pow(value:FractionInput):FractionBase;negative():FractionBase;abs():FractionBase;inverse():FractionBase;
        floor():FractionBase;ceil():FractionBase;round():FractionBase;trunc():FractionBase;sqrt():FractionBase;
        equals(value:FractionInput):boolean;compareTo(value:FractionInput):number;freeze():this;toNumber():number;toBigFraction():BigFraction;compact():FractionBase;toString():string;toJSON():string;
    }
    class Fraction extends FractionBase {constructor(numerator?:number,denominator?:number);readonly numerator:number;readonly denominator:number}
    class BigFraction extends FractionBase {constructor(numerator?:bigint|number,denominator?:bigint|number);readonly numerator:bigint;readonly denominator:bigint;static from(value:FractionInput):BigFraction;static parse(source:string):BigFraction}
    class BigNumber {
        constructor(significand?:number,exponent?:number);static from(value:number|string|BigNumber):BigNumber;static parse(source:string):BigNumber;
        readonly significand:number;readonly exponent:number;readonly isZero:boolean;readonly isNegative:boolean;readonly isFrozen:boolean;readonly clone:BigNumber;
        add(value:number|BigNumber):BigNumber;subtract(value:number|BigNumber):BigNumber;multiply(value:number|BigNumber):BigNumber;divide(value:number|BigNumber):BigNumber;mod(value:number|BigNumber):BigNumber;pow(value:number|BigNumber):BigNumber;
        negative():BigNumber;abs():BigNumber;floor():BigNumber;ceil():BigNumber;round():BigNumber;trunc():BigNumber;sqrt():BigNumber;
        compareTo(value:number|BigNumber):number;equals(value:number|BigNumber):boolean;freeze():this;toNumber():number;toString():string;
    }
    class FractionVariable extends Variable<FractionBase> {constructor(name:string,value:FractionInput,options?:{snapshot?:SnapshotBinding})}
    class FractionDependentVariable extends DependentVariable<FractionBase> {constructor(name:string,calculate:()=>FractionBase,options?:{type?:TypeDescriptor})}
    class BigNumberVariable extends Variable<BigNumber> {constructor(name:string,value:number|BigNumber,options?:{snapshot?:SnapshotBinding})}
    class BigNumberDependentVariable extends DependentVariable<BigNumber> {constructor(name:string,calculate:()=>BigNumber,options?:{type?:TypeDescriptor})}
    interface GlobalVariableReference<T=unknown> {readonly name:string;readonly registry:GlobalVariableRegistry;readonly variable:VariableBase<T>;readonly value:T;read():T;write(value:T):T}
    class GlobalVariableRegistry implements Iterable<[string,VariableBase]> {
        constructor(name?:string);readonly name:string;readonly size:number;
        register<T>(name:string,variable:VariableBase<T>,metadata?:QuantityMetadata):(()=>boolean)&{dispose():boolean};replace<T>(name:string,variable:VariableBase<T>,metadata?:QuantityMetadata):VariableBase;
        remove(name:string,expectedVariable?:VariableBase):boolean;has(name:string):boolean;get<T=unknown>(name:string):VariableBase<T>;
        getMetadata(name:string):Readonly<QuantityMetadata>;read<T=unknown>(name:string):T;write<T>(name:string,value:T):T;reference<T=unknown>(name:string):GlobalVariableReference<T>;
        clear():void;names():IterableIterator<string>;entries():IterableIterator<[string,VariableBase]>;[Symbol.iterator]():IterableIterator<[string,VariableBase]>;
    }
    const Globals:GlobalVariableRegistry;
    type ExpressionNumericType="number"|"fraction"|"bigNumber";
    type NumericValue=number|FractionBase|BigNumber;
    class Resource<V extends NumericValue=number> implements SnapshotSource {
        constructor(name:string,options:{type:TypeDescriptor;initial?:V|number;minimum?:V|number;maximum?:V|number|null;boundsPolicy?:"clamp"|"preserveRatio"|"preserveMissing";rounding?:"nearest"|"floor"|"ceil"|"trunc";regeneration?:{rate:V|number;delay?:number|FractionBase}|null;snapshot?:SnapshotBinding});
        readonly name:string;readonly amountType:TypeDescriptor;readonly amount:V;readonly min:V;readonly max:V|null;readonly available:DependentVariable<V>;readonly fillRatio:DependentVariable<number|null>;readonly snapshotSources:readonly object[];
        createSnapshotHelper(id:string):SnapshotHelper;setAmount(value:V|number,options?:{clamp?:boolean;emitEvents?:boolean}):unknown;gain(value:V|number,options?:{emitEvents?:boolean}):unknown;lose(value:V|number,options?:{emitEvents?:boolean}):unknown;canSpend(value:V|number):boolean;trySpend(value:V|number,options?:{emitEvents?:boolean}):unknown|null;setBounds(minimum:V|number,maximum:V|number|null,options?:object):unknown;setMaximum(maximum:V|number|null,options?:object):unknown;setMinimum(minimum:V|number,options?:object):unknown;reset(options?:{emitEvents?:boolean}):unknown;advance(elapsed:number|FractionBase,options?:{emitEvents?:boolean}):unknown;
    }
    interface QuantityMetadata {displayName?:string;unit?:string;dimension?:string;description?:string}
    interface EquationDisplayToken {readonly kind:string;readonly text:string;readonly source:string;readonly position:number;readonly end:number;readonly identifier?:string}
    interface NumericDomain<V extends NumericValue=NumericValue> {
        readonly type:TypeDescriptor;readonly exact:boolean;readonly zero:V;readonly one:V;
        input(value:NumericValue|bigint):FractionBase|BigNumber;from(value:NumericValue|bigint|string):FractionBase|BigNumber;publish(value:FractionBase|BigNumber):V;approximate(value:FractionBase|BigNumber):number;
        normalize(value:NumericValue|bigint):V;nonnegative(value:NumericValue|bigint):V;
        add(a:NumericValue,b:NumericValue):V;subtract(a:NumericValue,b:NumericValue):V;multiply(a:NumericValue,b:NumericValue):V;divide(a:NumericValue,b:NumericValue):V;
        compare(a:NumericValue,b:NumericValue):number;equal(a:NumericValue,b:NumericValue):boolean;min(a:NumericValue,b:NumericValue):V;max(a:NumericValue,b:NumericValue):V;clamp(value:NumericValue,minimum:NumericValue,maximum?:NumericValue|null):V;
    }
    const Numeric:{forType<V extends NumericValue=NumericValue>(type:TypeDescriptor):NumericDomain<V>;convert(value:NumericValue|bigint|string,type:TypeDescriptor,options?:{approximate?:boolean;rounding?:"floor"|"ceil"|"nearest"|"trunc"|null}):NumericValue;metadata(value?:QuantityMetadata):Readonly<QuantityMetadata>;assertCompatibleUnits(a?:QuantityMetadata,b?:QuantityMetadata):true;format(value:NumericValue,options?:{unit?:string;decimals?:number;scientific?:boolean}):string};

    interface ExpressionNodeBase {readonly position?:number;readonly depth?:number}
    type ExpressionNode=ExpressionNodeBase&(
        {readonly kind:"literal";readonly value:unknown;readonly raw?:string}|
        {readonly kind:"reference";readonly name:string}|
        {readonly kind:"unary";readonly operation:string;readonly child:ExpressionNode}|
        {readonly kind:"binary";readonly operation:string;readonly left:ExpressionNode;readonly right:ExpressionNode}|
        {readonly kind:"conditional";readonly condition:ExpressionNode;readonly whenTrue:ExpressionNode;readonly whenFalse:ExpressionNode}|
        {readonly kind:"call";readonly callee:ExpressionNode;readonly args:readonly ExpressionNode[]}|
        {readonly kind:"member";readonly object:ExpressionNode;readonly property:string|ExpressionNode;readonly computed:boolean}|
        {readonly kind:"array";readonly elements:readonly ExpressionNode[]}|
        {readonly kind:"object";readonly entries:readonly {readonly key:string;readonly value:ExpressionNode}[]});
    type ExpressionBindings=Record<string,unknown>|ReadonlyMap<string,unknown>|((name:string)=>unknown);
    interface ExpressionOptions {name?:string;source?:string;numericType?:ExpressionNumericType;globals?:GlobalVariableRegistry;functions?:Record<string,(...args:any[])=>unknown>|ReadonlyMap<string,(...args:any[])=>unknown>;constants?:Record<string,unknown>|ReadonlyMap<string,unknown>;localNames?:readonly string[];resolveLocal?:(name:string,bindings:ExpressionBindings)=>unknown;strictBoolean?:boolean;maxSourceLength?:number;maxTokens?:number;maxDepth?:number}
    class ExpressionError extends Error {readonly expressionName:string;readonly source:string;readonly position:number;readonly line:number;readonly column:number}
    class EquationError extends ExpressionError {readonly equationName:string}
    class CompiledExpression<T=unknown> {constructor(sourceOrAst:string|ExpressionNode,options?:ExpressionOptions);readonly name:string;readonly source:string;readonly ast:ExpressionNode;readonly numericType:ExpressionNumericType;readonly globals:GlobalVariableRegistry;readonly globalNames:readonly string[];readonly localNames:readonly string[];evaluate(bindings?:ExpressionBindings):T}
    function compileExpression<T=unknown>(sourceOrAst:string|ExpressionNode,options?:ExpressionOptions):CompiledExpression<T>;
    const Expressions:{parse(source:string,options?:ExpressionOptions):ExpressionNode;compile:typeof compileExpression;literal(raw:string,numericType?:ExpressionNumericType):NumericValue;unary(operation:string,value:unknown):unknown;binary(operation:string,left:unknown,right:unknown):unknown;truthy(value:unknown):boolean;getFunction(name:string):((...args:any[])=>unknown)|undefined};
    type EquationValue=NumericValue|boolean;
    interface EquationParameter extends QuantityMetadata {name:string;type?:ExpressionNumericType|"boolean";defaultValue?:EquationValue}
    interface EquationOptions {metadata?:Record<string,string|QuantityMetadata>|ReadonlyMap<string,string|QuantityMetadata>;quantity?:QuantityMetadata;type?:ExpressionNumericType|"boolean";numericType?:ExpressionNumericType;globals?:GlobalVariableRegistry;variables?:Record<string,EquationValue|Readable<EquationValue>|(()=>EquationValue)>|ReadonlyMap<string,EquationValue|Readable<EquationValue>|(()=>EquationValue)>;parameters?:readonly(string|EquationParameter)[];constants?:Record<string,EquationValue|string>|ReadonlyMap<string,EquationValue|string>;equations?:Record<string,Equation>|ReadonlyMap<string,Equation>}
    class Equation<T extends EquationValue=EquationValue> {
        constructor(name:string,source:string,options?:EquationOptions);static create(name:string,source:string,options?:EquationOptions):Equation;
        readonly name:string;readonly source:string;readonly equationString:string;readonly type:ExpressionNumericType|"boolean";readonly numericType:ExpressionNumericType;readonly globals:GlobalVariableRegistry;
        readonly parameterNames:string[];readonly variableNames:string[];readonly globalNames:readonly string[];readonly value:T;readonly treeValue:T;
        evaluate(args?:Record<string,EquationValue>|readonly EquationValue[],overrides?:EquationOptions["variables"]):T;getValue(...args:EquationValue[]):T;getTreeValue(...args:EquationValue[]):T;
        getValueNewVariables(variables:EquationOptions["variables"]|readonly VariableBase[],...args:EquationValue[]):T;getTreeValueNewVariables(variables:EquationOptions["variables"]|readonly VariableBase[],...args:EquationValue[]):T;
        format(options?:{style?:"text"|"html";operators?:boolean}):string;displayTokens(options?:{operators?:boolean}):readonly EquationDisplayToken[];readonly quantity?:Readonly<QuantityMetadata>;
        toVariable(name?:string,args?:Record<string,EquationValue>|readonly EquationValue[]|(()=>Record<string,EquationValue>|readonly EquationValue[])):DependentVariable<T>;toString():string;
    }
    class NumberEquation extends Equation<number>{}
    class FractionEquation extends Equation<FractionBase>{}
    class BigNumberEquation extends Equation<BigNumber>{}
    class BooleanEquation extends Equation<boolean>{}
    type PersistenceStatus = "unsaved"|"queued"|"saved"|"failed"|"uncertain";
    interface CommitTicket {readonly id:string;readonly sequence:bigint;readonly durable:Promise<unknown>;readonly status:PersistenceStatus;readonly failure:Error|null}
    type CommitAttempt = Promise<unknown>&{readonly ticket:CommitTicket};
    interface CapturedCommit<T=unknown> extends TransactionReceipt<T> {readonly committed:true;readonly observerError:Error|null;readonly save:CommitAttempt;readonly ticket:CommitTicket}
    interface CommitCaptureOptions<T,C,P=C> {capture:(result:T)=>C;prepare?:(capture:C)=>P|Promise<P>;record?:boolean;onCaptured?:(ticket:CommitTicket)=>void;acknowledge?:((payload:P,id:string)=>unknown)|null}
    class OrderedCommitQueue<P=unknown> {
        constructor(options:{write:(payload:P,id:string)=>unknown|Promise<unknown>;readReceipt?:((id:string)=>boolean|Promise<boolean>)|null;sessionId?:string});
        readonly pendingCount:number;readonly issuedThrough:bigint;readonly durableThrough:bigint;readonly blocked:Error|null;readonly isClosed:boolean;readonly lastStatusObserverError:Error|null;
        commit<T,C>(execute:()=>T,options:CommitCaptureOptions<T,C,P>):CapturedCommit<T>;
        enqueue(prepare:()=>P|Promise<P>,options?:{acknowledge?:((payload:P,id:string)=>unknown)|null}):CommitAttempt;
        retry():Promise<unknown>;savedThrough(sequence?:bigint):Promise<unknown>;close():Promise<unknown>;
    }
    type PersistentActionState = "pending"|"waiting"|"committed"|"cancelled"|"reversed";
    interface PersistentFollowUp {readonly id:string;readonly name:string;readonly definitionVersion:number;readonly args:unknown;readonly state:"pending"|"failed"|"completed"|"cancelled";readonly result:unknown;readonly error:string|null}
    interface PersistentActionRecord {readonly schemaVersion:number;readonly definitionVersion:number;readonly id:string;readonly name:string;readonly args:unknown;readonly step:number;readonly state:PersistentActionState;readonly progress:unknown;
        readonly decision:{readonly id:string;readonly choices:readonly string[];readonly data:unknown}|null;readonly responses:readonly {step:number;decisionId:string;choice:string;resultState:string;outcome:unknown}[];readonly outcome:unknown;readonly followUps:readonly PersistentFollowUp[]}
    type PersistentTransition = {state:"waiting";progress:unknown;choices:string[];data:unknown}|{state:"committed";outcome:unknown;followUps:{id:string;name:string;args:unknown}[]};
    interface PersistentActionBinding {readonly key:string;readonly source:Mutable<PersistentActionRecord>;validate:(value:unknown)=>PersistentActionRecord}
    interface ActionPersistenceAdapter {commit<T>(binding:PersistentActionBinding,execute:()=>T,options:{onCaptured:(ticket:CommitTicket)=>void}):CapturedCommit<T>;status(binding:PersistentActionBinding,ticket:CommitTicket|null):PersistenceStatus;registerLoaded?(binding:PersistentActionBinding):void;validateRegistration?(binding:PersistentActionBinding):void}
    type PersistentActionReceipt<T=unknown> = (CapturedCommit<T>&{readonly record:PersistentActionRecord;readonly duplicate:false})|{readonly record:PersistentActionRecord;readonly duplicate:true;readonly ticket:CommitTicket|null;readonly response:unknown};
    interface PersistentFollowUpContext<C=unknown> {readonly signal:AbortSignal;readonly occurrenceId:string;readonly context:C;reportProgress(value:unknown):void;checkpoint(update:(args:unknown,record:PersistentActionRecord)=>unknown):CapturedCommit<unknown>&{readonly record:PersistentActionRecord;readonly duplicate:false}}
    interface PersistentWorkJob<T=unknown> {readonly promise:Promise<T>;readonly isCurrent:boolean;readonly status:string;cancel(reason?:unknown):unknown}
    class SnapshotPersistence {constructor(manager:SnapshotManager,store:unknown,options?:object);readonly manager:SnapshotManager;commit<T>(execute:()=>T,options?:{onCaptured?:(ticket:CommitTicket)=>void}):CapturedCommit<T>;close():Promise<unknown>}
    class MemorySnapshotStore {}
    class SnapshotActionPersistenceAdapter implements ActionPersistenceAdapter {constructor(persistence:SnapshotPersistence);commit<T>(binding:PersistentActionBinding,execute:()=>T,options:{onCaptured:(ticket:CommitTicket)=>void}):CapturedCommit<T>;status(binding:PersistentActionBinding,ticket:CommitTicket|null):PersistenceStatus}
    class PersistentActionRunner {
        constructor(persistence:ActionPersistenceAdapter|SnapshotPersistence,options?:{prefix?:string;idFactory?:()=>string;work?:object});
        static readonly recordVersion:number;static validateRecord(record:unknown,versions:{definitions:Record<string,number>;followUps?:Record<string,number>}):PersistentActionRecord;
        readonly lastStatusObserverError:Error|null;
        register<C=unknown>(name:string,definition:{version?:number;start:(args:unknown,context:C,record:PersistentActionRecord)=>PersistentTransition;resume?:(args:unknown,progress:unknown,choice:string,context:C,record:PersistentActionRecord)=>PersistentTransition;reverse?:(record:PersistentActionRecord,context:C)=>unknown}):void;
        registerFollowUp<C=unknown,O=unknown>(name:string,definition:{version?:number;run:(args:unknown,context:PersistentFollowUpContext<C>)=>O|Promise<O>;apply:(output:O,args:unknown,context:C,record:PersistentActionRecord)=>unknown}):void;
        registerLoaded(snapshot:unknown):number;registerLoadedActions(records:readonly PersistentActionRecord[]):number;
        get(id:string):PersistentActionRecord|undefined;records():PersistentActionRecord[];
        status(id:string):{execution:PersistentActionState;persistence:PersistenceStatus;ticket:CommitTicket|null;followUps:readonly {id:string;state:string}[]};
        create(name:string,args:unknown,options?:{id?:string}):PersistentActionReceipt;begin(name:string,args:unknown,options?:{id?:string;context?:unknown}):PersistentActionReceipt;
        advance(id:string,context?:unknown):PersistentActionReceipt;resume(id:string,decisionId:string,choice:string,context?:unknown):PersistentActionReceipt;
        cancel(id:string):PersistentActionReceipt;reverse(id:string,context?:unknown):PersistentActionReceipt;
        checkpointFollowUp(id:string,followUpId:string,update:(args:unknown,record:PersistentActionRecord)=>unknown):CapturedCommit&{readonly record:PersistentActionRecord;readonly duplicate:false};
        whenDurable(id:string):Promise<unknown>;runFollowUp(id:string,followUpId:string,context?:unknown):PersistentWorkJob;dispose():void;
    }
    interface StateMutation {readonly kind:string;readonly source:object;readonly before?:unknown;readonly after?:unknown;readonly key?:unknown;readonly had?:boolean;readonly value?:unknown;readonly index?:number;readonly from?:number;readonly to?:number;readonly removed?:readonly unknown[];readonly inserted?:readonly unknown[];readonly operation?:string;readonly document?:ReactiveDocument;readonly path?:DocumentPath;readonly op?:string;readonly beforeExists?:boolean;readonly beforeValue?:unknown;readonly exists?:boolean}
    /** Synchronous operation hook, keyed by an authoritative native state source. */
    function onMutation(source:object,callback:(change:StateMutation)=>unknown,options?:{key?:unknown}):(()=>boolean)&{dispose():boolean};
    /** Coalesces one pending callback for each stable key in the current transaction. */
    function scheduleConsequence(key:unknown,callback:()=>unknown):boolean;
    function flushConsequences():void;
    /** Suppresses gameplay consequences and rebases active queries; does not create a transaction. */
    function withoutConsequences<T>(callback:()=>T):T;
    class Reaction<T> {
        constructor(name:string,query:()=>T,effect:(value:T,previous:T|undefined,reaction:Reaction<T>)=>unknown,options:{type:TypeDescriptor;equals?:(value:T,previous:T)=>boolean;fireImmediately?:boolean});
        readonly name:string;readonly isActive:boolean;readonly isDisposed:boolean;
        activate():this;deactivate():this;dispose():void;
    }
    class ReactiveObject {
        readonly id:string;readonly isDisposed:boolean;readonly snapshotGroup:SnapshotGroup|null;readonly reactiveFields:object;
        constructor(id:string);finalizeReactive(options?:{manager?:SnapshotManager;group?:SnapshotGroup;groupId?:string;fields?:Record<string,string>}):this;
        own<T>(item:T):T;trackField(field:string,id?:string):unknown;untrackField(id:string):unknown;dispose():void;
    }
    class ReactiveList<T> implements Iterable<T> {constructor(name:string,values?:Iterable<T>,options?:{type?:TypeDescriptor;snapshot?:SnapshotBinding});readonly length:number;at(index:number):T|undefined;toArray():T[];includes(item:T):boolean;indexOf(item:T):number;add(item:T):unknown;remove(item:T):unknown;replace(values:Iterable<T>):unknown;clear():unknown;[Symbol.iterator]():Iterator<T>}
    type SelectedScalar = string|number|boolean|bigint|null|undefined;
    class ReactiveMap<K,V> implements Iterable<[K,V]> {constructor(name:string,entries?:Iterable<[K,V]>,options?:{keyType?:TypeDescriptor;valueType?:TypeDescriptor;snapshot?:SnapshotBinding});readonly size:number;get(key:K):V|undefined;has(key:K):boolean;select<R extends SelectedScalar>(key:K,project:(value:V|undefined)=>R):R;set(key:K,value:V):unknown;delete(key:K):unknown;keys():Iterable<K>;values():Iterable<V>;[Symbol.iterator]():Iterator<[K,V]>}
    type CollectionKey = string|number|boolean|bigint;
    interface CollectionViewOptions<T> {key?:(item:T,sourceKey?:unknown)=>CollectionKey;filter?:(item:T,sourceKey?:unknown)=>boolean;sortBy?:(item:T,sourceKey?:unknown)=>unknown;compare?:(a:unknown,b:unknown)=>number;descending?:boolean;groupBy?:(item:T,sourceKey?:unknown)=>CollectionKey|null;compareGroups?:(a:unknown,b:unknown)=>number}
    class ReactiveCollectionView<T=unknown> implements Iterable<T> {
        constructor(name:string,source:ReactiveList<T>|ReactiveMap<unknown,T>|ReactiveSet<T>,options?:CollectionViewOptions<T>);
        readonly source:object;readonly length:number;readonly size:number;readonly revision:number;readonly isActive:boolean;readonly isDisposed:boolean;
        at(index:number):T|undefined;getById(id:CollectionKey):T|undefined;has(id:CollectionKey):boolean;idAt(index:number):CollectionKey|undefined;indexOfKey(id:CollectionKey):number;
        slice(start?:number,end?:number):T[];toArray():T[];group(key:CollectionKey):{key:CollectionKey;start:number;count:number}|undefined;groupItems(key:CollectionKey):T[];
        retain():{readonly value:number;dispose():void};subscribe(callback:()=>void):unknown;dispose():void;[Symbol.iterator]():Iterator<T>;
    }
    interface DocumentCollectionViewOptions<T> extends Omit<CollectionViewOptions<T>,"key"> {key?:string}
    class DocumentCollectionView<T=unknown> extends ReactiveCollectionView<T> {constructor(name:string,document:ReactiveDocument,path?:DocumentPath,options?:DocumentCollectionViewOptions<T>);readonly document:ReactiveDocument;readonly path:DocumentPath;readonly keyField:string}
    type DocumentPath = ReadonlyArray<string|number>;
    type DocumentReadOnly<T> = T extends Function ? T : T extends object ? {readonly [K in keyof T]:DocumentReadOnly<T[K]>} : T;
    interface DocumentChange {readonly op:string;readonly path:DocumentPath;readonly value:unknown;readonly beforeExists:boolean;readonly beforeValue:unknown}
    interface DocumentMutation extends DocumentChange {readonly exists:boolean;readonly beforeParentLength?:number;readonly parentLength?:number}
    interface DocumentInverseChange {readonly path:DocumentPath;readonly beforeExists:boolean;readonly beforeValue:unknown;readonly beforeParentLength?:number}
    interface DocumentFieldBinding<T=unknown> {get:()=>T;set:(value:T)=>unknown;has?:()=>boolean;remove?:()=>unknown;sources?:object[];adopt?:boolean;mutationKey?:unknown;mutationFilter?:(change:StateMutation)=>boolean}
    interface DocumentBindingHandle {readonly isBound:boolean;dispose():boolean}
    interface DocumentMutationSource {readonly document:ReactiveDocument;readonly path:DocumentPath}
    class ReactiveDocument<T=unknown> {
        constructor(name:string,data:T,options?:{beforeChange?:(change:DocumentChange)=>unknown;afterChange?:(change:DocumentChange)=>unknown;onChange?:(change:DocumentChange)=>unknown;onMutation?:(change:DocumentMutation)=>unknown});
        readonly name:string;readonly value:T;readonly isDisposed:boolean;readonly snapshotSources:object[];
        onMutation:((change:DocumentMutation)=>unknown)|null;
        at(path:DocumentPath):unknown;snapshot(path?:DocumentPath):T;replace(data:T):T;
        bind<V>(path:DocumentPath,binding:DocumentFieldBinding<V>):DocumentBindingHandle;unbind(pathOrBinding:DocumentPath|DocumentBindingHandle,options?:{preserve?:boolean}):boolean;pathOf(view:unknown):(string|number)[]|null;
        source(path?:DocumentPath):ReactiveMap<string,unknown>|ReactiveList<unknown>|Variable<unknown>|null;
        collectionView<R=unknown>(name:string,path?:DocumentPath,options?:DocumentCollectionViewOptions<R>):DocumentCollectionView<R>;
        mutationSource(path?:DocumentPath):DocumentMutationSource;
        createSnapshotHelper(id:string):SnapshotHelper;dispose():void;
        static isView(value:unknown):boolean;static snapshot<V>(value:V):V;
        static selectField<T,K extends keyof T,R extends SelectedScalar>(record:T,key:K,project:(value:T[K])=>R):R;
        projectBefore<R>(changes:ReadonlyArray<DocumentInverseChange>,project:(before:DocumentReadOnly<T>)=>R):DocumentReadOnly<R>;
        static projectBefore<T,R>(current:T,changes:ReadonlyArray<DocumentInverseChange>,project:(before:DocumentReadOnly<T>)=>R):DocumentReadOnly<R>;
    }
    interface SnapshotValueCodec {encode(value:unknown):unknown;decode(value:unknown):unknown}
    class SnapshotHelper<T=unknown,P=T> {constructor(id:string,options:{get:()=>T;set:(value:P)=>unknown;prepare?:((value:unknown)=>P)|null;type?:TypeDescriptor|null;codec?:SnapshotValueCodec|null;reversible?:boolean});readonly id:string;readonly type:TypeDescriptor|null;readonly codec:SnapshotValueCodec|null;capture():DocumentReadOnly<T>;validate<V>(value:V):V;restore(value:unknown):unknown}
    class ReactiveSet<T> implements Iterable<T> {constructor(name:string,values?:Iterable<T>,options?:{type?:TypeDescriptor;snapshot?:SnapshotBinding});readonly size:number;has(value:T):boolean;add(value:T):unknown;delete(value:T):unknown;[Symbol.iterator]():Iterator<T>}
    type ValueSource<T,C=unknown> = T | Readable<T> | ((context:C)=>T);
    interface ModifierParts<T=number,C=unknown> {base?:ValueSource<T,C>;additive?:ValueSource<T,C>;multiplicative?:ValueSource<T,C>;flat?:ValueSource<T,C>}
    class StatModifier<T=number> {constructor(parts?:{type?:TypeDescriptor;base?:T;additive?:T;multiplicative?:T;flat?:T});applyTo(value:T):T;combine(other:StatModifier<T>):StatModifier<T>;readonly isIdentity:boolean;equals(other:StatModifier<T>):boolean}
    class ModifierCollection<T=number,C=unknown> {constructor(name:string,options?:{type?:TypeDescriptor;context?:()=>C});readonly size:number;register(id:string,source:ValueSource<StatModifier<T>|ModifierParts<T,C>,C>,options?:{when?:ValueSource<boolean,C>;description?:string;owner?:unknown}):Disposer;remove(id:string):unknown;applyTo(value:T,context?:C):T;calculate(context?:C,options?:{explain?:boolean}):{total:StatModifier<T>}}
    class ModifiedVariable<T=number> extends DependentVariable<T> {constructor(name:string,base:ValueSource<T>,modifiers:ModifierCollection<T>,options?:{type?:TypeDescriptor;finalize?:(value:T)=>T})}
    interface HookOrder {priority?:number;before?:string[];after?:string[];owner?:unknown}
    class OrderedHooks {constructor(name:string);register(id:string,callback:Function,options?:HookOrder):Disposer;remove(id:string):unknown;reduce<T>(value:T,context?:unknown):T;call(context?:unknown):unknown}
    interface RequirementOptions {reason?:string}
    class Requirement<C=unknown> {
        constructor(name:string,predicate:(context:C)=>boolean,options?:RequirementOptions);
        readonly name:string;readonly reason:string;
        test(context:C):boolean;check(context:C):Readonly<{allowed:boolean;reason:string|null}>;
        toVariable(name:string,context?:()=>C):BooleanDependentVariable;
        static all<C=unknown>(name:string,requirements:readonly Requirement<C>[],options?:RequirementOptions):Requirement<C>;
        static any<C=unknown>(name:string,requirements:readonly Requirement<C>[],options?:RequirementOptions):Requirement<C>;
        static not<C=unknown>(name:string,requirement:Requirement<C>,options?:RequirementOptions):Requirement<C>;
    }
    class Effect<C=unknown,O=unknown,R=unknown> {
        constructor(name:string,execute:(context:C,occurrence?:O)=>R);
        readonly name:string;
        execute(context:C,occurrence?:O):R;
        static sequence<C=unknown,O=unknown,R=unknown>(name:string,effects:readonly Effect<C,O,R>[]):Effect<C,O,readonly R[]>;
        static conditional<C=unknown,O=unknown,R=unknown>(name:string,requirement:Requirement<C>,effect:Effect<C,O,R>):Effect<C,O,R|undefined>;
    }
    interface CommandInspection<P=unknown> {allowed:boolean;reasons:string[];plan?:P;preview?:unknown}
    class Command<C=unknown,I=unknown,P=I,R=unknown> {
        constructor(name:string,options:{requirements?:unknown[];targets?:Function;prepare?:(context:C,input:I)=>P;validate?:(context:C,input:I,targets:unknown)=>string|null|undefined;preview?:(plan:P,context:C,input:I)=>unknown;execute:(plan:P,context:C,input:I)=>R;maxDepth?:number});
        before:OrderedHooks;modify:OrderedHooks;consequences:OrderedHooks;completed:OrderedHooks;
        inspect(context:C,input:I):CommandInspection<P>;availability(name:string,context:()=>C,input?:()=>I):Readable<CommandInspection<P>>;execute(context:C,input:I):TransactionReceipt<{allowed:boolean;result?:R;reasons?:string[]}>;
    }
    interface AssetState {status:string;url:string|null;width:number|null;height:number|null;mediaType:string|null;error:string|null}
    class AssetManager {constructor(options?:{work?:object;placeholder?:string|null});register(id:string,source:string|Function,options?:object):unknown;get(id:string):{id:string;metadata:object;state:Readable<AssetState>}|undefined;load(id:string,options?:{priority?:number;interactive?:boolean;retry?:boolean}):Promise<AssetState>;replace(id:string,source:string|Function):void;remove(id:string):void;dispose():void}
    interface ModManifestOptions {id:string;name?:string;version:string;entry?:string;requires?:Record<string,string>;dependencies?:Record<string,string>;optionalDependencies?:Record<string,string>;before?:string[];after?:string[]}
    class ModManifest {constructor(options:ModManifestOptions);readonly id:string;readonly name:string;readonly version:string;static matches(version:string,range:string):boolean}
    class MemoryModStore {}
    class IndexedDBModStore {constructor(name:string,options?:{indexedDB?:IDBFactory});close():Promise<void>}
    class ModManager {constructor(options?:{store?:MemoryModStore|IndexedDBModStore;versions?:Record<string,string>;loader?:Function;decodeArchive?:Function});static readonly trustNotice:string;static readonly current:unknown;readonly installed:ReactiveMap<string,{manifest:ModManifest;enabled:boolean}>;hasAcknowledgedTrust():Promise<boolean>;acknowledgeTrust():Promise<void>;refresh():Promise<unknown>;inspect(manifest:ModManifest|object,options?:{enable?:boolean;replace?:boolean}):Readonly<{allowed:boolean;reasons:readonly string[];installedVersion:string|null;availableVersion:string}>;install(pkg:object,options?:{enable?:boolean;replace?:boolean;signal?:AbortSignal}):Promise<ModManifest>;installArchive(bytes:Uint8Array,options?:{enable?:boolean;replace?:boolean;signal?:AbortSignal}):Promise<ModManifest>;installFrom(provider:ModIoProvider,id:string|number,options?:object):Promise<ModManifest>;setEnabled(id:string,enabled:boolean):Promise<void>;remove(id:string):Promise<void>;loadEnabled():Promise<string[]>;dispose():void}
    class ModIoProvider {constructor(options:{gameId:number;apiKey:string;fetcher?:typeof fetch;platform?:string});list(options?:{search?:string;offset?:number;limit?:number;signal?:AbortSignal}):Promise<unknown>;details(id:number,options?:{signal?:AbortSignal}):Promise<unknown>;files(id:number,options?:{version?:string;signal?:AbortSignal}):Promise<unknown>;download(id:string|number,options?:{version?:string;signal?:AbortSignal;onProgress?:(progress:{received:number;total:number|null})=>void}):Promise<Uint8Array>}
    namespace UI {
        interface ElementOptions {document?:Document;element?:HTMLElement|null;tag?:string;shown?:boolean;scheduler?:RenderScheduler|null;ownsElement?:boolean}
        interface MarkupOptions {key?:(node:Node)=>unknown}
        interface VirtualAnchor {key:unknown;index:number;offset:number;followingBottom:boolean}
        type VirtualSource<T> = ReactiveCollectionView<T>|{length:number;at(index:number):T|undefined}|{count():number;itemAt(index:number):T};
        interface VirtualOptions<T> {key?:(item:T,index:number)=>unknown;update?:((row:Element,item:T,index:number)=>void)|null;estimatedHeight?:number;variableHeight?:boolean;overscan?:number;resetKey?:()=>unknown;indexOfKey?:((key:unknown)=>number)|null;followBottom?:boolean;followOnReachBottom?:boolean;viewport?:HTMLElement;rowLayout?:"absolute"|"table";columns?:number}
        class RenderScheduler {constructor(options?:{auto?:boolean;onError?:(error:Error)=>void;requestFrame?:(callback:FrameRequestCallback)=>number;cancelFrame?:(id:number)=>void});readonly hasPendingWork:boolean;flush():void;visibility(callback:()=>void):void;measure(callback:()=>void):void;write(callback:()=>void):void;afterFlush(callback:()=>void):void;cancel(callback:()=>void):void;dispose():void}
        class Binding {refresh(options?:{force?:boolean}):void;flush():void;dispose():void}
        interface ElementSizeOptions {ResizeObserver?:typeof ResizeObserver|null}
        interface ElementSize {
            readonly owner:Element;readonly width:NumberVariable;readonly height:NumberVariable;
            activate():void;deactivate():void;refresh():void;dispose():void;
        }
        interface TextFitOptions {min?:number;max?:number|"css";steps?:number;renderedRange?:boolean;heightBoundary?:HTMLElement|null;wrapBelow?:number|null}
        interface TextFitController {readonly isDisposed:boolean;readonly running:boolean;readonly heightBoundary:HTMLElement|null;readonly wrapBelow:number|null;readonly fitPasses:number;readonly measurementPasses:number;readonly cacheHits:number;refresh(options?:{force?:boolean}):void;dispose():void}
        class Element {
            constructor(name:string,options?:ElementOptions);static get(element?:HTMLElement|null):Element|undefined;readonly element:HTMLElement;readonly document:Document;readonly name:string;readonly isMounted:boolean;readonly isActive:boolean;readonly isDisposed:boolean;readonly children:readonly Element[];readonly scheduler:RenderScheduler;readonly parent:Element|null;readonly shown:BooleanVariable;
            mount(target:HTMLElement|DocumentFragment):this;mountInPlace():this;unmount():this;setAvailable(available:boolean):this;show():this;hide():this;toggle():this;dispose():void;own<T>(resource:T):T;
            setStyle(style:Partial<CSSStyleDeclaration>):this;setText(text:unknown):this;
            readonly textFitter:TextFitController|null;fitText(options?:TextFitOptions):TextFitController;
            observeSize(options?:ElementSizeOptions):ElementSize;
            add<T extends Element>(child:T,options?:{inPlace?:boolean}):T;adopt(element:HTMLElement|Element,options?:{name?:string;ownsElement?:boolean}):Element;remove<T extends Element>(child:T,options?:{dispose?:boolean}):T;
            addPanel(name:string,options?:ElementOptions):Panel;addText(name:string,text?:unknown,options?:ElementOptions):Element;addButton(name:string,text:unknown,onClick?:((event:Event,element:Element)=>void)|null,options?:ElementOptions):Button;addInput(name:string,options?:InputOptions):Input;
            bind<T>(name:string,source:T|Readable<T>|(()=>T),apply:(value:T,owner:Element)=>void,options?:{type?:TypeDescriptor;equals?:(a:T,b:T)=>boolean;snapshot?:(value:T)=>T;phase?:"write"|"visibility"}):Binding;
            bindText(source:unknown|Readable<unknown>|(()=>unknown)):Binding;
            bindProperty(property:string,source:unknown|Readable<unknown>|(()=>unknown),type?:TypeDescriptor):Binding;bindAttribute(name:string,source:unknown|Readable<unknown>|(()=>unknown)):Binding;
            bindClass(name:string,source:unknown|Readable<unknown>|(()=>unknown)):Binding;bindStyle(name:string,source:unknown|Readable<unknown>|(()=>unknown),format?:(value:any)=>unknown):Binding;
            bindShown(source:boolean|Readable<boolean>|(()=>boolean)):this;onVisibility(callback:(active:boolean)=>void):()=>boolean;on(type:string,callback:(event:any,element:Element)=>void,options?:boolean|AddEventListenerOptions):()=>void;
            bindChildren<T>(source:Iterable<T>|Readable<Iterable<T>>|(()=>Iterable<T>),create:(item:T,index:number)=>Element,options?:{key?:(item:T,index:number)=>unknown;update?:(row:Element,item:T,index:number)=>void;equals?:(a:T[],b:T[])=>boolean}):{refresh():void;dispose():void};
            makeRow(options?:{gap?:number|string;padding?:number|string;scroll?:boolean;wrap?:boolean}):this;makeColumn(options?:{gap?:number|string;padding?:number|string;scroll?:boolean}):this;refresh():void;
            bindMarkup(source:string|Readable<string>|(()=>string),options?:MarkupOptions):Binding;
            bindVirtualChildren<T>(source:VirtualSource<T>,create:(item:T,index:number)=>Element,options?:VirtualOptions<T>):VirtualList<T>;
        }
        interface ExternalVisibilityState {visible:boolean;displayed:boolean;collapsed:boolean;summary:HTMLElement|null}
        type VisibilityPolicy = (element:HTMLElement,state:ExternalVisibilityState)=>boolean|void;
        interface ViewScopeOptions {scope?:Scope|null;scheduler?:RenderScheduler|null;root?:HTMLElement|null;visibility?:((element:HTMLElement,cache:Map<HTMLElement,ExternalVisibilityState>)=>boolean)|null;policy?:VisibilityPolicy|null}
        interface OwnedView {
            readonly host:HTMLElement;readonly root:Element;readonly disposed:boolean;
            adopt(element:HTMLElement|string,key?:string):Element;text(element:HTMLElement|string,source:unknown):Element;markup(element:HTMLElement|string,source:unknown):Element;
            variable<T>(key:string,value:T,type?:TypeDescriptor):Variable<T>;document<T>(key:string,value:T):ReactiveDocument<T>;state<T>(key:string,value:T):T;own<T>(resource:T):T;dispose():void;
        }
        interface ViewScopeEntry {readonly root:HTMLElement;readonly views:Element[];readonly removeRoot:boolean;readonly observeRoot:boolean;readonly visible:boolean|null;readonly connected:boolean}
        interface DescendantBinding {readonly isDisposed:boolean;readonly size:number;flush():void;dispose():void}
        class ViewScope {
            constructor(options?:ViewScopeOptions);static forScope(scope:Scope,options?:ViewScopeOptions):ViewScope;static get(scope?:Scope|null):ViewScope|undefined;
            readonly scheduler:RenderScheduler;readonly isDisposed:boolean;readonly disposed:boolean;readonly entries:Map<HTMLElement,ViewScopeEntry>;readonly elements:WeakSet<HTMLElement>;
            readonly diagnostics:Readonly<{reconciliations:number;mutationCandidates:number;visibilityBatches:number;matchScans:number;matchSetups:number;roots:number;matchedElements:number}>;resetDiagnostics():void;
            create(host:HTMLElement,options?:{name?:string;ownsElement?:boolean}):OwnedView;
            bindDescendants(selector:string,factory:(element:HTMLElement,existing:Element|undefined)=>(()=>unknown)|{dispose():unknown}|void|null,options?:{onContent?:((element:HTMLElement)=>void)|null}):DescendantBinding;
            register(host:HTMLElement,views:Element[],options?:{removeRoot?:boolean;append?:boolean;observeRoot?:boolean}):ViewScopeEntry;release(host:HTMLElement,view:Element):void;
            reconcile():void;refresh():void;disposeWithin(host:HTMLElement):void;dispose(host?:HTMLElement,options?:{preserveRoot?:boolean}):void;
        }
        function externalVisible(element:HTMLElement,cache?:Map<HTMLElement,ExternalVisibilityState>,policy?:VisibilityPolicy):boolean;
        class Panel extends Element {}
        interface ButtonActionOptions<R = unknown,E = unknown> {
            disabled?:boolean|Readable<boolean>|(()=>boolean);pending?:boolean|Readable<boolean>|(()=>boolean);
            onResult?:((result:R,action:ButtonAction)=>unknown)|null;onError?:((error:unknown,action:ButtonAction)=>E|Promise<E>)|null;
            restoreFocus?:boolean;bindDisabled?:boolean|"preserve";checkDisabled?:boolean;bindClick?:boolean;
        }
        class ButtonAction<R = unknown,E = unknown> {
            constructor(owner:Element,action:(event:Event|undefined,controller:ButtonAction)=>R|Promise<R>,options?:ButtonActionOptions<R,E>);
            readonly owner:Element;readonly isDisposed:boolean;readonly pending:BooleanVariable;readonly error:StringVariable;
            execute(event?:Event):R|E|Promise<R|E>|undefined;dispose():void;
        }
        class Button extends Element {
            constructor(name:string,text:unknown,onClick?:((event:Event,element:Element)=>void)|null,options?:ElementOptions);
            bindAction<R>(action:(event:Event|undefined,controller:ButtonAction)=>R|Promise<R>,options?:ButtonActionOptions<R,never>&{onError?:null}):ButtonAction<R,never>;
            bindAction<R,E = unknown>(action:(event:Event|undefined,controller:ButtonAction)=>R|Promise<R>,options:ButtonActionOptions<R,E>):ButtonAction<R,E>;
        }
        interface InputOptions extends ElementOptions {type?:string}
        interface InputBindingOptions<T> {parse?:(value:string)=>T;format?:(value:T)=>string;event?:string;onError?:((error:unknown,input:Input)=>void)|null}
        class Input extends Element {
            constructor(name:string,options?:InputOptions);
            bindValue<T>(variable:Variable<T>,options?:InputBindingOptions<T>):{dispose():void};
            bindChecked(variable:Variable<boolean>,options?:{event?:string}):{dispose():void};
            bindDraft<T>(source:Readable<T>|(()=>T),options?:FormFieldOptions<T>):FormField<T>;
        }
        class TextArea extends Input {}
        class Select extends Input {}
        interface FormFieldOptions<T = unknown> {
            key?:string;read?:unknown|Readable<unknown>|(()=>unknown);write?:((value:T,field:FormField<T>)=>void)|null;
            property?:"value"|"checked";parse?:(value:string|boolean,field:FormField<T>)=>T;format?:((value:any)=>string|boolean)|null;
            validate?:((value:T,field:FormField<T>)=>string|null|undefined)|null;errorElement?:Element|null;
            events?:string[];eventOptions?:boolean|AddEventListenerOptions;shown?:boolean|Readable<boolean>|(()=>boolean);
        }
        class FormField<T = unknown> {
            constructor(view:Element,options?:FormFieldOptions<T>);readonly view:Element;readonly key:string;readonly property:"value"|"checked";
            readonly isDisposed:boolean;readonly dirty:boolean;readonly conflicted:boolean;readonly error:string|null;readonly value:string|boolean;
            set(value:unknown):this;parsedValue():T;validate():{valid:boolean;value:T|undefined;error:string|null};accept():this;reset():this;cancel():this;dispose():void;
        }
        interface FormValidation {valid:boolean;values:Record<string,unknown>;errors:Record<string,string>}
        interface FormApplyResult<R = unknown> {applied:boolean;result?:R;errors?:Record<string,string>;pending?:boolean;disposed?:boolean}
        class FormFields {
            constructor(owner:Element,fields:Array<FormFieldOptions<any>&{view:Element}>,options?:{submit?:((values:Record<string,unknown>,form:FormFields)=>unknown)|null});
            readonly owner:Element;readonly fields:Map<string,FormField>;readonly isDisposed:boolean;readonly dirty:boolean;readonly conflicted:boolean;
            readonly pending:boolean;readonly error:string|null;field(key:string):FormField;value(key:string):string|boolean;set(key:string,value:unknown):this;
            accept():this;reset():this;cancel():this;validate():FormValidation;apply<R = unknown>(submit?:((values:Record<string,unknown>,form:FormFields)=>R|Promise<R>)|null):Promise<FormApplyResult<R>>;dispose():void;
        }
        class PopupButtonInfo {constructor(text:string,onClick?:((event:Event,popup:Popup)=>void)|null,options?:{closeWhenClicked?:boolean});text:string;onClick:((event:Event,popup:Popup)=>void)|null;closeWhenClicked:boolean}
        interface PopupOptions extends ElementOptions {
            buttons?:PopupButtonInfo[];modal?:boolean;compose?:boolean;content?:Element|((slot:Panel,popup:Popup)=>void)|null;
            actions?:Element|((slot:Panel,popup:Popup)=>void)|null;focusRoot?:HTMLElement|null;
            initialFocus?:HTMLElement|Element|string|((popup:Popup)=>HTMLElement|Element|string|null)|null;
            closeOnEscape?:boolean;closeOnBackdrop?:boolean;restoreFocus?:boolean;
            onRequestClose?:((reason:string,popup:Popup,event:Event|null)=>boolean|void)|null;onClose?:((reason:string,popup:Popup)=>void)|null;
            onKeyDown?:((event:KeyboardEvent,popup:Popup)=>boolean|void)|null;className?:string|null;style?:Partial<CSSStyleDeclaration>|null;
        }
        class Popup extends Element {
            constructor(name:string,title:unknown,message?:unknown,options?:PopupOptions);static topmost(document?:Document):Popup|null;
            readonly title:Element|null;readonly message:Element|null;readonly content:Panel|null;readonly actions:Panel|null;readonly buttonPanel:Panel|null;readonly buttons:Button[];
            modal:boolean;closeOnEscape:boolean;closeOnBackdrop:boolean;open(target?:HTMLElement):this;requestClose(reason?:string,event?:Event|null):boolean;focusInitial():this;
        }
        class InfoPopup extends Popup {}
        interface ToolbarMeasurement {control:HTMLElement;button:HTMLElement;priority:number;width:number;labelWidth:number;fontSize:number;padding:number}
        interface ResponsiveToolbarOptions {
            container?:HTMLElement;measurementParent?:HTMLElement;controls?:()=>Iterable<HTMLElement>;button?:(control:HTMLElement,index:number)=>HTMLElement;
            label?:(button:HTMLElement)=>HTMLElement|null;icon?:(button:HTMLElement)=>HTMLElement|null;priority?:(control:HTMLElement)=>number;
            overflowClass?:string;cacheKey?:()=>unknown;minimumLabelScale?:number;onResize?:((toolbar:ResponsiveToolbar)=>void)|null;
            onOverflow?:((control:HTMLElement,hidden:boolean,toolbar:ResponsiveToolbar)=>void)|null;ResizeObserver?:typeof ResizeObserver|null;
        }
        class ResponsiveToolbar {
            constructor(owner:Element,options?:ResponsiveToolbarOptions);readonly owner:Element;readonly container:HTMLElement;readonly measurementParent:HTMLElement;
            readonly measurementPasses:number;readonly layoutPasses:number;readonly measurement:{key:string;controls:HTMLElement[];measurements:ToolbarMeasurement[];gap:number}|null;
            static fit<T>(candidates:Array<{control:T;priority:number;width:number}>,available:number):Set<T>;
            schedule():void;invalidateMeasurement():void;layout():void;activate():void;deactivate():void;dispose():void;
        }
        class VirtualListLayout {constructor(count?:number,options?:{estimatedHeight?:number;variableHeight?:boolean});readonly count:number;readonly totalHeight:number;readonly measuredCount:number;readonly estimatedHeight:number;readonly variableHeight:boolean;setCount(count:number):boolean;resetMeasurements():boolean;offsetAt(index:number):number;heightAt(index:number):number;setHeight(index:number,height:number):boolean;indexAt(offset:number):number;range(scrollTop:number,viewportHeight:number,overscan?:number):Readonly<{start:number;end:number;top:number;total:number}>}
        class VirtualList<T = unknown> {constructor(owner:Element,source:VirtualSource<T>,create:(item:T,index:number)=>Element,options?:VirtualOptions<T>);readonly owner:Element;readonly renderedCount:number;readonly visibleRange:{start:number;end:number};readonly followingBottom:boolean;readonly content:Element;readonly viewport:HTMLElement;readonly layout:VirtualListLayout;
            captureAnchor():VirtualAnchor;restoreAnchor(anchor:VirtualAnchor):void;scrollToKey(key:unknown,options?:{align?:"start"|"center"|"end"}):boolean;
            scrollToIndex(index:number,options?:{align?:"start"|"center"|"end"}):void;setFollowBottom(follow:boolean):void;refresh():void;resetMeasurements():void;dispose():void;
        }
        function patchMarkup(element:HTMLElement,markup:string,options?:MarkupOptions):number;
    }
}
