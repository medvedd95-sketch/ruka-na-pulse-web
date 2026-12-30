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
 const validEmail=v=>/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);
 const clone=v=>JSON.parse(JSON.stringify(v));
 const role=(w,u)=>u.owner?'owner':(w.members.find(m=>m.email===u.email&&m.active)?.role||'');
 const canManage=(r)=>['owner','admin','manager'].includes(r);
 const canEditMembers=r=>['owner','admin'].includes(r);
 const userCanSee=(r,u,t)=>canManage(r)||r==='operator'&&t.assignee===u.email;
 const boundNum=(n,min,max)=>{n=Number(n);assert(Number.isFinite(n)&&n>=min&&n<=max,'Недопустимое количество');return n};
 function newWorkspace(id,name,ownerEmail){return{id,name,members:[{email:ownerEmail,name:'Владелец',role:'owner',active:true}],templates:[],runs:[],projects:[],notifications:[],createdAt:''}}
 function normalizeTask(w,u,input,clock,id){
  const r=role(w,u);assert(canManage(r),'Недостаточно прав');let title=str(input.title,140),assignee=email(input.assignee),type=input.type;
  assert(title,'Укажите название');assert(['once','daily','weekly','monthly','event'].includes(type),'Неизвестный тип задачи');
  const member=w.members.find(m=>m.email===assignee&&m.active);
  assert(member||u.owner&&assignee===u.email,'Выберите сотрудника');
  if(r==='manager')assert(assignee===u.email||member?.role==='operator','Менеджер назначает задачи только себе и операторам');
  let start=str(input.start,10),due=str(input.due,10),startTime=str(input.startTime,5)||'09:00',dueTime=str(input.dueTime,5)||'18:00';
  assert(validDate(start)&&start>=clock.date,'Дата начала не может быть в прошлом');assert(time(startTime)&&time(dueTime),'Проверьте время');
  if(type==='once'){if(!due)due=start;assert(validDate(due)&&due>=start,'Проверьте срок')}else{due='';assert(dueTime>=startTime,'Срок должен быть не раньше начала')}
  if(type==='once'&&start===due)assert(dueTime>=startTime,'Срок должен быть не раньше начала');
  let metrics=(input.metrics||[]).filter(m=>str(m.name)).slice(0,6).map(m=>({name:str(m.name,50),target:boundNum(m.target,1,1000000),unit:str(m.unit,20)}));
  assert(new Set(metrics.map(m=>m.name)).size===metrics.length,'Название каждого показателя должно быть уникальным');
  let days=Array.isArray(input.days)?[...new Set(input.days.map(Number).filter(x=>Number.isInteger(x)&&x>=0&&x<=6))]:[1,2,3,4,5];
  if(type==='daily'||type==='weekly')assert(days.length,'Выберите дни недели');
  let projectId=str(input.projectId,80);if(projectId)assert(w.projects.some(p=>p.id===projectId),'Проект не найден');
  return{id,title,assignee,type,start,due,startTime,dueTime,days,monthDay:Number(start.slice(8)),expected:str(input.expected,1000),priority:['high','normal','low'].includes(input.priority)?input.priority:'normal',metrics,evidenceRequired:!!input.evidenceRequired,reviewRequired:!!input.reviewRequired,projectId,eventKey:type==='event'?str(input.eventKey,100):'',active:true,createdBy:u.email,createdAt:clock.iso};
 }
 function willRun(t,d){if(!t.active||d<t.start||t.type==='event')return false;if(t.type==='once')return d===t.start;if(t.type==='daily'||t.type==='weekly')return t.days.includes(day(d));if(t.type==='monthly'){let x=new Date(d+'T00:00:00Z'),last=new Date(Date.UTC(x.getUTCFullYear(),x.getUTCMonth()+1,0)).getUTCDate();return x.getUTCDate()===Math.min(t.monthDay,last)}return false}
 function makeRun(t,d,key=t.id+'@'+d){return {id:key,templateId:t.id,title:t.title,assignee:t.assignee,type:t.type,startDate:d,dueDate:t.type==='once'?t.due:d,startTime:t.startTime,dueTime:t.dueTime,expected:t.expected,priority:t.priority,metrics:t.metrics.map(m=>({...m,actual:0})),evidenceRequired:t.evidenceRequired,reviewRequired:t.reviewRequired,projectId:t.projectId,status:'new',evidence:[],note:'',version:0,createdAt:t.createdAt,updatedAt:t.createdAt,submittedAt:'',reviewedAt:''}}
 function materialize(w,clock){
  const ids=new Set(w.runs.map(r=>r.id));let changed=false;
  for(let t of w.templates){if(!t.active||t.type==='event')continue;let d=t.type==='once'?t.start:(t.lastGenerated?datePlus(t.lastGenerated,1):t.start);
   // Limit each pass to one year; subsequent passes continue rather than dropping missed history.
   for(let i=0;d<=clock.date&&i<366;i++,d=datePlus(d,1)){if(willRun(t,d)){let k=t.id+'@'+d;if(!ids.has(k)){w.runs.push(makeRun(t,d,k));ids.add(k);changed=true}}
    if(t.lastGenerated!==d){t.lastGenerated=d;changed=true}if(t.type==='once')break;
   }
  }return changed
 }
 function createTask(w,u,input,clock,id){let t=normalizeTask(w,u,input,clock,id);if(t.type==='event')assert(t.eventKey,'Укажите событие');w.templates.push(t);materialize(w,clock);return t}
 function trigger(w,u,eventKey,eventId,clock){assert(canManage(role(w,u)),'Недостаточно прав');assert(str(eventId,100),'Укажите ID события');let added=[];for(const t of w.templates){if(t.active&&t.type==='event'&&t.start<=clock.date&&t.eventKey===eventKey){let k=t.id+'@event:'+eventId;if(!w.runs.some(r=>r.id===k)){const r=makeRun(t,clock.date,k);w.runs.push(r);added.push(r)}}}return added}
 function percent(r){if(r.status==='done'||r.status==='review')return 100;if(!r.metrics.length)return 0;return Math.round(r.metrics.reduce((a,m)=>a+Math.min(1,m.actual/m.target),0)/r.metrics.length*100)}
 function late(r,clock){return !['done','review','cancelled'].includes(r.status)&&(r.dueDate+'T'+r.dueTime)<=(clock.date+'T'+clock.time)}
 function dueToday(r,date){return r.startDate<=date&&r.dueDate>=date}
 function periodRuns(w,u,r,date){assert(validDate(date),'Неверная дата');return w.runs.filter(t=>userCanSee(r,u,t)&&(dueToday(t,date)||t.dueDate<date&&!['done','review','cancelled'].includes(t.status)&&t.type==='once'||t.submittedAt?.slice(0,10)===date||t.reviewedAt?.slice(0,10)===date))}
 function dayStats(runs,date,clock){let planned=runs.filter(t=>dueToday(t,date)||t.dueDate===date);let done=planned.filter(t=>t.status==='done').length,review=planned.filter(t=>t.status==='review').length;return{total:planned.length,done,review,late:planned.filter(t=>late(t,clock)).length,progress:planned.length?Math.round(planned.reduce((a,t)=>a+percent(t),0)/planned.length):0}}
 function updateRun(w,u,id,op,data,clock){
  let original=w.runs.find(x=>x.id===id);assert(original,'Задача не найдена');let r=clone(original);const key=role(w,u);assert(key&&userCanSee(key,u,r),'Недостаточно прав');
  assert(Number(data.version)===r.version,'Задача уже изменена, обновите экран.');
  const actor=r.assignee===u.email||canManage(key);
  if(op==='review'){assert(canManage(key),'Недостаточно прав');assert(r.status==='review','Нет результата на проверке');assert(['accept','return'].includes(data.decision),'Неверное действие');r.status=data.decision==='accept'?'done':'work';r.reviewedAt=clock.localIso;r.reviewBy=u.email;r.reviewNote=str(data.note,1000);if(data.decision==='return')r.submittedAt=''}
  else{assert(actor&&!['done','review','cancelled'].includes(r.status),'Задача закрыта или на проверке');
   if(op==='start'){r.status='work'}
   else if(op==='progress'||op==='submit'){
    assert(Array.isArray(data.actual)&&data.actual.length===r.metrics.length,'Проверьте показатели');
    r.metrics.forEach((m,i)=>{m.actual=boundNum(data.actual[i],0,10000000)});
    r.note=str(data.note,2000);r.status='work';
    if(data.evidence){assert(data.evidence.kind==='link'||data.evidence.kind==='file','Некорректное доказательство');let ev=clone(data.evidence);if(ev.kind==='link'){assert(/^https?:\/\/[^\s]+$/i.test(ev.url)&&ev.url.length<=1000,'Введите ссылку HTTP(S)');ev.url=str(ev.url,1000)}else{assert(typeof ev.fileId==='string'&&ev.fileId.length<150,'Неверный файл')};ev.addedAt=clock.iso;r.evidence.push(ev)}
    if(op==='submit'){assert(r.metrics.every(m=>m.actual>=m.target),'Не выполнены плановые показатели');assert(!r.evidenceRequired||r.note||r.evidence.length,'Добавьте подтверждение результата');r.submittedAt=clock.localIso;r.status=r.reviewRequired?'review':'done';if(!r.reviewRequired)r.reviewedAt=clock.localIso;}
   }else if(op==='block'){r.status='blocked';r.note=str(data.note,2000);assert(r.note,'Укажите проблему');}
   else throw Error('Неверное действие');
  }
  r.version++;r.updatedAt=clock.iso;Object.assign(original,r);return original;
 }
 function snapshot(w,u,clock,date=clock.date){let r=role(w,u);assert(r,'Доступ отозван');let runs=periodRuns(w,u,r,date);return{id:w.id,name:w.name,role:r,clock,date,me:u,members:canManage(r)?w.members:w.members.filter(m=>m.email===u.email),runs,templates:canManage(r)?w.templates:w.templates.filter(t=>t.assignee===u.email),projects:canManage(r)?w.projects:w.projects.filter(p=>w.templates.some(t=>t.projectId===p.id&&t.assignee===u.email)),stats:dayStats(runs,date,clock),notifications:w.notifications.filter(n=>n.user===u.email).slice(-100)}}
 function saveMember(w,u,input){let r=role(w,u);assert(canEditMembers(r),'Недостаточно прав');let em=email(input.email);assert(validEmail(em),'Неверный email');let old=w.members.find(m=>m.email===em);assert(old?.role!=='owner'&&!(em===u.email),'Нельзя изменить владельца или себя');assert(['admin','manager','operator'].includes(input.role),'Роль не допускается');if(r==='admin')assert(input.role!=='admin'&&old?.role!=='admin','Администраторов назначает владелец');let m={email:em,name:str(input.name,100)||em,role:input.role,active:input.active!==false};if(old)Object.assign(old,m);else w.members.push(m);return m}
 function newProject(w,u,input,id,clock){assert(canManage(role(w,u)),'Недостаточно прав');let title=str(input.title,100),due=str(input.due,10);assert(title&&validDate(due)&&due>=clock.date,'Проверьте название и срок проекта');let p={id,title,description:str(input.description,1000),due,createdAt:clock.iso,createdBy:u.email};w.projects.push(p);return p}
 return {clone,email,validEmail,validDate,role,canManage,canEditMembers,newWorkspace,createTask,materialize,trigger,percent,late,dayStats,periodRuns,updateRun,snapshot,saveMember,newProject,userCanSee};
})();
if(typeof module!=='undefined')module.exports=PulseCore;
