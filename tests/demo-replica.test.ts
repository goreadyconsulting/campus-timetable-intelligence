import test from "node:test";
import assert from "node:assert/strict";
import {buildReplica,resolveDisplayOccurrences,displayConflicts,type ReplicaSource} from "../lib/demo-replica";
const sample:ReplicaSource={format:"cti-demo-replica-v1",sourceDate:"2026-12-03",rows:[
["Demo Campus 01","Activity ID 1","Activity 1","2026-08-31","09:15","10:00","Subject 1",20,"P","Workshop","Room 1","Staff 1","Scheduler 1",null,null],
["Demo Campus 01","Activity ID 1","Activity 1","2026-08-31","09:15","10:00","Subject 1",20,"P","Workshop","Room 1","Staff 1","Scheduler 1",null,null],
["Demo Campus 01","Activity ID 1","Activity 1","2026-09-07","09:15","10:00","Subject 1",20,"P","Workshop","Room 1","Staff 1","Scheduler 1",null,null],
["Demo Campus 01","Activity ID 2","Activity 2","2027-09-01","10:15","11:00","Subject 1",0,"No Room Layout defined","Workshop","","","",null,null],
]};
test("replica preserves repeated source rows, IDs, minute offsets, and missing evidence",()=>{
 const d=buildReplica(sample);
 assert.equal(d.demoReplica?.rowCount,4);assert.equal(d.demoReplica?.activityCount,2);
 assert.equal(d.sessions.length,4);assert.equal(new Set(d.sessions.map(s=>s.id)).size,4);
 assert.equal(d.series!.reduce((n,s)=>n+s.teachingWeeks.length,0),4);
 assert.equal(resolveDisplayOccurrences(d,"2026-08-31","2027-09-01",true).length,4);
 assert.equal(d.sessions[0].start,"09:15");assert.equal(d.sessions[0].sourcePublicationMarker,"P");
 assert.equal(d.sessions.at(-1)?.sourcePublicationMarker,"No Room Layout defined");
 assert.equal(d.rooms.length,1);assert.equal(d.rooms[0].capacity,20);
 assert.equal(d.students?.length,0);assert.equal(d.sessions.at(-1)?.locationId,undefined);
 assert.equal(d.lecturers.length,1);
 const conflicts=displayConflicts(d,d.sessions);
 assert.equal(conflicts.length,2);assert.ok(conflicts.every(c=>c.occurrenceIds?.length===2));
});
