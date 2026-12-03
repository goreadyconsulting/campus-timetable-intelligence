"use client";
import { useEffect, useMemo, useState } from "react";
import { DateTime } from "luxon";
import type { Session } from "@/types";
import { useCampusData } from "./data-context";
import { ScopedChange } from "./scoped-change";
import { datePlus, days, monday, toUtc } from "@/lib/academic";
import { minutes } from "@/lib/constraints";
import { resolveDisplayOccurrences } from "@/lib/demo-replica";
import { seriesOccurrences } from "@/lib/change-review";
import { ResourceScheduleIndex, resourcesOf, resourceKey, type ResourceRef } from "@/lib/resource-schedule-index";
import { createCandidateEngine, conflictKind, resourceTimelines, timeLabel, type Candidate } from "@/lib/scheduling-workspace";

const tones={student:"border-violet-300 bg-violet-100 text-violet-900",staff:"border-amber-300 bg-amber-100 text-amber-900",room:"border-rose-300 bg-rose-100 text-rose-900",other:"border-slate-300 bg-slate-100 text-slate-800",free:"border-emerald-200 bg-emerald-50 text-emerald-900"};
const kinds={student:"Student",staff:"Lecturer",room:"Room",other:"Restriction",free:"Available"};
const fmt=(n:number,zone:string)=>DateTime.fromMillis(n,{zone}).toFormat("HH:mm");
export function SchedulingWorkspace(){
  const c=useCampusData(),d=c.rawData;
  const [query,setQuery]=useState(""),[selectedId,setSelectedId]=useState(""),[clashOnly,setClashOnly]=useState(false);
  const [weeks,setWeeks]=useState<number[]>([]),[chosen,setChosen]=useState<Candidate|null>(null);
  const [review,setReview]=useState<Candidate|null>(null),[student,setStudent]=useState(""),[showGrid,setShowGrid]=useState(false);
  const [dayOffset,setDayOffset]=useState(0);
  const [step,setStep]=useState(30);
  const clashes=useMemo(()=>{
    const map=new Map<string,typeof c.data.conflicts>();
    for(const x of c.data.conflicts)for(const id of x.occurrenceIds||[]){const a=map.get(id)||[];a.push(x);map.set(id,a);}
    return map;
  },[c.data.conflicts]);
  const queue=useMemo(()=>c.data.sessions.filter(s=>(!clashOnly||clashes.has(s.id))&&
    [s.moduleName,s.moduleCode,s.room,s.lecturer,s.course,s.campus,s.sourceActivityId,s.sourceActivityType,s.group].join(" ").toLowerCase().includes(query.trim().toLowerCase())),
    [c.data.sessions,query,clashOnly,clashes]);
  const selected=queue.find(s=>s.id===selectedId)||queue[0];
  useEffect(()=>{setWeeks(selected?.teachingWeek?[selected.teachingWeek]:[]);setChosen(null);setStudent("");setShowGrid(false);setDayOffset(0);},[selected?.id]);
  const pattern=useMemo(()=>selected?(d.demoReplica?d.sessions.filter(s=>s.seriesId===selected.seriesId):seriesOccurrences(d,selected.seriesId!)).filter(s=>s.status!=="Cancelled"&&(selected.id.includes("+")?s.id===selected.id:!s.id.includes("+"))):[],[d,selected?.seriesId,selected?.id]);
  const currentWeeks=weeks.filter(w=>pattern.some(s=>s.teachingWeek===w));
  const targetWeeks=currentWeeks.length?currentWeeks:selected?.teachingWeek?[selected.teachingWeek]:[];
  useEffect(()=>{setChosen(null);setReview(null);},[d.dataRevision]);
  const zone=selected?.timeZone||"Europe/London";
  const selectedDay=selected?.date?datePlus(selected.date,dayOffset):c.weekStart;
  const campus=d.campuses?.find(x=>x.id===selected?.campusId);
  const open=minutes(campus?.openingTime||"08:00"),close=minutes(campus?.closingTime||"20:00");
  const bounds=useMemo(()=>({start:Date.parse(toUtc(selectedDay,timeLabel(open),zone)),end:Date.parse(toUtc(selectedDay,timeLabel(close),zone))}),[selectedDay,open,close,zone]);
  const index=useMemo(()=>{try{return new ResourceScheduleIndex(resolveDisplayOccurrences(d,datePlus(selectedDay,-1),datePlus(selectedDay,1)));}catch{return null;}},[d,selectedDay]);
  const pinned=useMemo(()=>selected?resourcesOf(selected).filter(r=>r.kind!=="Student"||r.id===(student||selected.studentIds?.[0])):[],[selected,student]);
  const timelines=index?resourceTimelines(index,pinned,bounds.start,bounds.end):[];
  const studentClashes=selected?(clashes.get(selected.id)||[]).filter(x=>conflictKind(x.type)==="student"): [];
  const affected=[...new Set(studentClashes.flatMap(x=>x.studentIds||[]))];
  const engine=useMemo(()=>{
    if(!selected||!showGrid)return {value:null,error:""};
    try{return {value:createCandidateEngine(d,selected,targetWeeks),error:""};}catch(e){return {value:null,error:(e as Error).message};}
  },[d,selected,showGrid,targetWeeks.join(",")]);
  const slots=useMemo(()=>{
    if(!engine.value)return [];
    const grid:Candidate[][]=[];
    for(let day=1;day<=7;day++){
      const line:Candidate[]=[];
      for(let m=open;m+engine.value.duration<=close;m+=step)line.push(engine.value.evaluate(day,timeLabel(m)));
      grid.push(line);
    }
    return grid;
  },[engine.value,open,close,step]);
  const alternatives=useMemo(()=>slots.flat().filter(s=>s.valid).sort((a,b)=>(b.score||0)-(a.score||0)||a.day-b.day||a.start.localeCompare(b.start)).slice(0,5),[slots]);
  function label(r:ResourceRef){return r.kind==="Room"?d.rooms.find(x=>x.id===r.id)?.room||r.id:r.kind==="Lecturer"?d.lecturers.find(x=>x.id===r.id)?.name||r.id:d.students?.find(x=>x.id===r.id)?.name||r.id;}
  const cellKind=(s:Candidate)=>s.valid?"free":s.error?"other":conflictKind(s.conflicts[0]?.type||"Restriction");
  return <div className="space-y-4" aria-label="Scheduling workspace">
    <section className="enterprise-card overflow-hidden">
      <div className="bg-slate-900 px-5 py-5 text-white">
        <p className="text-xs font-semibold uppercase tracking-widest text-teal-300">Scheduling workstation</p>
        <div className="mt-2 flex flex-wrap items-end justify-between gap-4"><div><h2 className="text-xl font-bold">Resource &amp; conflict explorer</h2><p className="mt-1 text-sm text-slate-300">Inspect an activity, compare its resources and find valid teaching positions.</p></div><div className="flex flex-wrap gap-2"><button className="rounded border border-slate-600 px-3 py-2 text-xs" onClick={()=>c.setWeekStart(datePlus(c.weekStart,-7))}>Previous week</button><button className="rounded border border-slate-600 px-3 py-2 text-xs" onClick={()=>c.setWeekStart(datePlus(c.weekStart,7))}>Next week</button></div><div className="flex gap-6 text-sm"><div><strong className="block text-xl">{c.data.sessions.length}</strong>Classes this week</div><div><strong className="block text-xl text-rose-300">{c.data.conflicts.length}</strong>Constraints</div></div></div>
      </div>
      <div className="grid min-w-0 xl:grid-cols-[280px_minmax(0,1fr)]">
        <aside className="border-b border-slate-200 bg-slate-50 p-3 xl:border-b-0 xl:border-r">
          <div className="flex items-center justify-between"><h3 className="text-sm font-bold">Activity queue</h3><span className="text-xs text-slate-500">{queue.length} results</span></div>
          <input className="input mt-3 w-full" aria-label="Search scheduling activities" placeholder="Search class or resource" value={query} onChange={e=>setQuery(e.target.value)}/>
          <label className="my-3 flex items-center gap-2 text-xs font-semibold"><input type="checkbox" checked={clashOnly} onChange={e=>setClashOnly(e.target.checked)}/>Clashes only</label>
          <div className="max-h-[580px] space-y-1 overflow-y-auto pr-1">
            {queue.slice(0,300).map(s=><button key={s.id} onClick={()=>setSelectedId(s.id)} aria-pressed={selected?.id===s.id} className={"block w-full rounded-lg border p-3 text-left "+(selected?.id===s.id?"border-teal-600 bg-teal-50 ring-1 ring-teal-600":"border-slate-200 bg-white hover:bg-slate-50")}>
              <div className="flex items-start justify-between gap-2"><strong className="text-xs">{s.moduleName}</strong>{clashes.has(s.id)&&<span className="rounded bg-rose-100 px-1.5 text-[10px] font-bold text-rose-800">{clashes.get(s.id)!.length} issues</span>}</div>
              <p className="mt-1 text-[11px] text-slate-600">{s.day.slice(0,3)} {s.start}–{s.end} · {s.room}</p>
              <p className="text-[11px] text-slate-500">{s.campus} · {s.enrolled} planned{s.sourceActivityType?" · "+s.sourceActivityType:""}</p>
            </button>)}
            {queue.length>300&&<p className="p-2 text-xs text-slate-500">Showing first 300. Search to narrow results.</p>}
            {!queue.length&&<p className="p-4 text-xs text-slate-500">No classes match this selection.</p>}
          </div>
        </aside>
        {selected?<div className="min-w-0 space-y-4 p-4">
          <div className="flex flex-wrap items-start justify-between gap-3"><div><p className="text-xs font-semibold text-teal-700">{selected.sourceActivityId||selected.moduleCode} · {selected.campus}{selected.sourceActivityType?" · "+selected.sourceActivityType:""}</p><h3 className="text-lg font-bold">{selected.moduleName}</h3><p className="text-sm text-slate-500">{selected.date} · {selected.start}–{selected.end} · {selected.enrolled} planned</p></div><button className="btn-secondary" disabled={!c.canWrite} onClick={()=>setReview({day:0,start:selected.start,end:selected.end,patch:{},valid:true,score:null,checkedWeeks:[],blockedWeeks:[],conflicts:[]})}>Edit class</button></div>
          <div className="rounded-xl border border-slate-200 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2"><h4 className="text-sm font-bold">Teaching weeks to check</h4><div className="flex gap-3 text-xs font-semibold text-teal-700"><button onClick={()=>{setWeeks(pattern.map(s=>s.teachingWeek!));setChosen(null);}}>All active</button><button onClick={()=>{setWeeks([selected.teachingWeek!]);setChosen(null);}}>This week</button></div></div>
            <div className="mt-2 flex flex-wrap gap-1">{pattern.map(s=><button key={s.id} aria-pressed={targetWeeks.includes(s.teachingWeek!)} title={s.date+" · "+s.start+"–"+s.end+(s.variantId?" · Changed":"")} onClick={()=>{setWeeks(old=>old.includes(s.teachingWeek!)?old.filter(w=>w!==s.teachingWeek):[...old,s.teachingWeek!]);setChosen(null);}} className={"h-8 min-w-8 rounded border px-1.5 text-xs font-semibold "+(targetWeeks.includes(s.teachingWeek!)?"border-teal-700 bg-teal-700 text-white":"border-slate-200 bg-white text-slate-600")}>{s.teachingWeek}{s.variantId?"*":""}</button>)}</div>
            <p className="mt-2 text-xs text-slate-500">{targetWeeks.length} weeks selected · * changed occurrence</p>
          </div>
          <div className="rounded-xl border border-slate-200">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b p-3"><div><h4 className="text-sm font-bold">Multi-resource day view</h4><p className="text-xs text-slate-500">{selectedDay} · {zone}</p></div><div className="flex gap-2"><button className="btn-secondary" onClick={()=>setDayOffset(x=>x-1)}>Previous day</button><button className="btn-secondary" onClick={()=>setDayOffset(x=>x+1)}>Next day</button></div></div>
            {selected.studentIds?.length? <div className="flex flex-wrap items-center gap-2 px-3 pt-3 text-xs"><label htmlFor="focus-student">Student resource</label><select id="focus-student" className="input max-w-full" value={student||selected.studentIds[0]} onChange={e=>setStudent(e.target.value)}>{selected.studentIds.map(id=><option key={id} value={id}>{d.students?.find(s=>s.id===id)?.name||id}{affected.includes(id)?" · Clash":""}</option>)}</select><span className="text-violet-700">{affected.length} students with recorded clashes</span></div>:null}
            <div className="overflow-x-auto p-3"><div className="min-w-[720px]">
              <div className="grid grid-cols-[150px_minmax(0,1fr)]"><div/><div className="relative h-6 border-b">{Array.from({length:Math.floor((close-open)/60)+1},(_,i)=><span key={i} className="absolute -translate-x-1/2 text-[10px] text-slate-500" style={{left:100*i*60/(close-open)+"%"}}>{timeLabel(open+i*60)}</span>)}</div></div>
              {timelines.map(t=>{const sorted=t.sessions.map(s=>({s,a:Math.max(bounds.start,Date.parse(s.startAtUtc!)),b:Math.min(bounds.end,Date.parse(s.endAtUtc!))}));const ends:number[]=[];const entries=sorted.map(e=>{let lane=ends.findIndex(v=>v<=e.a);if(lane<0)lane=ends.length;ends[lane]=e.b;return {...e,lane};});return <div key={resourceKey(t.resource)} className="grid grid-cols-[150px_minmax(0,1fr)] border-b"><div className="p-2 text-xs"><strong className="block break-words">{label(t.resource)}</strong><span className="text-slate-500">{t.resource.kind}</span></div><div className="relative bg-slate-50" style={{height:Math.max(1,ends.length)*45+10,backgroundImage:"linear-gradient(to right,#e2e8f0 1px,transparent 1px)",backgroundSize:100*60/(close-open)+"% 100%"}}>
                {entries.map(({s,a,b,lane})=>{const own=s.id===selected.id;const overlaps=t.sessions.some(o=>o.id!==s.id&&Date.parse(o.startAtUtc!)<b&&Date.parse(o.endAtUtc!)>a);return <button key={s.id} title={s.moduleName+" · "+fmt(a,zone)+"–"+fmt(b,zone)} onClick={()=>{if(queue.some(q=>q.id===s.id))setSelectedId(s.id);else{setReview(null);setDayOffset(0);c.setWeekStart(monday(s.date!));c.setCampus(s.campus);setQuery("");setClashOnly(false);setSelectedId(s.id);}}} className={"absolute overflow-hidden rounded border px-1.5 py-1 text-left text-[10px] leading-tight "+(own?"border-teal-800 bg-teal-700 text-white":overlaps?tones[conflictKind(t.resource.kind)]: "border-blue-200 bg-blue-50 text-blue-900")} style={{left:(a-bounds.start)/(bounds.end-bounds.start)*100+"%",width:(b-a)/(bounds.end-bounds.start)*100+"%",top:5+lane*45,height:40}}><strong className="block truncate">{s.moduleName}</strong><span>{fmt(a,zone)}–{fmt(b,zone)}</span></button>})}
              </div></div>})}
              {!index&&<p className="p-3 text-sm text-rose-700">Resource timetable could not be resolved.</p>}
            </div></div><p className="px-3 pb-3 text-xs text-slate-500">Teal: selected class · Blue: other booking · Coloured overlap: conflicting booking. Blank space shows no booking, not confirmed availability.</p>
          </div>
          <div className="rounded-xl border p-3"><h4 className="text-sm font-bold">Recorded constraints</h4>{(clashes.get(selected.id)||[]).length?(clashes.get(selected.id)||[]).map(x=><div key={x.id} className={"mt-2 rounded border p-2 text-xs "+tones[conflictKind(x.type)]}><strong>{x.type}</strong><p>{x.description}</p></div>):<p className="mt-2 text-xs text-emerald-700">No recorded conflicts in the current week.</p>}</div>
        </div>:<p className="p-8 text-sm text-slate-500">Choose an activity from the queue to explore its resources.</p>}
      </div>
    </section>
    {selected&&<section className="enterprise-card p-4">
      <div className="flex flex-wrap items-start justify-between gap-3"><div><h3 className="font-bold">Find suitable teaching positions</h3><p className="text-xs text-slate-500">Check the complete class duration across {targetWeeks.length} selected weeks. Existing room and staff allocations are retained for each occurrence.</p></div><div className="flex flex-wrap items-center gap-2"><label className="text-xs font-semibold">Start interval <select aria-label="Candidate start interval" className="input ml-1" value={step} onChange={e=>{setStep(Number(e.target.value));setChosen(null);}}>{[5,15,30,60].map(n=><option key={n} value={n}>{n} min</option>)}</select></label><button className="btn-primary" disabled={c.replicaActive} onClick={()=>{setShowGrid(v=>!v);setChosen(null);}}>{showGrid?"Hide positions":"Evaluate positions"}</button></div></div>
      {c.replicaActive&&<p className="mt-3 text-xs text-amber-800">Candidate suitability checks are disabled for the replica because verified availability and student allocations are missing. Resource overlaps are still visible.</p>}
      {engine.error&&<p className="mt-3 text-sm text-rose-700">{engine.error}</p>}
      {showGrid&&slots.length>0&&<>
        <div className="mt-4 flex flex-wrap gap-2">{Object.entries(kinds).map(([key,name])=><span key={key} className={"rounded border px-2 py-1 text-xs "+tones[key as keyof typeof tones]}>{name}</span>)}</div>
        <div className="mt-3 overflow-x-auto"><table className="w-full min-w-[700px] text-xs"><thead><tr><th>Day</th>{slots[0].map(s=><th key={s.start}>{s.start}</th>)}</tr></thead><tbody>{slots.map((row,i)=><tr key={i}><th>{days[i].slice(0,3)}</th>{row.map(s=><td key={s.start} className="!p-1"><button title={s.valid?"Valid · score "+s.score:s.error||s.conflicts.map(x=>x.type).join(", ")} aria-label={days[i]+" "+s.start+" "+(s.valid?"available":"blocked")} aria-pressed={chosen?.day===s.day&&chosen.start===s.start} className={"w-full min-w-11 rounded border p-2 font-semibold "+tones[cellKind(s)]+(chosen?.day===s.day&&chosen.start===s.start?" ring-2 ring-slate-900":"")} onClick={()=>setChosen(s)}>{s.valid?s.score: s.blockedWeeks.length+"×"}</button></td>)}</tr>)}</tbody></table></div>
        {chosen&&<div className="mt-3 rounded-lg border p-3"><strong className="text-sm">{days[chosen.day-1]} {chosen.start}–{chosen.end} · {chosen.valid?"Valid across selected weeks":"Blocked in weeks "+chosen.blockedWeeks.join(", ")}</strong>{chosen.error&&<p className="text-xs text-rose-700">{chosen.error}</p>}{chosen.conflicts.slice(0,8).map(x=><p key={x.id} className="mt-1 text-xs text-slate-600">{x.type} · {x.time} · {x.description}</p>)}<button disabled={!chosen.valid||!c.canWrite||targetWeeks.length!==1||targetWeeks[0]!==selected.teachingWeek} className="btn-primary mt-3" onClick={()=>{const fresh=engine.value?.evaluate(chosen.day,chosen.start);if(fresh?.valid)setReview(fresh);}}>Preview change</button>{(targetWeeks.length!==1||targetWeeks[0]!==selected.teachingWeek)&&<p className="mt-2 text-xs text-slate-500">Multi-week evaluation is read-only. Select this occurrence’s week to preview a change, then use the existing scoped editor.</p>}</div>}
        <h4 className="mt-5 text-sm font-bold">Ranked valid alternatives</h4><div className="mt-2 grid gap-2 sm:grid-cols-2 xl:grid-cols-5">{alternatives.map(s=><button key={s.day+"-"+s.start} onClick={()=>setChosen(s)} className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-left text-xs"><strong className="block text-emerald-900">{days[s.day-1]} {s.start}</strong><span>{s.score}/100 · {s.checkedWeeks.length} weeks</span></button>)}</div><p className="mt-3 text-xs text-slate-500">Provisional preference score favours minimal changes to day, time and room; not a global timetable optimiser. All resource restrictions are checked before scoring.</p>
      </>}
    </section>}
    {review&&selected&&<ScopedChange occurrence={selected} initialPatch={review.patch} existing={d.variants?.find(v=>v.id===selected.variantId&&(v.scope==="single_occurrence"||v.operation==="additional_session"))} onClose={()=>setReview(null)}/>}
  </div>;
}
