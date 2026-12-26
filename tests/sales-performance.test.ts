import { test } from "node:test";
import assert from "node:assert/strict";
import { visiblePerformanceRep, firstReplyWaits, messageReplyWaits, replyStats, repliesLabel, replyTimeLabel, comparePerformance, performanceSortKey, performanceLeader } from "../src/modules/commerce/performance-model.ts";
import { workingTime } from "../src/modules/calendar/working-time.ts";
import { loadWorkWeeks } from "../src/modules/calendar/service.ts";
import { fakeDb } from "./helpers/fake-db.ts";

const minutes=(waits:any)=>waits?.map((w:any)=>(w.to-w.from)/60000);

test("performance visibility fails closed for own and department scopes", () => {
 const users=new Set(["u1"]);
 assert.equal(visiblePerformanceRep("u2","own","u1",users),false);
 assert.equal(visiblePerformanceRep("u1","own","u1",users),true);
 assert.equal(visiblePerformanceRep("u2","department","u1",users),false);
 assert.equal(visiblePerformanceRep("u1","department","u1",new Set()),false);
 assert.equal(visiblePerformanceRep("u2","all","u1",users),true);
});
test("response uses first successful attributable outbound after opening, not failures, internal, automated or future messages",()=>{
 const opp={id:"o",owner_agent_id:"u1",opened_at:"2026-10-01T10:00:00Z"};
 const base={session_id:"s",sent_by_user_id:"u1",direction:"outbound",status:"sent",is_internal:false,created_at:"2026-10-01T10:05:00Z"};
 const messages=[{...base,created_at:"2026-10-01T09:00:00Z"},{...base,status:"failed",created_at:"2026-10-01T10:01:00Z"},{...base,is_internal:true,created_at:"2026-10-01T10:02:00Z"},{...base,sent_by_user_id:null,created_at:"2026-10-01T10:03:00Z"},{...base,sent_by_user_id:"u2",created_at:"2026-10-01T10:04:00Z"},base,{...base,created_at:"2026-10-01T10:07:00Z"},{...base,created_at:"2026-10-04T10:00:00Z"}];
 assert.deepEqual(minutes(firstReplyWaits([opp],[{opportunity_id:"o",session_ref:"s"}],messages,"2026-10-03T00:00:00Z").get("u1")),[5]);
 assert.equal(firstReplyWaits([opp],[],messages,"2026-10-03T00:00:00Z").size,0);
});
test("mixed currency ranking falls back to counts and ties/zero never award leader",()=>{
 assert.equal(performanceSortKey("revenue",true),"orders");
 assert.equal(performanceSortKey("revenue",false),"revenue");
 assert.equal(performanceLeader([{confirmedOrders:0},{confirmedOrders:0}],"orders"),false);
 assert.equal(performanceLeader([{confirmedOrders:2},{confirmedOrders:2}],"orders"),false);
 assert.equal(performanceLeader([{confirmedOrders:3},{confirmedOrders:2}],"orders"),true);
 assert.equal(performanceLeader([{firstReply:{average:null}}],"firstReply"),false);
 assert.equal(performanceLeader([{replies:{average:0}},{replies:{average:1}}],"replies"),true);
});
test("a reply from the agent's own phone counts; a ticket the agent started does not",()=>{
 const opp={id:"o",owner_agent_id:"u1",opened_at:"2026-10-01T10:00:00Z",source:"whatsapp_inbound"};
 const phone={session_id:"s",sent_by_user_id:null,phone_sender_id:"u1",direction:"outbound",status:"sent",is_internal:false,created_at:"2026-10-01T10:15:00Z"};
 const links=[{opportunity_id:"o",session_ref:"s"}];
 assert.deepEqual(minutes(firstReplyWaits([opp],links,[phone],"2026-10-03T00:00:00Z").get("u1")),[15]);
 // Someone else's phone does not count for this agent.
 assert.equal(firstReplyWaits([opp],links,[{...phone,phone_sender_id:"u2"}],"2026-10-03T00:00:00Z").size,0);
 // The agent wrote first: nobody was waiting for a reply.
 assert.equal(firstReplyWaits([{...opp,source:"whatsapp_outbound"}],links,[phone],"2026-10-03T00:00:00Z").size,0);
});
const at=(time:string)=>`2026-10-05T${time}:00Z`; // a Monday; Istanbul is UTC+3
const inbound=(time:string,more={})=>({session_id:"s",direction:"inbound",status:"received",is_internal:false,created_at:at(time),...more});
const reply=(time:string,more={})=>({session_id:"s",sent_by_user_id:"u1",direction:"outbound",status:"sent",is_internal:false,created_at:at(time),...more});
const opps=[{id:"o",owner_agent_id:"u1",opened_at:at("06:00")}],links=[{opportunity_id:"o",session_ref:"s"}];
const waits=(messages:any[],o=opps,l=links)=>messageReplyWaits(o,l,messages,at("00:00"),at("23:00"));

test("every reply: messages in a row are one wait, each new question is another, an unanswered one is not counted",()=>{
 const got=waits([inbound("08:00"),inbound("08:03"),inbound("08:04"),reply("08:10"),reply("08:11"),inbound("09:00"),reply("09:02"),inbound("10:00")]);
 assert.deepEqual(minutes(got.get("u1")),[10,2]);
});
test("a failed, internal, automatic or unknown message is not a reply; phone and imported ones are",()=>{
 const noise=[reply("08:01",{status:"failed"}),reply("08:02",{is_internal:true}),reply("08:03",{automatic:"true"}),reply("08:04",{sent_by_user_id:null})];
 assert.deepEqual(minutes(waits([inbound("08:00"),...noise,reply("08:20",{sent_by_user_id:null,phone_sender_id:"u1",status:"received"})]).get("u1")),[20]);
 assert.equal(firstReplyWaits(opps,links,[reply("08:03",{automatic:"true"})],at("23:00")).size,0);
});
test("a supervisor's answer ends the wait and counts for nobody",()=>{
 const got=waits([inbound("08:00"),reply("08:05",{sent_by_user_id:"boss"}),reply("08:30")]);
 assert.equal(got.size,0);
});
test("a chat with two tickets of the same agent counts each reply once",()=>{
 const two=[...opps,{id:"o2",owner_agent_id:"u1",opened_at:at("07:00")}];
 assert.deepEqual(minutes(waits([inbound("08:00"),reply("08:05")],two,[...links,{opportunity_id:"o2",session_ref:"s"}]).get("u1")),[5]);
});
test("messages delivered late are judged by when they were written",()=>{
 const late={created_at:at("12:00")};
 assert.deepEqual(minutes(waits([inbound("12:00",{...late,occurred_at:at("08:00")}),reply("12:00",{...late,occurred_at:at("08:25")})]).get("u1")),[25]);
});

const week={timezone:"Europe/Istanbul",workingDays:[1,2,3,4,5],workStart:"09:00",workEnd:"18:00",availability:[],breaks:[],timeOff:[]};
const span=(from:string,to:string,ctx:any=week)=>{const [a,b]=[Date.parse(from),Date.parse(to)];return workingTime(ctx,a,b).minutesBetween(a,b);};
test("only working time counts: overnight, weekend, breaks, days off, own schedule and shifts past midnight",()=>{
 assert.equal(span("2026-10-05T20:00:00Z","2026-10-06T06:10:00Z"),10); // Mon 23:00 → Tue 09:10
 assert.equal(span("2026-10-05T14:50:00Z","2026-10-06T06:05:00Z"),15); // Mon 17:50 → Tue 09:05
 assert.equal(span("2026-10-09T14:30:00Z","2026-10-12T06:30:00Z"),60); // Fri 17:30 → Mon 09:30
 assert.equal(span("2026-10-05T08:00:00Z","2026-10-05T11:00:00Z",{...week,breaks:[{weekday:1,start:"12:00",end:"13:00"}]}),120);
 assert.equal(span("2026-10-05T14:30:00Z","2026-10-07T06:30:00Z",{...week,timeOff:[{from:"2026-10-06",to:"2026-10-06"}]}),60);
 assert.equal(span("2026-10-05T06:00:00Z","2026-10-06T06:00:00Z",{...week,availability:[{weekday:1,start:"10:00",end:"12:00"}]}),120);
 assert.equal(span("2026-10-05T20:00:00Z","2026-10-06T02:00:00Z",{...week,availability:[{weekday:1,start:"20:00",end:"03:00"}]}),240); // 23:00 → 05:00
 assert.equal(span("2026-10-05T00:00:00Z","2026-10-06T00:00:00Z",{...week,workingDays:[0,1,2,3,4,5,6],workStart:"00:00",workEnd:"00:00"}),1440);
});
test("a wait wholly outside working hours is shown apart and changes neither figure",()=>{
 const wait=(from:string,to:string)=>({from:Date.parse(from),to:Date.parse(to)});
 const list=[wait("2026-10-05T07:00:00Z","2026-10-05T07:04:00Z"),wait("2026-10-05T08:00:00Z","2026-10-05T08:08:00Z"),wait("2026-10-05T20:00:00Z","2026-10-06T06:00:30Z"),wait("2026-10-05T18:00:00Z","2026-10-05T19:00:00Z")];
 const stats=replyStats(list,workingTime(week,list[0]!.from,Date.parse("2026-10-07T00:00:00Z")));
 assert.deepEqual(stats,{average:12.5/3,median:4,counted:3,offHours:1});
 assert.deepEqual(replyStats([],workingTime(week,0,1)),{average:null,median:null,counted:0,offHours:0});
});
test("hours come from the calendar when it is on, else every day 09:00–20:00",async()=>{
 const seed=(on:boolean)=>fakeDb({cal_settings:[{organization_id:"org",cal_enabled:on,timezone:"Asia/Riyadh",working_days:[0,1],work_start:"10:00:00",work_end:"16:00:00"}],cal_agent_prefs:[],cal_breaks:[],cal_time_off:[],cal_availability:[{organization_id:"org",user_id:"u1",weekday:3,start_time:"08:00:00",end_time:"12:00:00"},{organization_id:"other",user_id:"u2",weekday:3,start_time:"08:00:00",end_time:"12:00:00"}]} as any);
 const on=await loadWorkWeeks(seed(true),"org",["u1","u2"]);
 assert.deepEqual(on.org,{timezone:"Asia/Riyadh",workingDays:[0,1],workStart:"10:00",workEnd:"16:00"});
 assert.deepEqual(on.weeks.get("u1")!.availability,[{weekday:3,start:"08:00",end:"12:00"}]);
 assert.deepEqual(on.weeks.get("u2")!.availability,[]);
 const off=await loadWorkWeeks(seed(false),"org",["u1"]);
 assert.deepEqual(off.org,{timezone:"Asia/Riyadh",workingDays:[0,1,2,3,4,5,6],workStart:"09:00",workEnd:"20:00"});
 assert.deepEqual(off.weeks.get("u1")!.availability,[]);
});
test("labels read well in Arabic, and the fastest comes first with no-data last",()=>{
 assert.deepEqual([1,2,3,11,100].map(repliesLabel),["رد واحد","ردّان","3 ردود","11 ردًا","100 رد"]);
 assert.deepEqual([0.4,1,5,15,59.7,60,1500].map(replyTimeLabel),["أقل من دقيقة","دقيقة واحدة","5 دقائق","15 دقيقة","1 س","1 س","25 س"]);
 const rows=[{replies:{average:null}},{replies:{average:9}},{replies:{average:2}}];
 assert.deepEqual(rows.sort((a,b)=>comparePerformance(a,b,"replies")).map((r)=>r.replies.average),[2,9,null]);
 assert.ok(comparePerformance({confirmedOrders:1},{confirmedOrders:5},"orders")>0);
});
