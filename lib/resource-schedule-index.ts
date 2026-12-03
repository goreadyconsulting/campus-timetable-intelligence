import type { Session } from "@/types";

export type ResourceKind = "Room" | "Lecturer" | "Student";
export type ResourceRef = { kind: ResourceKind; id: string };
export type TimeRange = { start: number; end: number };
export type IndexedOccurrence = TimeRange & { occurrence: Session };
export const resourceKey = (r: ResourceRef) => JSON.stringify([r.kind, r.id]);
export const compareOccurrences = (a: IndexedOccurrence,b: IndexedOccurrence) =>
  a.start-b.start || a.end-b.end || a.occurrence.id.localeCompare(b.occurrence.id);
export const rangeOf = (s: Session): TimeRange => {
  const start=Date.parse(s.startAtUtc || ""), end=Date.parse(s.endAtUtc || "");
  if(!Number.isFinite(start)||!Number.isFinite(end)||end<=start)
    throw new Error("Invalid resolved interval for "+s.id);
  return {start,end};
};
export function resourcesOf(s: Session): ResourceRef[] {
  return [
    ...(s.locationId ? [{kind:"Room" as const,id:s.locationId}] : []),
    ...[...new Set(s.staffIds || [])].filter(Boolean).map(id=>({kind:"Lecturer" as const,id})),
    ...[...new Set(s.studentIds || [])].filter(Boolean).map(id=>({kind:"Student" as const,id})),
  ];
}
class Timeline {
  readonly entries: IndexedOccurrence[];
  private readonly prefixEnd: number[];
  constructor(entries: IndexedOccurrence[]) {
    this.entries=entries.sort(compareOccurrences);
    let max=-Infinity;
    this.prefixEnd=this.entries.map(e=>max=Math.max(max,e.end));
  }
  query({start,end}:TimeRange): IndexedOccurrence[] {
    if(!Number.isFinite(start)||!Number.isFinite(end)||end<=start)
      throw new Error("Choose a valid UTC interval.");
    // Binary-search starts and maximum preceding ends; long sessions that
    // started before the visible window are still returned.
    let lo=0,hi=this.entries.length;
    while(lo<hi){const m=(lo+hi)>>>1;if(this.entries[m].start<end)lo=m+1;else hi=m;}
    const stop=lo;lo=0;hi=stop;
    while(lo<hi){const m=(lo+hi)>>>1;if(this.prefixEnd[m]<=start)lo=m+1;else hi=m;}
    const result: IndexedOccurrence[]=[];
    for(let i=lo;i<stop;i++)if(this.entries[i].end>start)result.push(this.entries[i]);
    return result;
  }
}
export class ResourceScheduleIndex {
  private readonly timelines = new Map<string,Timeline>();
  private readonly byId = new Map<string,IndexedOccurrence>();
  readonly size:number;
  constructor(sessions: readonly Session[]){
    const groups=new Map<string,IndexedOccurrence[]>();
    for(const occurrence of sessions){
      if(occurrence.status==="Cancelled")continue;
      if(this.byId.has(occurrence.id))throw new Error("Duplicate occurrence ID: "+occurrence.id);
      const entry={...rangeOf(occurrence),occurrence};
      this.byId.set(occurrence.id,entry);
      for(const resource of resourcesOf(occurrence)){
        const key=resourceKey(resource), list=groups.get(key);
        if(list)list.push(entry);else groups.set(key,[entry]);
      }
    }
    for(const [key,list] of groups)this.timelines.set(key,new Timeline(list));
    this.size=this.byId.size;
  }
  get(id:string){return this.byId.get(id)?.occurrence;}
  query(resource:ResourceRef,range:TimeRange,exclude:ReadonlySet<string>=new Set()){
    if(!Number.isFinite(range.start)||!Number.isFinite(range.end)||range.end<=range.start)
      throw new Error("Choose a valid UTC interval.");
    return (this.timelines.get(resourceKey(resource))?.query(range)||[])
      .filter(e=>!exclude.has(e.occurrence.id)).map(e=>e.occurrence);
  }
  queryMany(resources:readonly ResourceRef[],range:TimeRange,exclude:ReadonlySet<string>=new Set()){
    const found=new Map<string,IndexedOccurrence>();
    for(const resource of resources)for(const occurrence of this.query(resource,range,exclude))
      found.set(occurrence.id,this.byId.get(occurrence.id)!);
    return [...found.values()].sort(compareOccurrences).map(e=>e.occurrence);
  }
}
export function unionRanges(ranges:readonly TimeRange[]):TimeRange[]{
  const sorted=ranges.filter(r=>r.end>r.start).map(r=>({...r})).sort((a,b)=>a.start-b.start||a.end-b.end);
  const result:TimeRange[]=[];
  for(const r of sorted){const last=result[result.length-1];if(last&&r.start<=last.end)last.end=Math.max(last.end,r.end);else result.push(r);}
  return result;
}
export function freeRanges(bounds:TimeRange,busy:readonly TimeRange[]):TimeRange[]{
  if(!Number.isFinite(bounds.start)||!Number.isFinite(bounds.end)||bounds.end<=bounds.start)
    throw new Error("Choose a valid UTC interval.");
  const result:TimeRange[]=[];let cursor=bounds.start;
  for(const block of unionRanges(busy.map(r=>({start:Math.max(bounds.start,r.start),end:Math.min(bounds.end,r.end)})))){
    if(block.start>cursor)result.push({start:cursor,end:block.start});cursor=Math.max(cursor,block.end);
  }
  if(cursor<bounds.end)result.push({start:cursor,end:bounds.end});
  return result;
}
