import type {AppData,Session,Conflict,Room,Lecturer} from "@/types";
import type {ScheduleSeries,TeachingWeek} from "@/types/scheduling";
import {datePlus,monday,weekday,toUtc,validDate,validTime,days} from "./academic";
import {resolveOccurrences} from "./recurrence";
import {detectOccurrenceConflicts} from "./constraints";
import {ResourceScheduleIndex,resourcesOf,rangeOf} from "./resource-schedule-index";

type Row=[string,string,string,string,string,string,string,number,string,string,string,string,string,string|null,string|null];
export type ReplicaSource={format:"cti-demo-replica-v1";sourceDate:string;rows:Row[]};
export type ReplicaMeta={sourceDate:string;rowCount:number;activityCount:number;start:string;end:string;studentEvidence:"Unavailable";capacityEvidence:"Synthetic"};
const yearId="DEMO-2026";
const unique=<T>(a:T[])=>[...new Set(a)];
export async function readReplicaFile(file:File):Promise<AppData>{
  if(file.size>30*1024*1024)throw new Error("Maximum compressed file size is 30 MB.");
  const gzip=file.name.toLowerCase().endsWith(".gz");
  const stream=gzip?file.stream().pipeThrough(new DecompressionStream("gzip")):file.stream();
  const source=JSON.parse(await new Response(stream).text()) as ReplicaSource;
  return buildReplica(source);
}
export function buildReplica(source:ReplicaSource):AppData{
  if(source.format!=="cti-demo-replica-v1"||!validDate(source.sourceDate)||!Array.isArray(source.rows)||!source.rows.length||source.rows.length>250000)
    throw new Error("Choose a valid CTI pseudonymised schedule file (up to 250,000 rows).");
  const rows=source.rows;
  for(const r of rows){
    if(!Array.isArray(r)||r.length!==15||!r.slice(0,7).every(x=>typeof x==="string")||
      !r.slice(8,13).every(x=>typeof x==="string")||!r[0]||!r[1]||!r[6]||
      !validDate(r[3])||!validTime(r[4])||!validTime(r[5])||r[4]>=r[5]||
      !Number.isFinite(r[7])||r[7]<0)throw new Error("Invalid dated session in replica.");
  }
  let first=rows[0][3],last=first;
  for(const r of rows){if(r[3]<first)first=r[3];if(r[3]>last)last=r[3];}
  const begin=monday(first),finish=datePlus(monday(last),6);
  if(finish>datePlus(begin,370))throw new Error("Replica must fit a single reporting year.");
  const teachingWeeks:TeachingWeek[]=[],weekByDate=new Map<string,number>();
  for(let date=begin,n=1;date<=finish;date=datePlus(date,7),n++){
    teachingWeeks.push({id:"DW-"+n,academicYearId:yearId,weekNumber:n,startDate:date,endDate:datePlus(date,6),isTeachingWeek:true,label:"Replica reporting week"});
    for(let i=0;i<7;i++)weekByDate.set(datePlus(date,i),n);
  }
  const campuses=unique(rows.map(r=>r[0])).map((name,i)=>({id:"DC-"+(i+1),name,code:"DC-"+(i+1),active:true,timeZone:"Europe/London",openingTime:"08:00",closingTime:"21:00"}));
  const campusMap=new Map(campuses.map(c=>[c.name,c]));
  const programmes=campuses.map(c=>({id:c.id+"-P",code:c.code+"-P",name:"Demo programme",campus:c.name,academicYear:"2026/27",status:"Active"}));
  const roomMap=new Map<string,Room>(),staffMap=new Map<string,Lecturer>(),moduleMap=new Map<string,AppData["modules"][number]>();
  const key=(...values:unknown[])=>JSON.stringify(values);
  for(const r of rows){
    const [campus,, ,,, ,subject,size,, ,room,staff]=r;
    const campusId=campusMap.get(campus)!.id, mk=key(campus,subject);
    if(!moduleMap.has(mk))moduleMap.set(mk,{id:"DM-"+(moduleMap.size+1),code:"DM-"+(moduleMap.size+1),name:subject,course:"Demo programme",campus,programmeId:campusId+"-P"});
    const m=moduleMap.get(mk)!;
    if(room){
      const rk=key(campus,room);
      if(!roomMap.has(rk))roomMap.set(rk,{id:"DR-"+(roomMap.size+1),room,building:"Demo building",campus,type:/online|external/i.test(campus)?campus:"Teaching space",capacity:10,status:"Available"});
      const rr=roomMap.get(rk)!;rr.capacity=Math.max(rr.capacity,Math.ceil(size/10)*10);
    }
    if(staff){
      if(!staffMap.has(staff))staffMap.set(staff,{id:"DL-"+(staffMap.size+1),name:staff,department:"Demo faculty",modules:[],weeklyHours:0,availability:"Mon-Sun 08:00-21:00",workload:"Normal",primaryCampus:campus,additionalCampuses:[],maxWeeklyHours:40});
      const l=staffMap.get(staff)!;
      if(l.primaryCampus!==campus&&!l.additionalCampuses!.includes(campus))l.additionalCampuses!.push(campus);
      if(!l.modules.includes(m.code))l.modules.push(m.code);
    }
  }
  const series:ScheduleSeries[]=[],sessions:Session[]=[],patterns=new Map<string,ScheduleSeries[]>(),occupiedDates=new Map<string,Set<string>>();
  const times=new Map<string,string>();
  function utc(date:string,time:string){
    const k=date+"T"+time;let u=times.get(k);if(!u){u=toUtc(date,time,"Europe/London");times.set(k,u);}return u;
  }
  for(const r of rows){
    const [campus,activityId,activityName,date,start,end,subject,size,marker,activityType,roomLabel,staffLabel,scheduler,whenScheduled,lastChanged]=r;
    const c=campusMap.get(campus)!,m=moduleMap.get(key(campus,subject))!,room=roomMap.get(key(campus,roomLabel)),staff=staffMap.get(staffLabel);
    const week=weekByDate.get(date)!,day=weekday(date),status=activityType==="WRB-CANCELLED"?"Cancelled":marker==="P"?"Published":"Scheduled";
    // Same activity/date/time rows may encode different allocations. Preserve
    // each row, even when its visible values are identical, in parallel patterns.
    const pk=key(activityId,activityName,campus,day,start,end,subject,size,marker,activityType,roomLabel,staffLabel);
    const list=patterns.get(pk)||[];
    let s=list.find(a=>!occupiedDates.get(a.id)!.has(date));
    if(!s){
      s={id:"DS-"+(series.length+1),campusId:c.id,programmeId:c.id+"-P",moduleId:m.id!,academicYearId:yearId,dayOfWeek:day,startLocalTime:start,endLocalTime:end,timeZone:c.timeZone,startDate:date,endDate:date,teachingWeeks:[],staffIds:staff?[staff.id!]:[],locationId:room?.id||"",studentIds:[],plannedSize:size,status,createdAt:source.sourceDate+"T00:00:00Z"};
      series.push(s);list.push(s);patterns.set(pk,list);occupiedDates.set(s.id,new Set());
    }
    occupiedDates.get(s.id)!.add(date);s.startDate=s.startDate<date?s.startDate:date;s.endDate=s.endDate>date?s.endDate:date;s.teachingWeeks.push(week);
    sessions.push({id:s.id+"@"+date,seriesId:s.id,source:"Base",date,originalDate:date,day:days[day-1],teachingWeek:week,academicYearId:yearId,campusId:c.id,campus,moduleId:m.id,moduleCode:m.code,moduleName:subject,course:"Demo programme",group:activityName,start,end,timeZone:c.timeZone,startAtUtc:utc(date,start),endAtUtc:utc(date,end),staffIds:s.staffIds,lecturer:staff?.name||"Unassigned",locationId:room?.id,room:room?.room||"Unassigned",studentIds:[],enrolled:size,capacity:room?.capacity||0,status,sourceActivityId:activityId,sourceActivityType:activityType,sourcePublicationMarker:marker,sourceScheduler:scheduler,sourceScheduledAt:whenScheduled,sourceChangedAt:lastChanged});
  }
  for(const s of series)s.teachingWeeks.sort((a,b)=>a-b);
  sessions.sort((a,b)=>a.startAtUtc!.localeCompare(b.startAtUtc!)||a.id.localeCompare(b.id));
  return {schemaVersion:"5.0.0",dataRevision:1,rooms:[...roomMap.values()],lecturers:[...staffMap.values()],modules:[...moduleMap.values()],programmes,students:[],studentGroups:[],sessions,series,templates:[],campuses,academicYears:[{id:yearId,name:"Replica 2026/27",startDate:begin,endDate:finish}],terms:[],teachingWeeks,variants:[],exceptions:[],availabilityRules:[],travelRules:[],allocations:[],conflictReviews:[],publications:[],audit:[],conflicts:[],requirements:[],publication:{version:0,status:"Draft",scope:"Replica only",notes:"Source publication markers preserved; no actual publication snapshot supplied."},demoReplica:{sourceDate:source.sourceDate,rowCount:rows.length,activityCount:new Set(rows.map(r=>r[1])).size,start:first,end:last,studentEvidence:"Unavailable",capacityEvidence:"Synthetic"}};
}
// Pre-resolved immutable local rows prevent expensive full-series expansion.
// Shared data always goes through the original canonical recurrence engine.
export function resolveDisplayOccurrences(data:AppData,start:string,end:string,includeCancelled=false){
  if(!data.demoReplica)return resolveOccurrences(data,start,end,includeCancelled);
  return data.sessions.filter(s=>s.date!>=start&&s.date!<=end&&(includeCancelled||s.status!=="Cancelled"));
}
export function displayConflicts(data:AppData,sessions:Session[]):Conflict[]{
  if(!data.demoReplica)return detectOccurrenceConflicts(data,sessions);
  // The source has no verified student assignments, availability or room
  // capacities. Show overlaps of known resource field values, not invented
  // student clashes or unverified constraint violations.
  const index=new ResourceScheduleIndex(sessions),pairs=new Map<string,Conflict>();
  for(const a of sessions){
    if(a.status==="Cancelled")continue;
    for(const r of resourcesOf(a)){
      for(const b of index.query(r,rangeOf(a))){
        if(a.id>=b.id)continue;
        const type=r.kind==="Room"?"Location double booking":"Staff double booking",id=type+":"+a.id+"|"+b.id;
        if(!pairs.has(id))pairs.set(id,{id,fingerprint:id,type,severity:"Critical",module:a.moduleName+" / "+b.moduleName,lecturer:a.lecturer+" / "+b.lecturer,room:a.room+" / "+b.room,time:a.date+" "+a.start+"–"+a.end,description:"Overlapping source resource field values; review simultaneous allocations before treating as an error.",fix:"Compare the resource timelines.",occurrenceIds:[a.id,b.id],seriesIds:[a.seriesId!,b.seriesId!],campusIds:[a.campusId!,b.campusId!],resolved:false,resolutionStatus:"Open"});
      }
    }
  }
  return [...pairs.values()];
}
