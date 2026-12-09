/** Existing asynchronous work and message-port transport APIs. */
declare namespace ReactionForge {
    interface CommitQueueSummary {readonly pendingCount:number;readonly issuedThrough:bigint;readonly durableThrough:bigint;readonly blocked:Error|null;readonly isClosed:boolean}
    interface OrderedCommitQueue<P=unknown> {readonly summary:CommitQueueSummary}
    interface WorkerEndpoint {postMessage(message:unknown,transfer?:Transferable[]):void;addEventListener(type:string,listener:(event:any)=>void):void;removeEventListener(type:string,listener:(event:any)=>void):void;start?():void;terminate?():unknown}
    interface WorkerCallOptions {signal?:AbortSignal|null;onProgress?:((progress:any)=>unknown)|null;transfer?:Transferable[]}
    class WorkerTransfer<T=unknown> {constructor(value:T,transfer:Transferable[]);readonly value:T;readonly transfer:Transferable[]}
    class WorkerClient {constructor(endpoint:WorkerEndpoint,options?:{terminateOnDispose?:boolean;channel?:string});readonly size:number;readonly isDisposed:boolean;call<T=unknown>(method:string,payload:unknown,options?:WorkerCallOptions):Promise<T>;dispose():void}
    interface WorkerContext {readonly signal:AbortSignal;reportProgress(progress:unknown,transfer?:Transferable[]):void}
    class WorkerServer {constructor(endpoint:WorkerEndpoint,handlers:Record<string,(payload:any,context:WorkerContext)=>unknown|Promise<unknown>>,options?:{channel?:string});dispose():void}
    interface WorkOptions {label?:string;replace?:boolean;priority?:number;interactive?:boolean;pool?:object|null}
    interface WorkJob<T=unknown> {readonly key:string;readonly label:string;readonly kind:"ordered"|"background";readonly status:string;readonly progressValue:number|null;readonly signal:AbortSignal;readonly isCurrent:boolean;readonly committed:boolean;readonly result:T|undefined;readonly error:Error|null;readonly promise:Promise<T>;readonly state:Readable<string>;readonly progress:Readable<number|null>;readonly detail:Readable<string>;throwIfCancelled():void;reportProgress(fraction:number|null,detail?:string):boolean;commit<R>(callback:()=>R):R;cancel(reason?:unknown):boolean;setPriority(priority:number,options?:{interactive?:boolean}):boolean;promote(priority?:number,options?:{interactive?:boolean}):boolean}
    class WorkManager {constructor(options?:{pool?:object|null});readonly size:number;readonly isDisposed:boolean;start<T>(key:string,callback:(job:WorkJob<T>)=>T|Promise<T>,options?:WorkOptions):WorkJob<T>;enqueue<T>(key:string,callback:(job:WorkJob<T>)=>T|Promise<T>,options?:Omit<WorkOptions,"replace">):WorkJob<T>;dispose():void}
}
