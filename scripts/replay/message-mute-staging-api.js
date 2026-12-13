#!/usr/bin/env node
// Messages notification switch through the REAL staging API (2026-12-13, owner: verify the correct switch works).
// Two labelled test accounts with fictional verified numbers (561-555-0198/0199, reserved range); B turns 'messages' off/on
// with its own session (set_my_notification_group, the app's writer); A sends via the app's own insert. Checks B's push_outbox
// (the only path to send-push). Staging only; everything created is removed.  node scripts/replay/message-mute-staging-api.js
// Messages switch through the real staging API (staging only; everything created is removed).
require('/workspaces/.nearby-verify/wt-p3/scripts/lib/stagingLock').acquireStagingLock();
const fs=require('fs');const crypto=require('crypto');const cfg=JSON.parse(fs.readFileSync('/workspaces/Nearby/.claude/staging.json','utf8'));
if(!cfg.url.includes('hxsioiiulubavhogzipo')) throw new Error('not staging');
const {Client}=require('/workspaces/.nearby-verify/pgmod/node_modules/pg');
const svc={apikey:cfg.secretKey,Authorization:`Bearer ${cfg.secretKey}`};const app={'x-nearby-build':'90','x-nearby-platform':'ios'};
let pass=0,fail=0;const check=(ok,m,d)=>{ok?pass++:fail++;console.log(`  ${ok?'✓':'✗ FAIL:'} ${m}${!ok&&d!==undefined?' '+JSON.stringify(d):''}`);};
const rest=(tok,p,method='GET',body)=>fetch(`${cfg.url}/rest/v1/${p}`,{method,headers:{apikey:cfg.publishableKey,Authorization:`Bearer ${tok}`,'content-type':'application/json',Prefer:'return=representation',...app},body:body?JSON.stringify(body):undefined});
(async()=>{const c=new Client({host:'aws-1-us-east-2.pooler.supabase.com',port:5432,database:'postgres',user:'postgres.hxsioiiulubavhogzipo',password:cfg.dbPassword,ssl:{rejectUnauthorized:false}});await c.connect();
const U={},T={};const tag=`mute-${crypto.randomBytes(3).toString('hex')}`;
try{
 for(const k of['A','B']){const pw=crypto.randomBytes(24).toString('base64url');const email=`mute-test-${k.toLowerCase()}-${tag}@staging.nearby.invalid`;
  const ur=await fetch(`${cfg.url}/auth/v1/admin/users`,{method:'POST',headers:{...svc,'content-type':'application/json'},body:JSON.stringify({email,password:pw,email_confirm:true,phone:k==='A'?'15615550198':'15615550199',phone_confirm:true})});const u=await ur.json();if(!u.id)throw new Error('create '+k+': '+JSON.stringify(u).slice(0,200));U[k]=u.id;
  T[k]=(await (await fetch(`${cfg.url}/auth/v1/token?grant_type=password`,{method:'POST',headers:{apikey:cfg.publishableKey,'content-type':'application/json'},body:JSON.stringify({email,password:pw})})).json()).access_token;}
 await c.query('begin');await c.query(`select set_config('app.trusted_update','on',true)`);
 for(const k of['A','B']) await c.query(`insert into profiles (id, display_name, birthdate, terms_accepted_at, timezone, photo_verified, profile_hidden) values ($1,$2,date '1994-05-01',now(),'America/New_York',true,false) on conflict (id) do nothing`,[U[k],`Mute ${k} (test)`]);
 const {rows:[m]}=await c.query('insert into matches (user_a,user_b) values ($1,$2) returning id',[U.A,U.B]);await c.query('commit');
 const outbox=async()=>(await c.query(`select status, data->>'type' t from push_outbox where recipient_id=$1 order by created_at`,[U.B])).rows;
 const send=async(text)=>{const r=await rest(T.A,'messages','POST',{match_id:m.id,sender_id:U.A,body:`${tag}-${text}`});if(r.status!==201)console.log('   send',r.status,(await r.text()).slice(0,300));return r.status;};
 const setGroup=async(on)=>{const r=await rest(T.B,'rpc/set_my_notification_group','POST',{group_param:'messages',enabled_param:on});return r.status;};
 const mutes=async()=>(await c.query('select notification_mutes from profiles where id=$1',[U.B])).rows[0].notification_mutes;
 check(await send('ON1')===201,'A sends a message through the API (Messages on)');
 let o=await outbox();check(o.filter(x=>x.t==='message').length===1,'Messages on: B gets one message push',o);
 const s1=await setGroup(false);check(s1>=200&&s1<300,'B turns Messages off with B\'s own sign-in',s1);
 check((await mutes()||[]).includes('messages'),'stored: messages muted',await mutes());
 const before=(await outbox()).length;check(await send('OFF1')===201,'A sends again');check(await send('OFF2')===201,'A sends a third message');
 o=await outbox();check(o.length===before,'Messages off: no push queued for B (none to deliver)',o);
 const s2=await setGroup(true);check(s2>=200&&s2<300,'B turns Messages back on',s2);
 check(!(await mutes()||[]).includes('messages'),'stored: messages not muted',await mutes());
 check(await send('ON2')===201,'A sends again');o=await outbox();check(o.filter(x=>x.t==='message').length===2,'Messages on again: B gets a push again',o);
 const sB=await rest(T.A,'rpc/set_my_notification_group','POST',{group_param:'messages',enabled_param:false});
 check(!((await mutes())||[]).includes('messages'),'A\'s call changes only A\'s own switch, never B\'s',sB.status);
}catch(e){fail++;console.log('  ✗ FAIL:',e.message);}finally{
 await c.query('rollback').catch(()=>{});
 await c.query(`delete from push_outbox where recipient_id = any($1::uuid[])`,[Object.values(U)]).catch(e=>console.log('cleanup',e.message));
 for(const id of Object.values(U)) await fetch(`${cfg.url}/auth/v1/admin/users/${id}`,{method:'DELETE',headers:svc});
 const {rows:[l]}=await c.query(`select (select count(*) from auth.users where email like $1) u,(select count(*) from profiles where id=any($2::uuid[])) p,(select count(*) from messages where body like $3) m,(select count(*) from push_outbox where recipient_id=any($2::uuid[])) o`,[`%${tag}%`,Object.values(U),`${tag}%`]);
 check(+l.u+ +l.p+ +l.m+ +l.o===0,'cleanup: nothing left',l);await c.end();console.log(`\n${pass} passed, ${fail} failed`);}
})();
