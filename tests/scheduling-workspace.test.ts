import test from "node:test";
import assert from "node:assert/strict";
import { fixture } from "./fixture";
import { resolveOccurrences } from "../lib/recurrence";
import { ResourceScheduleIndex, rangeOf, freeRanges } from "../lib/resource-schedule-index";
import { createCandidateEngine, resourceTimelines } from "../lib/scheduling-workspace";

test("resource index uses half-open UTC intervals, ignores cancelled classes and deduplicates matches",()=>{
 const d=fixture(),s=resolveOccurrences(d,"2026-09-01","2027-08-31")[0],r=rangeOf(s);
 const ix=new ResourceScheduleIndex([s,{...s,id:"cancel",status:"Cancelled"}]);
 assert.equal(ix.size,1);
 assert.equal(ix.query({kind:"Room",id:"R1"},r).length,1);
 assert.equal(ix.query({kind:"Room",id:"R1"},{start:r.end,end:r.end+3600000}).length,0);
 assert.equal(ix.queryMany([{kind:"Room",id:"R1"},{kind:"Lecturer",id:"L1"},{kind:"Student",id:"U1"}],r).length,1);
 assert.equal(ix.query({kind:"Room",id:"R1"},r,new Set([s.id])).length,0);
 assert.deepEqual(freeRanges({start:r.start-3600000,end:r.end+3600000},[r]),[{start:r.start-3600000,end:r.start},{start:r.end,end:r.end+3600000}]);
 assert.equal(resourceTimelines(ix,[{kind:"Room",id:"R1"}],r.start,r.end)[0].free.length,0);
});
test("candidate checks every selected week and identifies precise student and room clashes",()=>{
 const d=fixture(),s=d.series![0];
 d.series!.push({...s,id:"OTHER",startLocalTime:"13:00",endLocalTime:"15:00",staffIds:["L2"],teachingWeeks:[6]});
 const o=resolveOccurrences(d,"2026-09-01","2027-08-31").find(x=>x.seriesId===s.id)!;
 const engine=createCandidateEngine(d,o,[1,6]);
 const bad=engine.evaluate(1,"13:00");
 assert.equal(bad.valid,false);assert.deepEqual(bad.blockedWeeks,[6]);
 assert.ok(bad.conflicts.some(c=>c.type==="Location double booking"));
 assert.ok(bad.conflicts.some(c=>c.type==="Individual student clash"));
 const good=engine.evaluate(1,"09:00");
 assert.equal(good.valid,true);assert.equal(good.score,100);
 assert.deepEqual(good.checkedWeeks,[1,6]);
 assert.equal(engine.evaluate(1,"23:00").valid,false);
});
test("candidate evaluates actual dated room exceptions and original allocations",()=>{
 const d=fixture(),s=resolveOccurrences(d,"2026-09-01","2027-08-31")[0];
 d.exceptions=[{id:"E",resourceType:"Room",resourceId:"R1",resourceName:"Workshop 1",timeZone:"Europe/London",startDate:s.date!,endDate:s.date!,startTime:"13:30",endTime:"14:00",availabilityType:"Unavailable",reason:"Closure",notes:"",createdAt:"2026-09-01"}];
 const engine=createCandidateEngine(d,s,[s.teachingWeek!]);
 assert.equal(engine.evaluate(1,"13:00").valid,false);
 assert.equal(engine.evaluate(1,"13:00","R2").valid,true);
});
