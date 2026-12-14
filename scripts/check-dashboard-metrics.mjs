import assert from 'node:assert/strict';
import {dashboardMetrics,palletJourney,operationDay,summarizeStages,PALLET_STAGES} from '../src/lib/dashboardMetrics.mjs';
const hour=3600000, base=Date.parse('2026-09-30T12:00:00Z'),time=n=>new Date(base+n*hour).toISOString(),filters={from:'2026-09-30',to:'2026-10-02'};
assert.equal(operationDay('2026-10-01T01:30:00Z'),'2026-09-30');
const p={id:'p',pallet_code:'PAL-P',created_date:time(0),status:'despachado',shipment_id:'s',net_weight:500};
const move=(n,action,fields={})=>({id:String(n),unit_type:'pallet',unit_id:'p',created_date:time(n),action,...fields});
const movements=[move(1,'carga_tunel',{destination_location_id:'t'}),move(4,'liberacion_tunel',{origin_location_id:'t'}),move(5,'carga_camara',{destination_location_id:'c'}),move(8,'traslado',{origin_location_id:'c'}),move(9,'carga_camara',{destination_location_id:'c'}),move(11,'traslado',{origin_location_id:'c'}),move(12,'carga_despacho',{destination_location_id:'s'})];
const ships=[{id:'s',status:'enviado',dispatched_at:time(14)}];
const j=palletJourney(p,movements,ships,base+16*hour);
const s=summarizeStages(PALLET_STAGES,j.intervals,j.waiting,filters);
assert.equal(s.find(r=>r.key==='chamber').average,5*hour,'Two chamber stays must sum per pallet');
assert.equal(s.find(r=>r.key==='chamber').count,1,'Reentries do not count as different pallets');
assert.equal(s.find(r=>r.key==='load').average,2*hour);
assert.equal(s.find(r=>r.key==='palletTotal').average,14*hour);
assert.equal(j.waiting.length,0);
const loaded=palletJourney(p,movements,[{id:'s',status:'cargado'}],base+16*hour);
assert.equal(loaded.dispatch,null,'Loading is not dispatch');assert.equal(loaded.waiting[0].age,4*hour);
const old=palletJourney(p,movements,[{id:'s',status:'enviado'}]);assert.equal(old.missingDispatch,true);assert(!old.intervals.some(x=>x.key==='palletTotal'));
const corrected=[...movements,move(13,'retiro_despacho',{origin_location_id:'s'}),move(15,'carga_despacho',{destination_location_id:'s2'})];
const j2=palletJourney({...p,shipment_id:'s2'},corrected,[{id:'s',status:'cargado'},{id:'s2',status:'enviado',dispatched_at:time(16)}]);
assert.equal(j2.intervals.find(i=>i.key==='load').ms,hour,'Removed loading interval must not count');assert.equal(j2.intervals.find(i=>i.key==='palletTotal').ms,16*hour);
const lot={id:'l',workflow_version:3,lot_code:'LOT-L',bins_count:2,bins_dumped:1,producer:'LAS 500',variety:'Wonderful',status:'parcialmente_volcado',field_closed_at:time(2),weighed_at:time(3),yard_received_at:time(4)};
const bins=[{id:'a',harvest_workflow:3,scanned_at:time(0),producer:'LAS 500',variety:'Wonderful',origin:'OP1SE',receipt_lot_id:'l',net_weight:500,status:'volcado',dumped_at:time(6)},{id:'b',harvest_workflow:3,scanned_at:time(1),producer:'LAS 500',variety:'Wonderful',origin:'OP1SE',receipt_lot_id:'l',net_weight:500,status:'recibido'}];
const d={lots:[lot],bins,pallets:[p],movements,shipments:ships,dumps:[{bin_id:'a',receipt_lot_id:'l',dump_date:time(6),net_weight:500,bins_dumped:1}]};
const snapshot=JSON.stringify(d),m=dashboardMetrics(d,filters,base+16*hour);
assert.equal(m.binTimes.find(r=>r.key==='consolidate').average,1.5*hour,'BIN weighted mean');
assert.equal(m.binTimes.find(r=>r.key==='dump').pending,1);assert.equal(m.lotRows[0].count,1);assert.equal(m.lotRows[0].kg,500);assert.equal(m.binStats.dumpedKg,500);
assert.equal(m.shippedKg,500);assert.equal(JSON.stringify(d),snapshot,'Immutable input');
const past=dashboardMetrics(d,{from:'2026-09-29',to:'2026-09-29'},base+16*hour);assert.equal(past.binStats.harvested,0);assert.equal(past.pRows.length,0);assert.equal(past.lotRows[0].count,1,'Backlog ignores period');
const f=dashboardMetrics(d,{...filters,origin:'OP1SE'},base+16*hour);assert.equal(f.shippedPallets,1,'Cuadro only filters bins');
const stale=dashboardMetrics({bins:[{id:'old',status:'recibido'}],lots:[]},filters,base+16*hour);assert.equal(stale.binTimes[0].count,0);assert.equal(stale.binTimes[0].unknown,1);
const wrong=palletJourney(p,movements,[{id:'s',status:'enviado',dispatched_at:time(2)}]);assert.equal(wrong.dispatch,null,'Backward timestamps must be rejected');
const knownEnd=palletJourney(p,[],ships);assert.equal(knownEnd.dispatch,base+14*hour);assert.equal(knownEnd.intervals.find(i=>i.key==='palletTotal').ms,14*hour,'Known endpoints count even when intermediate history is incomplete');assert(!knownEnd.intervals.some(i=>i.key==='load'));
const legacy=dashboardMetrics({lots:[{id:'legacy',lot_code:'OLD',bins_count:48,bins_dumped:3,net_weight:24000,remaining_weight:22500,status:'parcialmente_volcado'}],bins:[{id:'old-bin',receipt_lot_id:'legacy',status:'disponible'}]},filters,base);assert.equal(legacy.binStats.dumpPending,45);assert.equal(legacy.binStats.dumpKg,22500);assert.equal(legacy.binTimes.find(r=>r.key==='dump').unknown,45,'Historic count-based dumps retain lot balance without inventing BIN identities');
const caseFilter=dashboardMetrics({lots:[{id:'case',producer:'Las 500',origin:'Op1se',bins_count:48,bins_dumped:0,remaining_weight:24000,status:'recibido'}]},{...filters,producer:'LAS 500',origin:'OP1SE'},base);assert.equal(caseFilter.binStats.dumpPending,48,'Producer and cuadro case variants must not split balances');
console.log('PASS: BIN means, repeated pallet stays, departure, loading corrections, historic gaps, periods and Argentina timezone');
const localOnly=dashboardMetrics({pallets:[{id:'local',status:'armado',created_date:time(0),pendingStatus:'pending',net_weight:900}],shipments:[{id:'local-load',status:'borrador',pendingStatus:'pending'}]},filters,base+hour);
assert.equal(localOnly.pRows.length,0);assert.equal(localOnly.shipmentsPending,0);
console.log('PASS: el dashboard excluye pallets y cargas locales sin confirmar');
const productivityData={...d,
 bins:[...bins.map(bin=>({...bin,harvest_date:'2026-09-30'})),{id:'unweighed',harvest_workflow:3,harvest_date:'2026-09-30',scanned_at:time(0),producer:'LAS 500',variety:'Wonderful',status:'cosechado'},
 {id:'other-day',harvest_workflow:3,harvest_date:'2026-09-29',scanned_at:time(0),net_weight:900,status:'cosechado',producer:'LAS 500',variety:'Wonderful'}],
 pallets:[{...p,producer:'LAS 500',variety:'Wonderful',product_type:'fresco',category:'Primera',package_count:240},
 {id:'aril',created_date:time(1),status:'armado',net_weight:100,package_count:20,product_type:'arilo',category:'Arilos',producer:'LAS 500',variety:'Wonderful'},
 {id:'excluded',created_date:time(1),status:'anulado',net_weight:999},
 {id:'local-product',created_date:time(1),status:'armado',net_weight:999,pendingStatus:'pending'}],
 cycles:[{id:'cycle1',pallet_ids:['p','p'],status:'cerrado',start_time:time(1),end_time:time(3)},
 {id:'cycle2',pallet_ids:['p'],status:'cerrado',start_time:time(4),end_time:time(7)},
 {id:'active',pallet_ids:['aril'],status:'abierto',start_time:time(12)},
 {id:'unconfirmed',pallet_ids:['p'],status:'cerrado',start_time:time(1),end_time:time(8),pendingStatus:'pending'}]};
const activity=dashboardMetrics(productivityData,{from:'2026-09-30',to:'2026-09-30'},base+16*hour);
assert.equal(activity.productivity.harvestedBins,3,'Harvest date must stay on its declared local calendar day');
assert.equal(activity.productivity.harvestedKg,1000,'Unweighed bins add no invented weight');
assert.equal(activity.productivity.unweighedHarvested,1);
assert.equal(activity.productivity.producedKg,600,'Cancelled and local-only pallets do not count');
assert.equal(activity.productivity.producedPallets,2);
assert.equal(activity.productivity.producedPackages,260);
assert.equal(activity.productivity.daily[0].fresh,500);assert.equal(activity.productivity.daily[0].aril,100);
assert.equal(activity.productivity.groups.reduce((s,g)=>s+g.kg,0),600);
assert.equal(activity.productivity.stock.find(s=>s.key==='dump').kg,500);
assert.equal(activity.productivity.stock.find(s=>s.key==='toTunnel').units,1,'Dispatched pallets are excluded from stock');
assert.equal(activity.binTimes.find(r=>r.key==='harvestToYard').average,3.5*hour);
const effective=activity.palletTimes.find(r=>r.key==='cooling');
assert.equal(effective.average,5*hour,'Effective cooling uses actual cycles, sums repeated stays per pallet, deduplicates membership');
assert.equal(effective.count,1);assert.equal(effective.pending,1);assert.equal(effective.maxWait,4*hour);
const outside=dashboardMetrics(productivityData,{from:'2026-10-05',to:'2026-10-05'},base+16*hour);
assert.equal(outside.productivity.producedKg,0);assert.equal(outside.productivity.stock.find(s=>s.key==='dump').kg,500,'Current stock ignores activity date filters');
const noProducer=dashboardMetrics(productivityData,{...filters,producer:'OTHER'},base+16*hour);
assert.equal(noProducer.productivity.producedKg,0);assert.equal(noProducer.palletTimes.find(r=>r.key==='cooling').count,0);
console.log('PASS: dashboard sections, harvest cohorts, pallet production, current stock, product groups, effective cooling and detail samples');

const detail=palletJourney({...p,cooling_started_at:time(4),cooling_finished_at:time(7)},movements,ships,base+16*hour,productivityData.cycles);
assert.equal(detail.intervals.filter(i=>i.key==='cooling').reduce((sum,i)=>sum+i.ms,0),effective.average);
const legacyCooling=palletJourney({...p,cooling_started_at:time(1),cooling_finished_at:time(2)},[],ships);
assert.equal(legacyCooling.intervals.find(i=>i.key==='cooling').ms,hour);
const live=palletJourney({...p,status:'en_tunel',cooling_started_at:time(2)},[],[],base+3*hour);
assert.equal(live.waiting.find(i=>i.key==='cooling').age,hour);
assert.ok(!live.intervals.some(i=>i.key==='cooling'));
