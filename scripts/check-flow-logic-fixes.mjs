import assert from 'node:assert/strict';
import {readFile,readdir} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import {allocateFifoOrigins} from '../src/lib/fifoTraceability.mjs';
import {canSubmitCommand} from '../src/lib/permissions.js';

// 1) Mixed-producer lot: each dump keeps its BIN's producer, so pallets of either producer balance.
const lots=[{id:'L1',lot_code:'LOT-MIX',producer:'GLONET / LAS 500',variety:'Wonderful'}];
const dumps=[{id:'D1',receipt_lot_id:'L1',producer:'GLONET',variety:'Wonderful',net_weight:1000,dump_date:'2026-12-01T12:00:00Z'},
  {id:'D2',receipt_lot_id:'L1',producer:'LAS 500',variety:'Wonderful',net_weight:1000,dump_date:'2026-12-01T12:05:00Z'}];
const rates=[{id:'r',effective_date:'2026-11-01',discard_percent:10,created_at:'2026-11-01'}];
let balance=allocateFifoOrigins({lots,dumps,rates,pallets:[
  {id:'P1',producer:'GLONET',variety:'Wonderful',net_weight:900,created_date:'2026-12-01T14:00:00Z'},
  {id:'P2',producer:'LAS 500',variety:'Wonderful',net_weight:900,created_date:'2026-12-01T14:00:00Z'}]});
assert.equal(balance.P1.status,'balanced_estimate');assert.equal(balance.P2.status,'balanced_estimate');
assert.deepEqual(balance.P1.allocations.map(a=>a.dump_id),['D1']);assert.deepEqual(balance.P2.allocations.map(a=>a.dump_id),['D2']);
// Legacy dumps without producer still use the lot.
balance=allocateFifoOrigins({lots:[{id:'L2',lot_code:'OLD',producer:'GLONET',variety:'Wonderful'}],
  dumps:[{id:'D3',receipt_lot_id:'L2',net_weight:500,dump_date:'2026-12-01T12:00:00Z'}],rates,
  pallets:[{id:'P3',producer:'GLONET',variety:'Wonderful',net_weight:450,created_date:'2026-12-01T13:00:00Z'}]});
assert.equal(balance.P3.status,'balanced_estimate');
// A hold placed after dumping does not erase the origin of fruit already processed.
balance=allocateFifoOrigins({lots:[{...lots[0],held:true}],dumps,rates,
  pallets:[{id:'P4',producer:'GLONET',variety:'Wonderful',net_weight:900,created_date:'2026-12-01T14:00:00Z'}]});
assert.equal(balance.P4.status,'balanced_estimate');
assert.equal(canSubmitCommand('supervisor','quality_hold_command'),true);
assert.equal(canSubmitCommand('vuelco','quality_hold_command'),false);
console.log('PASS: origen por BIN en lotes mixtos, vuelcos anteriores y lotes retenidos después del vuelco');

const db=new PGlite(),admin='aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa',operator='bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb';
const id=()=>crypto.randomUUID();
try {
  await db.exec(`create role anon;create role authenticated;create role service_role bypassrls;create schema auth;
    create function auth.uid() returns uuid language sql as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
    create table auth.users(id uuid primary key,email text,raw_user_meta_data jsonb);`);
  for(const f of (await readdir('supabase/migrations')).filter(f=>f.endsWith('.sql')).sort())await db.exec(await readFile('supabase/migrations/'+f,'utf8'));
  await db.exec(`insert into auth.users values('${admin}','admin@example.test','{}'),('${operator}','operator@example.test','{}');
    update public.profiles set role='admin' where id='${admin}';
    grant usage on schema auth to authenticated;grant select on public.profiles to authenticated;
    grant select,insert,update,delete on public.records to authenticated;`);
  let headers={};
  const actor=async(role)=>{
    await db.exec('reset role');
    if(role!=='admin')await db.query('update public.profiles set role=$1 where id=$2',[role,operator]);
    await db.query("select set_config('request.jwt.claim.sub',$1,false),set_config('request.headers',$2,false)",[role==='admin'?admin:operator,JSON.stringify(headers)]);
    await db.exec('set role authenticated');
  };
  const at=async(time)=>{headers=time?{'x-empaco-occurred-at':time}:{};await db.query("select set_config('request.headers',$1,false)",[JSON.stringify(headers)]);};
  const rpc=async(name,params)=>{
    const args=params.map((_,i)=>'$'+(i+1)).join(',');
    return (await db.query(`select public.${name}(${args}) result`,params)).rows[0].result;
  };
  const get=async(entity,key)=>(await db.query('select data from public.records where entity=$1 and id=$2',[entity,key])).rows[0]?.data;
  const now=Date.now(),iso=ms=>new Date(ms).toISOString(),hours=h=>h*3600000;
  const close=(a,b,msg)=>assert.ok(Math.abs(Date.parse(a)-b)<5000,`${msg}: ${a} vs ${iso(b)}`);

  // 2) Real event time from the device, clamped.
  await actor('admin');
  await at(iso(now-hours(10)));
  const harvest=(bin,code,producer)=>rpc('harvest_bin_operation',[id(),bin,{bin_code:code,producer,variety:'Wonderful',harvest_date:'2026-12-01'}]);
  await harvest('b1','BIN-1','GLONET');
  close((await get('Bin','b1')).scanned_at,now-hours(10),'Cosecha offline guarda la hora del escaneo');
  await at(iso(now+hours(5)));await harvest('b2','BIN-2','LAS 500');
  close((await get('Bin','b2')).scanned_at,now,'Una hora futura del dispositivo se limita a ahora');
  await at(iso(now-hours(24*30)));await harvest('b3','BIN-3','LAS 500');
  close((await get('Bin','b3')).scanned_at,now-hours(24*7),'Más de 7 días atrás se limita');
  await at('no-es-fecha');await harvest('b4','BIN-4','GLONET');
  close((await get('Bin','b4')).scanned_at,now,'Una cabecera inválida usa la hora del servidor');
  await at(null);

  const field=(action,extra=[])=>rpc('field_lot_operation',[id(),'lot',action,...extra]);
  await at(iso(now-hours(9)));await field('create',[{workflow_version:3,lot_code:'LOT-MIX',transport:'Camión'}]);
  for(const code of ['BIN-1','BIN-2'])await field('add_bin',[{},code]);
  await at(iso(now-hours(8)));await field('close');
  // The scale's device clock is earlier than the close: never before the previous stage.
  await at(iso(now-hours(12)));await field('weigh',[{},null,1700,1000]);
  await at(iso(now-hours(6)));await field('receive');
  let lot=await get('ReceiptLot','lot');
  close(lot.field_created_at,now-hours(9),'Creación del consolidado');close(lot.field_closed_at,now-hours(8),'Cierre');
  close(lot.weighed_at,now-hours(8),'Pesado no queda antes del cierre');close(lot.yard_received_at,now-hours(6),'Recepción en playa');
  assert.equal(lot.producer,'GLONET / LAS 500');

  // Dumps keep the BIN producer and the balance exposes it.
  await actor('vuelco');
  await at(iso(now-hours(5)));
  await rpc('dump_bin_by_qr',[id(),'b1','lot','BIN-1','VOL-1',iso(now-hours(5))]);
  await rpc('dump_bin_by_qr',[id(),'b2','lot','BIN-2','VOL-2',iso(now+hours(3))]);
  await actor('admin');await at(null);
  await db.query("insert into public.production_discard_rates(effective_date,discard_percent) values('2026-01-01',10)");
  const inputs=(await db.query('select public.production_balance_inputs() result')).rows[0].result;
  assert.deepEqual(inputs.dumps.map(d=>d.producer).sort(),['GLONET','LAS 500']);
  for(const dump of inputs.dumps)assert.ok(Date.parse(dump.dump_date)<=Date.now()+1000,'Un vuelco con hora futura se limita');
  const pallets=[{id:'p-g',producer:'GLONET',variety:'Wonderful',net_weight:300,created_date:iso(now)},{id:'p-l',producer:'LAS 500',variety:'Wonderful',net_weight:300,created_date:iso(now+1000)}];
  const result=allocateFifoOrigins({...inputs,pallets});
  assert.equal(result['p-g'].status,'balanced_estimate');assert.equal(result['p-l'].status,'balanced_estimate');
  console.log('PASS: hora real acotada (futuro, 7 días, inválida, orden de etapas) y balance por productor del BIN');

  // 3) Quality hold / release.
  await harvest('b5','BIN-5','GLONET');
  const lot2=(action,extra=[])=>rpc('field_lot_operation',[id(),'lot2',action,...extra]);
  await lot2('create',[{workflow_version:3,lot_code:'LOT-Q',transport:'Camión'}]);await lot2('add_bin',[{},'BIN-5']);
  await lot2('close');await lot2('weigh',[{},null,900,500]);
  await actor('playa');
  await assert.rejects(rpc('quality_hold_command',[id(),'ReceiptLot','lot2','hold','Residuos',null]),/Administrador o Supervisor/);
  await actor('supervisor');
  await assert.rejects(rpc('quality_hold_command',[id(),'ReceiptLot','lot2','hold','',null]),/causa/);
  const holdOp=id();
  await rpc('quality_hold_command',[holdOp,'ReceiptLot','lot2','hold','Residuos','Muestra enviada a laboratorio']);
  const retry=await rpc('quality_hold_command',[holdOp,'ReceiptLot','lot2','hold','Residuos','Muestra enviada a laboratorio']);
  assert.equal(retry.already_applied,true,'Reintento offline no duplica');
  lot=await get('ReceiptLot','lot2');
  assert.equal(lot.held,true);assert.equal(lot.hold_reason,'Residuos');assert.equal(lot.hold_history.length,1);
  assert.equal((await get('QualityHold',holdOp)).record_id,'lot2');
  await assert.rejects(rpc('quality_hold_command',[id(),'ReceiptLot','lot2','hold','Residuos',null]),/Ya está retenido/);
  await actor('playa');
  await assert.rejects(rpc('field_lot_operation',[id(),'lot2','receive']),/retenido/);
  await actor('supervisor');
  await rpc('quality_hold_command',[id(),'ReceiptLot','lot2','release',null,null]);
  lot=await get('ReceiptLot','lot2');assert.equal(lot.held,false);assert.equal(lot.hold_history.length,2);assert.ok(lot.released_at);
  await actor('playa');await rpc('field_lot_operation',[id(),'lot2','receive']);
  await actor('supervisor');
  await assert.rejects(rpc('quality_hold_command',[id(),'ReceiptLot','lot','hold','Residuos',null]),/volcado completo/);

  await actor('admin');
  await db.query('insert into public.records(entity,id,data) values($1,$2,$3),($1,$4,$5)',['Pallet',
    'pal',{status:'prefrio_finalizado',product_type:'fresco',net_weight:800,pallet_code:'PAL-Q'},
    'pal-loaded',{status:'prefrio_finalizado',product_type:'fresco',net_weight:800,pallet_code:'PAL-L',shipment_id:'s1'}]);
  await actor('supervisor');
  await rpc('quality_hold_command',[id(),'Pallet','pal','hold','Calidad pendiente',null]);
  assert.equal((await get('Pallet','pal')).held,true);
  await assert.rejects(rpc('quality_hold_command',[id(),'Pallet','pal-loaded','hold','Calidad pendiente',null]),/asignado a una carga/);
  await rpc('quality_hold_command',[id(),'Pallet','pal','release',null,null]);
  assert.equal((await get('Pallet','pal')).held,false);
  // Another company cannot touch these records.
  await actor('admin');await db.exec('reset role');
  const other=(await db.query("insert into public.companies(name,slug) values('Otra','otra') returning id")).rows[0].id;
  await db.query('insert into public.company_memberships(company_id,user_id,role) values($1,$2,$3)',[other,admin,'admin']);
  await actor('admin');
  await db.query("select set_config('request.headers',$1,false)",[JSON.stringify({'x-empaco-company':other})]);
  await assert.rejects(rpc('quality_hold_command',[id(),'Pallet','pal','hold','Residuos',null]),/no encontrado/);
  console.log('PASS: retener/liberar lotes y pallets, permisos, causa obligatoria, reintentos, bloqueo de playa y aislamiento');
} finally { await db.close(); }
