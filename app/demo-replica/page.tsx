"use client";
import {useState} from "react";
import Link from "next/link";
import {AppShell} from "@/components/app-shell";
import {useCampusData} from "@/components/data-context";
import {readReplicaFile} from "@/lib/demo-replica";
export default function ScheduleReplica(){
  const c=useCampusData();
  const [file,setFile]=useState<File|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState("");
  return <AppShell title="Schedule Replica" subtitle="Explore a pseudonymised source timetable without replacing shared data">
  <section className="enterprise-card max-w-3xl space-y-5 p-6">
    <h2 className="text-xl font-bold">Load an institutional scheduling replica</h2>
    <p className="text-sm text-slate-600">Choose the CTI replica JSON or JSON.GZ file. The timetable is processed in this browser only. It is not uploaded to the shared database, and is cleared when you reload the application.</p>
    <label className="block text-sm font-semibold">Replica file<input type="file" accept=".json,.gz,application/json,application/gzip" className="mt-2 block w-full rounded-xl border p-3 text-sm" onChange={e=>{setFile(e.target.files?.[0]||null);setError("");}}/></label>
    <button className="btn-primary" disabled={!file||busy} onClick={async()=>{if(!file)return;setBusy(true);setError("");try{c.activateReplica(await readReplicaFile(file));}catch(e){setError((e as Error).message);}finally{setBusy(false);}}}>{busy?"Preparing replica…":"Load replica"}</button>
    {error&&<p role="alert" className="text-sm text-red-700">{error}</p>}
    {c.rawData.demoReplica&&<div className="rounded-xl bg-teal-50 p-4 text-sm text-teal-900"><p className="font-bold">{c.rawData.demoReplica.rowCount.toLocaleString()} session rows · {c.rawData.demoReplica.activityCount.toLocaleString()} source activity IDs</p><p>{c.rawData.demoReplica.start} to {c.rawData.demoReplica.end}</p><div className="mt-3 flex flex-wrap gap-2"><Link href="/timetable" className="btn-primary">Open timetable</Link><Link href="/reports" className="btn-secondary">Open reports</Link><button className="btn-secondary" onClick={c.exitReplica}>Exit replica</button></div></div>}
    <div className="space-y-2 rounded-xl bg-slate-50 p-4 text-sm text-slate-600"><h3 className="font-bold text-slate-800">Source fidelity and limitations</h3><p>Every dated row is retained, including parallel allocations and cancellations. IDs, campuses and names are pseudonyms. Source publication flags do not imply a CTI approval or published snapshot.</p><p>The report has no individual student allocations, room capacities or availability rules. Room capacities are illustrative, rounded up from the largest recorded planned size, and opening hours are assumed to be 08:00–21:00 daily. Overlaps indicate identical resource field values, not confirmed clashes.</p><p>The replica is read-only and separate from the shared sample. Only use files you are authorised to inspect.</p></div>
  </section></AppShell>;
}
