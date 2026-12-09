declare namespace ReactionForge {
    interface PointLike {readonly x:number;readonly y:number}
    class Point implements PointLike {
        constructor(x?:number,y?:number);x:number;y:number;readonly clone:Point;readonly isFrozen:boolean;
        set(x:number|Point,y?:number):this;freeze():this;equals(other:Point):boolean;notEquals(other:Point):boolean;distanceTo(other:Point):number;
    }
    interface AABBLike {readonly minX:number;readonly minY:number;readonly maxX:number;readonly maxY:number}
    class AABB implements AABBLike {
        constructor(minX:number,minY:number,maxX:number,maxY:number);static from(bounds:AABBLike):AABB;static rectangle(x:number,y:number,width:number,height:number):AABB;
        readonly minX:number;readonly minY:number;readonly maxX:number;readonly maxY:number;readonly width:number;readonly height:number;
        contains(point:PointLike,tolerance?:number):boolean;intersects(other:AABBLike,tolerance?:number):boolean;expanded(amount:number):AABB;translated(vector:PointLike):AABB;
    }
    interface GeometryOptions {tolerance?:number;initial?:"all"|"approaching"}
    interface GeometryContact {readonly time:number;readonly position:PointLike;readonly point:PointLike;readonly normal:PointLike;readonly feature:string;readonly penetration:number;readonly initial:boolean}
    class Geometry2D {
        static add(a:PointLike,b:PointLike):Point;static subtract(a:PointLike,b:PointLike):Point;static scale(a:PointLike,factor:number):Point;
        static dot(a:PointLike,b:PointLike):number;static length(a:PointLike):number;static normalize(a:PointLike):Point;static reflect(velocity:PointLike,normal:PointLike):Point;
        static closestPoint(point:PointLike,box:AABBLike):Point;static sweptBounds(origin:PointLike,velocity:PointLike,radius:number,maxTime:number):AABB;
        static rayAABB(origin:PointLike,velocity:PointLike,box:AABBLike,maxTime:number,options?:GeometryOptions):GeometryContact|null;
        static segmentAABB(start:PointLike,end:PointLike,box:AABBLike,options?:GeometryOptions):GeometryContact|null;
        static sweepCircleAABB(origin:PointLike,velocity:PointLike,radius:number,box:AABBLike,maxTime:number,options?:GeometryOptions):GeometryContact|null;
        static sweepCircleCircle(origin:PointLike,velocity:PointLike,radius:number,center:PointLike,targetRadius:number,maxTime:number,options?:GeometryOptions):GeometryContact|null;
        static sweepAABB(moving:AABBLike,velocity:PointLike,target:AABBLike,maxTime:number,options?:GeometryOptions):GeometryContact|null;
        static traverseGrid(origin:PointLike,velocity:PointLike,maxTime:number,cellSize:number,visit:(x:number,y:number,time:number)=>unknown,options?:{maxCells?:number}):number;
    }
    interface SpatialEntry<T=unknown> {readonly id:string;readonly bounds:AABB;readonly data:T}
    interface SpatialQueryMetrics {cellsVisited?:number;candidates?:number;testedColliders?:number;fallback?:boolean}
    interface SpatialQueryOptions<T=unknown> {filter?:(entry:SpatialEntry<T>)=>boolean;metrics?:SpatialQueryMetrics}
    interface SpatialContact<T=unknown> extends GeometryContact {readonly id:string;readonly data:T}
    class SpatialHash2D<T=unknown> {
        constructor(options?:{cellSize?:number;maxCellsPerEntry?:number;maxTraversalCells?:number});readonly size:number;readonly cellSize:number;readonly bounds:AABB|null;
        get(id:string):SpatialEntry<T>|null;set(id:string,bounds:AABBLike,data?:T):SpatialEntry<T>;delete(id:string):boolean;clear():void;
        queryAABB(bounds:AABBLike,options?:SpatialQueryOptions<T>):SpatialEntry<T>[];
        querySweep(origin:PointLike,velocity:PointLike,radius:number,maxTime:number,options?:SpatialQueryOptions<T>):SpatialEntry<T>[];
        firstCircleContact(origin:PointLike,velocity:PointLike,radius:number,maxTime:number,options?:SpatialQueryOptions<T>&GeometryOptions&{query?:(entry:SpatialEntry<T>,maxTime:number)=>GeometryContact|null}):Readonly<{time:number;contacts:readonly SpatialContact<T>[]}>|null;
    }
    interface TimelineAdvanceOptions {maxEvents?:number;yieldOnLimit?:boolean;shouldYield?:()=>boolean}
    interface TimelineHandle {readonly name:string|null;readonly payload:unknown}
    interface EventTimeline {
        registerHandler(name:string,callback:(payload:unknown,event:TimelineEvent)=>unknown):(()=>boolean)&{dispose():boolean};
        handleForOrder(order:bigint):TimelineHandle|null;cancelOrder(order:bigint):boolean;
        advanceTo(time:number|TimelineTime,options?:TimelineAdvanceOptions):number;advance(elapsed:number|TimelineTime,options?:TimelineAdvanceOptions):number;
    }
}
