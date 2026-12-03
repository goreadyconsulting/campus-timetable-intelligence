import type { AppData, Conflict, Session } from "@/types";
import type { SeriesPatch } from "@/types/scheduling";
import { datePlus, days, monday, toUtc, validTime, weekday } from "./academic";
import { detectOccurrenceConflicts, minutes } from "./constraints";
import { resolveOccurrences } from "./recurrence";
import { ResourceScheduleIndex, rangeOf, resourcesOf, freeRanges, type ResourceRef } from "./resource-schedule-index";

export type Candidate = {
  day: number; start: string; end: string; patch: SeriesPatch;
  valid: boolean; score: number | null; checkedWeeks: number[];
  blockedWeeks: number[]; conflicts: Conflict[]; error?: string;
};
export const timeLabel=(n:number)=>String(Math.floor(n/60)).padStart(2,"0")+":"+String(n%60).padStart(2,"0");
export function conflictKind(type:string){
  if(/student/i.test(type))return "student";
  if(/staff|lecturer|travel/i.test(type))return "staff";
  if(/location|room|capacity/i.test(type))return "room";
  return "other";
}
export function resourceTimelines(index:ResourceScheduleIndex, resources:ResourceRef[], start:number,end:number,exclude:ReadonlySet<string>=new Set()){
  return resources.map(resource=>{
    const sessions=index.query(resource,{start,end},exclude);
    return {resource,sessions,free:freeRanges({start,end},sessions.map(rangeOf))};
  });
}
// Read-only candidate engine. Each candidate moves the selected resolved
// occurrence(s), not the base pattern. Saving always uses the normal variant
// preview and server revision checks. No implicit writes.
export function createCandidateEngine(data:AppData,selected:Session,weeks:number[]){
  if(!selected.seriesId || !selected.date || !selected.timeZone)throw new Error("Choose a dated class.");
  const series=data.series?.find(s=>s.id===selected.seriesId && !s.archived);
  if(!series)throw new Error("Class pattern no longer exists.");
  const year=data.academicYears?.find(y=>y.id===series.academicYearId);
  if(!year)throw new Error("Academic year not found.");
  const unique=[...new Set(weeks)].sort((a,b)=>a-b);
  if(!unique.length)throw new Error("Select at least one teaching week.");
  const extra=selected.id.includes("+");
  const occurrences=resolveOccurrences({...data,series:[series]},year.startDate,year.endDate);
  const target=occurrences.filter(s=>unique.includes(s.teachingWeek!) &&
    (extra?s.id===selected.id:!s.id.includes("+")));
  if(target.length!==unique.length)throw new Error("Selected weeks must contain active occurrences of this class.");
  const first=target.reduce((a,b)=>a.date!<b.date!?a:b).date!,
    last=target.reduce((a,b)=>a.date!>b.date!?a:b).date!;
  const travel=Math.max(0,...(data.travelRules||[]).filter(r=>!r.archived).map(r=>r.minimumMinutes));
  const pad=8+Math.ceil(travel/1440);
  const all=resolveOccurrences(data,datePlus(monday(first),-pad),datePlus(monday(last),6+pad));
  const excluded=new Set(target.map(s=>s.id));
  const index=new ResourceScheduleIndex(all.filter(s=>!excluded.has(s.id)));
  const campus=data.campuses?.find(c=>c.id===series.campusId);
  const duration=minutes(selected.end)-minutes(selected.start);
  const base={day:weekday(selected.date),start:selected.start,locationId:selected.locationId};
  function evaluate(day:number,start:string,locationId=selected.locationId):Candidate {
    const end=timeLabel(minutes(start)+duration);
    const patch:SeriesPatch={dayOfWeek:day,startLocalTime:start,endLocalTime:end,
      ...(locationId!==selected.locationId?{locationId}: {})};
    const result:Candidate={day,start,end,patch,valid:false,score:null,checkedWeeks:unique,blockedWeeks:[],conflicts:[]};
    try{
      if(day<1||day>7||!Number.isInteger(day)||!validTime(start)||!validTime(end)||duration<=0)
        throw new Error("Invalid candidate time.");
      if(!campus || start<campus.openingTime || end>campus.closingTime)throw new Error("Outside campus opening hours.");
      const proposed=target.map(s=>{
        const date=datePlus(monday(s.originalDate||s.date!),day-1);
        const effectiveRoom=locationId!==selected.locationId?locationId:s.locationId;
        const room=data.rooms.find(r=>r.id===effectiveRoom);
        return {...s,date,day:days[day-1],start,end,locationId:effectiveRoom,room:room?.room||effectiveRoom||"",
          capacity:room?.capacity||0,startAtUtc:toUtc(date,start,s.timeZone!),endAtUtc:toUtc(date,end,s.timeZone!)};
      });
      // Include all related bookings, plus complete staff weeks for workload.
      // Cross-campus travel is included even when the display campus differs.
      const neighbours=new Map<string,Session>();
      for(const s of proposed){
        const r=rangeOf(s), margin=travel*60000;
        for(const n of index.queryMany(resourcesOf(s),{start:r.start-margin,end:r.end+margin}))
          neighbours.set(n.id,n);
        const wk=monday(s.date!);
        const from=Date.parse(toUtc(wk,"00:00",s.timeZone!))-86400000;
        const until=Date.parse(toUtc(datePlus(wk,7),"00:00",s.timeZone!))+86400000;
        for(const id of s.staffIds||[])for(const n of index.query({kind:"Lecturer",id},{start:from,end:until}))
          neighbours.set(n.id,n);
      }
      const ids=new Set(proposed.map(s=>s.id));
      result.conflicts=detectOccurrenceConflicts(data,[...neighbours.values(),...proposed])
        .filter(c=>c.occurrenceIds?.some(id=>ids.has(id)));
      // Travel remains Medium in the existing engine, but is a blocking
      // candidate constraint here. No silent acceptance of travel violations.
      const blocking=result.conflicts.filter(c=>c.severity!=="Medium"||c.type==="Campus travel time");
      const blockedIds=new Set(blocking.flatMap(c=>c.occurrenceIds||[]));
      result.blockedWeeks=proposed.filter(s=>blockedIds.has(s.id)).map(s=>s.teachingWeek!);
      result.valid=blocking.length===0;
      if(result.valid){
        // Transparent provisional preferences, not a global optimiser.
        const distance=Math.abs(minutes(start)-minutes(base.start));
        const roomPenalty=locationId!==base.locationId?10:0;
        const dayPenalty=day!==base.day?8:0;
        result.score=Math.max(0,100-roomPenalty-dayPenalty-Math.min(30,Math.round(distance/30)*2));
      }
    }catch(e){result.error=(e as Error).message;result.blockedWeeks=unique;}
    return result;
  }
  return {evaluate,weeks:unique,duration};
}
