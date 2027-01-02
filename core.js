/* Shared task logic. A scheduled occurrence is immutable history, not a reset. */
var PulseCore = (() => {
 'use strict';
 const roles=['owner','admin','manager','operator'];
 const str=(v,n=300)=>String(v??'').trim().slice(0,n);
 const assert=(cond,msg)=>{if(!cond)throw Error(msg)};
 const validDate=d=>/^\d{4}-\d{2}-\d{2}$/.test(d)&&new Date(d+'T00:00:00Z').toISOString().slice(0,10)===d;
 const datePlus=(d,n)=>{let x=new Date(d+'T00:00:00Z');x.setUTCDate(x.getUTCDate()+n);return x.toISOString().slice(0,10)};
 const day=d=>new Date(d+'T00:00:00Z').getUTCDay();
 const time=t=>/^([01]\d|2[0-3]):[0-5]\d$/.test(t);
 const email=v=>str(v,254).toLowerCase();
 const mailboxKey=v=>{let e=email(v);return /^[a-z0-9.]+@gmail\.com$/.test(e)?e.split('@')[0].replace(/\./g,'')+'@gmail.com':e};
 const validEmail=v=>/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);
 const clone=v=>JSON.parse(JSON.stringify(v));
 const role=(w,u)=>u.owner?'owner':(w.members.find(m=>m.email===u.email&&m.active)?.role||'');
 const canManage=(r)=>['owner','admin','manager'].includes(r);
 const canEditMembers=r=>['owner','admin'].includes(r);
 const userCanSee=(r,u,t)=>canManage(r)||r==='operator'&&t.assignee===u.email;
 const taskMode=t=>['plan','once','actual'].includes(t.mode)?t.mode:(t.metrics?.length?'plan':'once');
 const boundNum=(n,min,max)=>{n=Number(n);assert(Number.isFinite(n)&&n>=min&&n<=max,'Недопустимое количество');return n};
 function newWorkspace(id,name,ownerEmail){return{id,name,members:[{email:ownerEmail,name:'Владелец',role:'owner',active:true}],templates:[],runs:[],projects:[],notifications:[],createdAt:''}}
 function monthChoices(input){let a=Array.isArray(input)?[...new Set(input.map(Number))]:[];assert(a.length&&a.every(n=>Number.isInteger(n)&&n>=1&&n<=31),'Выберите числа месяца');return a.sort((a,b)=>a-b)}
 function normalizeTask(w,u,input,clock,id){
  const r=role(w,u);assert(canManage(r),'Недостаточно прав');let title=str(input.title,140),assignee=email(input.assignee),type=input.type;
  assert(title,'Укажите название');assert(['once','daily','weekly','monthly','event'].includes(type),'Неизвестный тип задачи');
  const member=w.members.find(m=>m.email===assignee&&m.active);
  assert(member||u.owner&&assignee===u.email,'Выберите сотрудника');
  if(r==='manager')assert(assignee===u.email||member?.role==='operator','Менеджер назначает задачи только себе и операторам');
  let start=str(input.start,10),due=str(input.due,10),startTime=str(input.startTime,5)||'09:00',dueTime=str(input.dueTime,5)||'19:00';
  assert(validDate(start)&&start>=clock.date,'Дата начала не может быть в прошлом');assert(time(startTime)&&time(dueTime),'Проверьте время');
  if(type==='once'){if(!due)due=start;assert(validDate(due)&&due>=start,'Проверьте срок')}else{due='';assert(dueTime>=startTime,'Срок должен быть не раньше начала')}
  if(type==='once'&&start===due)assert(dueTime>=startTime,'Срок должен быть не раньше начала');
  const mode=['plan','once','actual'].includes(input.mode)?input.mode:((input.metrics||[]).length?'plan':'once');
  if(input.mode==='once')assert(['once','daily','weekly','monthly'].includes(type),'Выберите расписание');
  let metrics=(mode==='plan'?(input.metrics||[]):[]).filter(m=>str(m.name)).slice(0,6).map(m=>({name:str(m.name,50),target:boundNum(m.target,1,1000000),unit:str(m.unit,20)}));
  if(mode==='actual'&&Array.isArray(input.metrics)&&input.metrics.length){assert(input.metrics.length<=6,'До 6 показателей');metrics=input.metrics.map(m=>({name:str(m.name,50)||'Количество',unit:str(m.unit,20)}));}
  if(input.mode==='plan')assert(metrics.length,'Добавьте плановый показатель');
  assert(new Set(metrics.map(m=>m.name)).size===metrics.length,'Название каждого показателя должно быть уникальным');
  let days=Array.isArray(input.days)?[...new Set(input.days.map(Number).filter(x=>Number.isInteger(x)&&x>=0&&x<=6))]:[1,2,3,4,5];
  if(type==='daily'||type==='weekly')assert(days.length,'Выберите дни недели');
  const monthDays=type==='monthly'&&Array.isArray(input.monthDays)?monthChoices(input.monthDays):null;
  let projectId=str(input.projectId,80);if(projectId)assert(w.projects.some(p=>p.id===projectId),'Проект не найден');
  return{id,title,assignee,type,start,due,startTime,dueTime,days,monthDay:Number(start.slice(8)),...(monthDays?{monthDays}:{}),expected:str(input.expected,1000),priority:['high','normal','low'].includes(input.priority)?input.priority:'normal',mode,counterLabel:mode==='actual'?(metrics[0]?.name||str(input.counterLabel,50)||'Действия'):'',metrics,reportRequested:!!(input.reportRequested??input.evidenceRequired),evidenceRequired:!!(input.reportRequested??input.evidenceRequired),reviewRequired:false,projectId,eventKey:type==='event'?str(input.eventKey,100):'',active:true,createdBy:u.email,createdAt:clock.iso};
 }
 function willRun(t,d){if(!t.active||d<t.start||t.type==='event')return false;if(t.type==='once')return d===t.start;if(t.type==='daily'||t.type==='weekly')return t.days.includes(day(d));if(t.type==='monthly'){let x=new Date(d+'T00:00:00Z'),last=new Date(Date.UTC(x.getUTCFullYear(),x.getUTCMonth()+1,0)).getUTCDate();return Array.isArray(t.monthDays)?t.monthDays.includes(x.getUTCDate()):x.getUTCDate()===Math.min(t.monthDay,last)}return false}
 function makeRun(t,d,key=t.id+'@'+d){return {id:key,templateId:t.id,title:t.title,assignee:t.assignee,type:t.type,startDate:d,dueDate:t.type==='once'?t.due:d,startTime:t.startTime,dueTime:t.dueTime,expected:t.expected,priority:t.priority,mode:taskMode(t),counterLabel:t.counterLabel||'',count:0,metrics:t.metrics.map(m=>({...m,actual:0,...(taskMode(t)==='actual'?{ready:false}:{})})),reportRequested:!!(t.reportRequested??t.evidenceRequired),evidenceRequired:!!(t.reportRequested??t.evidenceRequired),reviewRequired:false,projectId:t.projectId,status:'new',evidence:[],note:'',dayMarks:{},dayLog:{},version:0,createdAt:t.createdAt,updatedAt:t.createdAt,submittedAt:'',reviewedAt:''}}
 function materialize(w,clock){
  const ids=new Set(w.runs.map(r=>r.id));let changed=false;
  for(let t of w.templates){if(!t.active||t.type==='event')continue;if(t.type==='once'&&w.runs.some(r=>r.templateId===t.id&&!r.scheduleUntil&&r.type==='once'&&!r.deleted&&r.status!=='cancelled'))continue;let d=t.type==='once'?t.start:(t.lastGenerated?datePlus(t.lastGenerated,1):t.start);
   // Limit each pass to one year; subsequent passes continue rather than dropping missed history.
   for(let i=0;d<=clock.date&&i<366;i++,d=datePlus(d,1)){if(willRun(t,d)){let k=t.id+'@'+d;if(ids.has(k)&&!w.runs.some(r=>r.templateId===t.id&&r.startDate===d&&(!r.scheduleUntil||d<r.scheduleUntil)&&!r.deleted&&r.status!=='cancelled')){let n=1;while(ids.has(k+':'+n))n++;k+=':'+n}if(!ids.has(k)){w.runs.push(makeRun(t,d,k));ids.add(k);changed=true}}
    if(t.lastGenerated!==d){t.lastGenerated=d;changed=true}if(t.type==='once')break;
   }
  }return changed
 }
 function createTask(w,u,input,clock,id){let t=normalizeTask(w,u,input,clock,id);if(t.type==='event')assert(t.eventKey,'Укажите событие');w.templates.push(t);materialize(w,clock);return t}
 function editTask(w,u,id,input,clock){
  assert(canEditMembers(role(w,u)),'Недостаточно прав');let t=w.templates.find(x=>x.id===id);assert(t&&t.active,'Задача не найдена');
  assert(Number(input.revision)===Number(t.revision||0),'Задача уже изменена, обновите экран.');
  const previousAssignee=t.assignee,assignee=Object.prototype.hasOwnProperty.call(input,'assignee')?email(input.assignee):previousAssignee,reassigned=assignee!==previousAssignee;
  if(reassigned)assert(w.members.some(m=>m.email===assignee&&m.active),'Выберите действующего сотрудника');
  const current=w.runs.filter(r=>r.templateId===id&&!finalDone(r)&&r.status!=='cancelled'&&(!r.scheduleUntil||clock.date<r.scheduleUntil)&&(r.type==='once'||r.startDate===clock.date));
  const nextType=input.type||t.type,converting=nextType!==t.type;assert(!converting||t.type!=='event'&&['once','daily','weekly','monthly'].includes(nextType),'Нельзя изменить вид задачи');
  assert(t.type!=='once'||current.length||t.start>clock.date,'Завершённая задача не редактируется');
  let title=str(input.title,140),expected=str(input.expected,1000),priority=input.priority,start=Object.prototype.hasOwnProperty.call(input,'start')?str(input.start,10):converting?(nextType==='once'?clock.date:(t.start>clock.date?t.start:clock.date)):t.start,due=nextType==='once'?str(input.due,10):'',startTime=str(input.startTime,5),dueTime=str(input.dueTime,5);
  const startChanged=start!==t.start,scheduleChanged=converting||startChanged;assert(validDate(start)&&(!scheduleChanged||start>=clock.date),'Новая дата начала не может быть в прошлом');
  assert(title,'Укажите название');assert(['high','normal','low'].includes(priority),'Неверный приоритет');
  assert(time(startTime)&&time(dueTime),'Проверьте время');
  if(nextType==='once'){if(!due)due=scheduleChanged?start:t.due||start;assert(validDate(due)&&due>=start,'Проверьте срок');if(due===start)assert(dueTime>=startTime,'Срок должен быть не раньше начала')}else assert(dueTime>=startTime,'Срок должен быть не раньше начала');
  let metrics=t.metrics||[],mode=taskMode(t),reportRequested=!!input.reportRequested;
  if(mode==='plan'){assert(Array.isArray(input.targets)&&input.targets.length===metrics.length,'Проверьте показатели');metrics=metrics.map((m,i)=>{let target=boundNum(input.targets[i],1,1000000);assert(Number.isInteger(target),'Укажите целое количество');return{...m,target}})}
  if(mode==='actual'&&Array.isArray(input.metrics)&&input.metrics.length){assert(input.metrics.length<=6&&input.metrics.length>=metrics.length,'Нельзя удалить существующий показатель');let next=input.metrics.map(m=>({name:str(m.name,50)||'Количество',unit:str(m.unit,20)}));assert(new Set(next.map(m=>m.name)).size===next.length,'Название каждого показателя должно быть уникальным');if(metrics.length||next.length>1)metrics=next}
  let counterLabel=mode==='actual'?metrics[0]?.name||str(input.counterLabel,50)||'Действия':t.counterLabel||'',days=t.days;
  if(['daily','weekly'].includes(nextType)){days=[...new Set((Array.isArray(input.days)?input.days:[]).map(Number))];assert(days.length&&days.every(d=>Number.isInteger(d)&&d>=0&&d<=6),'Выберите дни недели')}
  let monthDays=t.monthDays;if(nextType==='monthly'){if(Array.isArray(input.monthDays))monthDays=monthChoices(input.monthDays);else if(converting)assert(false,'Выберите числа месяца');if(!converting&&!t.monthDays&&monthDays?.length===1&&monthDays[0]===t.monthDay)monthDays=undefined}
  const patch={title,expected,priority,startTime,dueTime,reportRequested,evidenceRequired:reportRequested,counterLabel};
  // Change the future schedule without rewriting past occurrences.
  if(scheduleChanged){t.type=nextType;t.start=start;delete t.lastGenerated;const selectedToday=start===clock.date&&(nextType==='once'||['daily','weekly'].includes(nextType)&&days.includes(day(clock.date))||nextType==='monthly'&&(monthDays||[t.monthDay]).includes(Number(clock.date.slice(8))));let reused=nextType==='once'&&selectedToday?(current.find(r=>r.startDate===clock.date)||current.find(r=>r.type==='once')):null;for(let run of current){if(run===reused){run.type='once';run.dueDate=due;delete run.scheduleUntil;continue}let keep=selectedToday||run.status!=='new'||!!run.dayLog?.[clock.date]||markForDay(run,clock.date);run.scheduleUntil=keep?datePlus(clock.date,1):clock.date;if(keep)run.dueDate=clock.date;if(start<=clock.date&&nextType!=='once')t.lastGenerated=clock.date}}
  if(nextType==='monthly'&&monthDays)t.monthDays=monthDays;else if(converting)delete t.monthDays;
  Object.assign(t,patch,{assignee,due,metrics,days,revision:Number(t.revision||0)+1,editedAt:clock.iso});
  let completed=[];
  for(let r of current){if(r.scheduleUntil&&clock.date>=r.scheduleUntil)continue;
   if(reassigned&&!r.scheduleUntil){
    if(r.startDate<clock.date){
     // The old occurrence is visible only before transfer day; the successor keeps current progress and today's report.
     const successor=clone(r);r.scheduleUntil=clock.date;r.version++;
     successor.id=r.id+':transfer:'+t.revision;successor.startDate=clock.date;
     successor.dayLog=Object.fromEntries(Object.entries(successor.dayLog||{}).filter(([date])=>date===clock.date));
     successor.dayMarks=Object.fromEntries(Object.entries(successor.dayMarks||{}).filter(([date])=>date===clock.date));
     successor.evidence=(successor.evidence||[]).filter(e=>e.date?e.date===clock.date:e.addedAt?.slice(0,10)===clock.date);
     w.runs.push(successor);r=successor;
    }
    r.assignee=assignee;
   }
   Object.assign(r,patch);if(t.type==='once'&&r.type==='once'&&!r.scheduleUntil)r.dueDate=due;if(mode==='plan')r.metrics=r.metrics.map((m,i)=>({...m,target:metrics[i].target}));else if(mode==='actual'&&metrics.length){let old=r.metrics;r.metrics=metrics.map((m,i)=>({...m,actual:old[i]?.actual??(!old.length&&i===0?Number(r.count||0):0),ready:old[i]?.ready===true}));r.count=r.metrics[0].actual}r.updatedAt=clock.iso;r.version++;
   if(mode==='plan'&&!reportRequested&&r.metrics.length&&r.metrics.every(m=>m.actual>=m.target)){updateRun(w,u,r.id,'progress',{version:r.version,actual:r.metrics.map(m=>m.actual)},clock);completed.push(r.id)}
  }
  if(scheduleChanged)materialize(w,clock);
  return{template:t,completed,reassigned,previousAssignee};
 }
 function deleteTask(w,u,id){
  assert(role(w,u)==='owner','Удалять задачи может только владелец');let t=w.templates.find(x=>x.id===id&&!x.deleted);assert(t,'Задача не найдена');
  t.active=false;t.deleted=true;let ids=new Set([id]);for(let r of w.runs)if(r.templateId===id){r.deleted=true;r.status='cancelled';r.version++;ids.add(r.id)}
  w.notifications=(w.notifications||[]).filter(n=>!ids.has(n.runId));return true
 }
 function trigger(w,u,eventKey,eventId,clock){assert(canManage(role(w,u)),'Недостаточно прав');assert(str(eventId,100),'Укажите ID события');let added=[];for(const t of w.templates){if(t.active&&t.type==='event'&&t.start<=clock.date&&t.eventKey===eventKey){let k=t.id+'@event:'+eventId;if(!w.runs.some(r=>r.id===k)){const r=makeRun(t,clock.date,k);w.runs.push(r);added.push(r)}}}return added}
 const finalDone=r=>r.status==='done'||r.status==='review';
 const wantsReport=r=>!!(r.reportRequested??r.evidenceRequired);
 function markForDay(r,date){return !!r.dayMarks?.[date]}
 function completedOn(r,date){return !!r.dayReady||markForDay(r,date)||finalDone(r)&&(!r.submittedAt||r.submittedAt.slice(0,10)<=date)}
 function statusOn(r,date){
   let log=r.dayLog||{};let k=Object.keys(log).filter(x=>x<=date).sort().pop();
   if(k)return {status:log[k].status,at:log[k].at,metrics:log[k].metrics,count:log[k].count,note:log[k].note,events:k===date?log[k].events||[]:[]};
   if(finalDone(r)&&r.submittedAt&&r.submittedAt.slice(0,10)>date )return {status:'new',metrics:r.metrics.map(m=>({...m,actual:0})),count:0,note:'',events:[]};
   return {status:r.status,at:r.updatedAt,metrics:r.metrics,count:r.count||0,note:r.note||'',events:[]};
 }
 function dayView(r,date,clock){
   let v=date===clock.date?{status:r.status,at:r.updatedAt,metrics:r.metrics,count:r.count||0,note:r.note,events:r.dayLog?.[date]?.events||[]}:statusOn(r,date);
   // A waiting one-off counts only for the day that the employee confirms it.
   if(taskMode(r)==='once'&&r.type==='once'&&['waiting','blocked'].includes(v.status)&&!markForDay(r,date)&&!r.dayLog?.[date])v={...v,status:'new',note:''};
   let closed=v.status==='done'||v.status==='review';
   return {...r,mode:taskMode(r),counterLabel:r.counterLabel||'Действия',reportRequested:wantsReport(r),status:v.status,metrics:v.metrics||r.metrics,count:v.count||0,note:v.note||'',dayReady:markForDay(r,date)||closed,forDate:date,dayActivity:v.events||[],dayAt:r.dayMarks?.[date]?.at||r.dayLog?.[date]?.at||(closed?r.submittedAt:''),dayReport:r.dayMarks?.[date]?.note||r.dayLog?.[date]?.note||v.note||'',dayEvidence:(r.evidence||[]).filter(e=>e.date?e.date===date:e.addedAt?.slice(0,10)===date||r.startDate===r.dueDate&&r.startDate===date)};
 }
 function percent(r){if(r.dayReady||finalDone(r))return 100;if(taskMode(r)==='actual'&&r.metrics.length)return Math.min(99,Math.round(r.metrics.filter(m=>m.ready).length/r.metrics.length*100));if(taskMode(r)!=='plan'||!r.metrics.length)return 0;return Math.min(99,Math.round(r.metrics.reduce((a,m)=>a+Math.min(1,m.actual/m.target),0)/r.metrics.length*100))}
 function late(r,clock){return !finalDone(r)&&!r.dayReady&&!markForDay(r,clock.date)&&r.status!=='cancelled'&&(r.dueDate+'T'+r.dueTime)<=(clock.date+'T'+clock.time)}
 function dueToday(r,date){return r.startDate<=date&&r.dueDate>=date}
 function periodRuns(w,u,r,date,clock){
  assert(validDate(date),'Неверная дата');let now=clock||{date};
  return w.runs.filter(t=>{
    if(t.deleted||!userCanSee(r,u,t)||t.startDate>date||t.scheduleUntil&&date>=t.scheduleUntil||t.status==='cancelled')return false;
    let v=date===now.date?t:statusOn(t,date);
    let earlierClosed=(v.status==='done'||v.status==='review')&&t.submittedAt&&t.submittedAt.slice(0,10)<date;
    return !earlierClosed&&(dueToday(t,date)||t.type==='once'&&t.dueDate<date||t.submittedAt?.slice(0,10)===date||!!t.dayLog?.[date]||!!t.dayMarks?.[date]);
  }).map(t=>dayView(t,date,now));
 }
 // Each actual indicator is an independent daily task; plan cards and one-off cards count once.
 function taskUnits(t,date,clock){
  let closed=completedOn(t,date),multi=taskMode(t)==='actual'&&t.metrics?.length,total=multi?t.metrics.length:1;
  let done=closed?total:multi?t.metrics.filter(m=>m.ready).length:0;
  return{total,done,late:late(t,clock)?total-done:0,points:multi?done*100:closed?100:percent(t)}
 }
 function dayStats(runs,date,clock){
  let planned=runs.filter(t=>t.status!=='cancelled'&&(t.forDate===date||dueToday(t,date)||t.type==='once'&&t.startDate<=date&&!finalDone(t)||t.submittedAt?.slice(0,10)===date||markForDay(t,date)));
  let s=planned.reduce((a,t)=>{let x=taskUnits(t,date,clock);a.total+=x.total;a.done+=x.done;a.late+=x.late;a.points+=x.points;return a},{total:0,done:0,late:0,points:0});
  return{total:s.total,done:s.done,review:0,late:s.late,progress:s.total?Math.round(s.points/s.total):0}
 }
 function addReports(r,data,clock){
   let input=Array.isArray(data.evidences)?data.evidences:(data.evidence?[data.evidence]:[]);
   assert(input.length<=10,'До 10 вложений или ссылок за раз');
   for(let f of input){
     assert(f&&['link','file'].includes(f.kind),'Некорректный отчёт');let ev;
     if(f.kind==='link'){const url=f.url;assert(typeof url==='string'&&/^https?:\/\/[^\s]+$/i.test(url)&&url.length<=1000,'Введите ссылку HTTP(S)');ev={kind:'link',url:str(url,1000)}}
     else{assert(typeof f.fileId==='string'&&f.fileId.length>0&&f.fileId.length<150,'Неверный файл');ev={kind:'file',fileId:f.fileId,name:str(f.name,120),mime:str(f.mime,100)}}
     ev.addedAt=clock.iso;ev.date=clock.date;r.evidence.push(ev);
   }
   if(Object.prototype.hasOwnProperty.call(data,'note'))r.note=str(data.note,2000);
 }
 function stampDay(r,op,clock,u,previousStatus,before){
   r.dayLog=r.dayLog||{};let old=r.dayLog[clock.date]||{},events=old.events||[];
   if(op!=='progress'||previousStatus!==r.status)events.push({op,at:clock.localIso||clock.iso,by:u.email,status:r.status,...(before?{before,after:{actual:r.metrics.map(m=>m.actual),count:r.count||0}}:{})});
   r.dayLog[clock.date]={status:r.status,at:clock.localIso||clock.iso,metrics:clone(r.metrics),count:r.count||0,note:r.note||'',events:events.slice(-100)};
 }
 function updateRun(w,u,id,op,data,clock){
  let original=w.runs.find(x=>x.id===id&&!x.deleted);assert(original&&(!original.scheduleUntil||clock.date<original.scheduleUntil),'Задача не найдена');let r=clone(original);const key=role(w,u),previousStatus=r.status;
  assert(key&&userCanSee(key,u,r),'Недостаточно прав');assert(Number(data.version)===r.version,'Задача уже изменена, обновите экран.');
  const actor=r.assignee===u.email||canManage(key);assert(actor&&r.startDate<=clock.date,'Задача ещё не началась');
  r.mode=taskMode(r);r.count=Number(r.count||0);r.dayMarks=r.dayMarks||{};r.evidence=r.evidence||[];
  const closedToday=finalDone(r)&&r.submittedAt?.slice(0,10)===clock.date,correcting=closedToday&&op==='progress'&&['plan','actual'].includes(r.mode);
  const reopenNow=()=>{r.status='work';r.submittedAt='';r.reviewedAt='';delete r.dayMarks[clock.date]};
  if(closedToday&&r.mode==='once'&&['status','waitDay'].includes(op))reopenNow();
  if(op==='actualReady'){
    assert(r.mode==='actual'&&r.metrics.length&&(r.status!=='cancelled')&&(!finalDone(r)||closedToday),'Показатель недоступен');
    let index=Number(data.index);assert(Number.isInteger(index)&&index>=0&&index<r.metrics.length&&typeof data.ready==='boolean','Проверьте показатель');
    if(closedToday&&!data.ready)reopenNow();
    r.metrics[index].ready=data.ready;if(r.status==='new')r.status='work';
    if(r.metrics.every(m=>m.ready)&&!finalDone(r)&&!wantsReport(r)){r.status='done';r.submittedAt=clock.localIso;r.reviewedAt=clock.localIso;r.dayMarks[clock.date]={at:clock.localIso,by:u.email,note:r.note||''}}
    stampDay(r,op,clock,u,previousStatus);r.version++;r.updatedAt=clock.iso;Object.assign(original,r);return original;
  }
  if(op==='review'){
    assert(canManage(key)&&r.status==='review','Нет результата на проверке');assert(['accept','return'].includes(data.decision),'Неверное действие');r.status=data.decision==='accept'?'done':'work';r.reviewedAt=clock.localIso;r.reviewBy=u.email;r.reviewNote=str(data.note,1000);if(data.decision==='return')r.submittedAt='';
  }else if(op==='reopen'){
    assert(finalDone(r)&&r.submittedAt?.slice(0,10)===clock.date,'Можно отменить только сегодняшнее завершение');r.status='work';r.submittedAt='';r.reviewedAt='';delete r.dayMarks[clock.date];if(r.mode==='actual'&&r.metrics.length)r.metrics.forEach(m=>m.ready=false);
  }else{
    assert((!finalDone(r)||correcting)&&r.status!=='cancelled','Задача закрыта');
    if(op==='start'){r.status='work'}
    else if(op==='status'){assert(['new','work','waiting'].includes(data.status),'Недопустимый статус');r.status=data.status;if(r.mode==='once'&&['new','work'].includes(r.status))delete r.dayMarks[clock.date];if(Object.prototype.hasOwnProperty.call(data,'note'))r.note=str(data.note,2000)}
    else if(op==='dayUndo'){assert(markForDay(r,clock.date),'День не закрыт');delete r.dayMarks[clock.date]}
    else if(['progress','submit','dayDone','waitDay'].includes(op)){
     if(['dayDone','waitDay'].includes(op))assert(r.mode==='once'&&(r.type==='once'||['weekly','monthly','daily'].includes(r.type)&&r.startDate===clock.date),'Отметка дня только для разовых задач');
     if(data.actual!==undefined){assert(Array.isArray(data.actual)&&data.actual.length===r.metrics.length,'Проверьте показатели');r.metrics.forEach((m,i)=>{m.actual=boundNum(data.actual[i],0,10000000);if(r.mode==='actual')assert(Number.isInteger(m.actual),'Введите целое число')});if(r.mode==='actual'&&r.metrics.length)r.count=r.metrics[0].actual}
     if(r.mode==='actual'&&data.count!==undefined){assert(!r.metrics.length,'Обновите приложение для многопоказательной задачи');r.count=boundNum(data.count,0,10000000);assert(Number.isInteger(r.count),'Введите целое число')}
     if(r.status==='new')r.status='work';
     if(op==='waitDay'&&!Object.prototype.hasOwnProperty.call(data,'note'))r.note='';
     addReports(r,data,clock);
     if(['dayDone','waitDay'].includes(op)){assert(!markForDay(r,clock.date),'На сегодня уже готово');if(op==='waitDay')r.status='waiting';r.dayMarks[clock.date]={at:clock.localIso,by:u.email,note:r.note||''}}
     let plannedComplete=r.mode==='plan'&&r.metrics.length&&r.metrics.every(m=>m.actual>=m.target);
     if(correcting){if(r.mode==='plan'&&!plannedComplete)reopenNow()}else if(op==='submit'||op==='progress'&&plannedComplete&&!wantsReport(r)){
       if(r.mode==='plan')assert(plannedComplete,'Не выполнены плановые показатели');if(r.mode==='actual'&&r.metrics.length)assert(r.metrics.every(m=>m.ready),'Отметьте все показатели');
       r.status='done';r.submittedAt=clock.localIso;r.reviewedAt=clock.localIso;r.reviewRequired=false;r.dayMarks[clock.date]={at:clock.localIso,by:u.email,note:r.note||''};
     }
    }else if(op==='block'){r.status='waiting';r.note=str(data.note,2000)}
    else throw Error('Неверное действие');
  }
  stampDay(r,correcting?'correctProgress':op,clock,u,previousStatus,correcting?{actual:original.metrics.map(m=>m.actual),count:original.count||0}:null);r.version++;r.updatedAt=clock.iso;Object.assign(original,r);return original;
 }
 function telegramChatId(value){let id=String(value??'').trim();assert(!id||/^-?[1-9]\d{0,15}$/.test(id)&&Number.isSafeInteger(Number(id)),'Укажите числовой Chat ID (для группы — с минусом)');return id}
 function telegramChatFields(w,old,value){let id=telegramChatId(value);if(id&&!id.startsWith('-'))assert(!w.members.some(x=>x!==old&&x.active&&x.telegramChatId===id),'Этот личный Chat ID уже используется сотрудником');return{telegramChatId:id,telegramVerified:!!id&&old?.telegramChatId===id&&old.telegramVerified===true}}
 function setTelegramChat(w,u,value){let m=w.members.find(x=>x.email===u.email&&x.active);assert(role(w,u)&&m,'Сотрудник недоступен');Object.assign(m,telegramChatFields(w,m,value));return{chatId:m.telegramChatId,verified:m.telegramVerified}}
 function visibleMember(m,r,u){if(canEditMembers(r)||m.email===u.email)return m;let copy={...m};delete copy.telegramChatId;delete copy.telegramVerified;return copy}
 function snapshot(w,u,clock,date=clock.date){let r=role(w,u);assert(r,'Доступ отозван');let runs=periodRuns(w,u,r,date,clock);return{id:w.id,name:w.name,role:r,clock,date,reportTime:w.reportTime||'20:00',me:u,members:(canManage(r)?w.members:w.members.filter(m=>m.email===u.email)).map(m=>visibleMember(m,r,u)),runs,templates:w.templates.filter(t=>!t.deleted&&(canManage(r)||t.assignee===u.email)),projects:canManage(r)?w.projects:w.projects.filter(p=>w.templates.some(t=>t.projectId===p.id&&t.assignee===u.email)),stats:dayStats(runs,date,clock),notifications:w.notifications.filter(n=>n.user===u.email).slice(-100)}}
 function saveMember(w,u,input){
  let r=role(w,u);assert(canEditMembers(r),'Недостаточно прав');let em=email(input.email),original=email(input.originalEmail||''),old=w.members.find(m=>m.email===(original||em));
  assert(validEmail(em),'Неверный email');assert(!original||old,'Сотрудник уже изменён. Обновите список.');assert(old?.role!=='owner'&&old?.email!==u.email&&mailboxKey(em)!==mailboxKey(u.email),'Нельзя изменить владельца или себя');
  assert(['admin','manager','operator'].includes(input.role),'Роль не допускается');if(r==='admin')assert(input.role!=='admin'&&old?.role!=='admin','Администраторов назначает владелец');
  if(!old||old.email!==em)assert(!w.members.some(m=>m!==old&&mailboxKey(m.email)===mailboxKey(em)),'Сотрудник с этой почтой уже существует');
  let rename=!!old&&old.email!==em,otherMailbox=rename&&mailboxKey(old.email)!==mailboxKey(em);
  if(rename)assert(r==='owner','Почту сотрудника может менять только владелец');
  let m={email:em,name:str(input.name,100)||em,role:input.role,active:input.active!==false};if(Object.prototype.hasOwnProperty.call(input,'telegramChatId'))Object.assign(m,telegramChatFields(w,old,input.telegramChatId));
  if(rename){
    // Assignment follows the employee; historical authors and actions retain their original recorded identity.
    let prev=old.email;
    for(let t of [...w.templates,...w.runs])if(t.assignee===prev)t.assignee=em;
    for(let notice of w.notifications||[]){
      if(notice.user===prev){let prefix=notice.kind+':'+notice.runId+':'+prev+':';if(typeof notice.key==='string'&&notice.key.startsWith(prefix))notice.key=notice.kind+':'+notice.runId+':'+em+':'+notice.key.slice(prefix.length);notice.user=em;if(otherMailbox&&notice.tgState==='pending')notice.tgState='discarded'}
      if(notice.metric?.assignee===prev)notice.metric.assignee=em;
    }
    if(otherMailbox)m.telegramVerified=false;
  }
  if(old)Object.assign(old,m);else w.members.push(m);return m
 }
 function setAvatar(w,u,input){let r=role(w,u),em=email(input?.email||u.email),m=w.members.find(x=>x.email===em&&x.active);assert(r&&m,'Сотрудник недоступен');assert(em===u.email||r==='owner'||r==='admin'&&m.role!=='owner'&&m.role!=='admin','Недостаточно прав');let v=input?.avatar;assert(typeof v==='string'&&(v===''||v.length<=70000&&/^data:image\/jpeg;base64,\/9j\/[A-Za-z0-9+/]*={0,2}$/.test(v)),'Некорректное изображение');if(v)m.avatar=v;else delete m.avatar;return true}
 function setTimezone(w,u,input){let r=role(w,u),em=email(input?.email||u.email);assert(r&&em===u.email,'Можно настроить только свой часовой пояс');let m=w.members.find(x=>x.email===u.email&&x.active);assert(m,'Сотрудник недоступен');let offset=input?.offset;assert(Number.isInteger(offset)&&offset>=2&&offset<=12,'Выберите часовой пояс от UTC+2 до UTC+12');m.timezoneOffset=offset;return offset}
 function newProject(w,u,input,id,clock){assert(canManage(role(w,u)),'Недостаточно прав');let title=str(input.title,100),due=str(input.due,10);assert(title&&validDate(due)&&due>=clock.date,'Проверьте название и срок проекта');let p={id,title,description:str(input.description,1000),due,createdAt:clock.iso,createdBy:u.email};w.projects.push(p);return p}
 return {clone,email,mailboxKey,validEmail,validDate,role,canManage,canEditMembers,newWorkspace,createTask,editTask,deleteTask,materialize,trigger,percent,late,taskUnits,dayStats,periodRuns,updateRun,snapshot,saveMember,setAvatar,setTimezone,setTelegramChat,telegramChatId,newProject,userCanSee,taskMode,wantsReport,dayView,completedOn,markForDay,finalDone};
})();
if(typeof module!=='undefined')module.exports=PulseCore;
