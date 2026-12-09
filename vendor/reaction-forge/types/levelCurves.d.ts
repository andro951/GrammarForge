/** Existing typed progression mathematics shared by all gameplay trackers. */
declare namespace ReactionForge {
    interface LevelCurveOptions {type:TypeDescriptor;startLevel?:number;maxLevel?:number}
    interface LevelCurveQuote<V extends NumericValue=NumericValue> {readonly fromLevel:number;readonly level:number;readonly levels:number;readonly cost:V}
    abstract class LevelCurveBase<V extends NumericValue=NumericValue> {
        constructor(options:LevelCurveOptions);
        static fromCosts<V extends NumericValue=NumericValue>(costs:readonly V[]|((level:number)=>V),options:LevelCurveOptions&{strategy?:"auto"|"table"|"incremental";tableLevels?:number;checkpointInterval?:number}):LevelCurveBase<V>;
        readonly amountType:TypeDescriptor;readonly startLevel:number;readonly maxLevel:number;readonly kind:string;readonly summationMethod:"closedForm"|"provided"|"table"|"incremental";readonly inverseMethod:string;
        thresholdAt(level:number):V;costAt(level:number):V|null;costBetween(fromLevel:number,toLevel:number):V;levelAt(progress:V|number,options?:{hint?:number;maxLevel?:number}):number;
        quote(fromLevel:number,levels:number):LevelCurveQuote<V>;maxAffordable(fromLevel:number,available:V|number,options?:{limit?:number}):LevelCurveQuote<V>;
    }
    interface FormulaLevelCurveOptions<V extends NumericValue=NumericValue> extends LevelCurveOptions {polynomial?:readonly (V|number)[];polynomialOffset?:0|1;geometric?:{base:V|number;ratio:V|number};cumulative?:(level:number)=>V;inverse?:(progress:V)=>number}
    class FormulaLevelCurve<V extends NumericValue=NumericValue> extends LevelCurveBase<V> {constructor(options:FormulaLevelCurveOptions<V>)}
    class TableLevelCurve<V extends NumericValue=NumericValue> extends LevelCurveBase<V> {constructor(options:LevelCurveOptions&({costs:readonly V[]}|{maxLevel:number;cost:(level:number)=>V}));readonly cachedThresholdCount:number}
    class IncrementalLevelCurve<V extends NumericValue=NumericValue> extends LevelCurveBase<V> {constructor(options:LevelCurveOptions&{cost:(level:number)=>V;checkpointInterval?:number});readonly cachedThroughLevel:number;readonly cachedThresholdCount:number}
}
