import { palletStage } from '@/lib/shipmentDisplay.mjs';
import { statusLabel } from '@/components/StatusBadge';
import PalletJourney from '@/components/PalletJourney';
import PageInfo from "@/components/PageInfo";
import React, { useState, useEffect, useRef } from "react";
import { base44 } from "@/api/base44Client";
import { fmtKg, fmtDate } from "@/lib/qr";
import BinInfo from "@/components/BinInfo";
import QRScanner from "@/components/QRScanner";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Search, ArrowDownRight, ArrowUpRight, Package, Layers, Repeat, Truck } from "lucide-react";
import { findTrace, lotTrace, palletTrace } from "@/lib/traceability.mjs";
import {productionBalance} from '@/lib/productionBalance';
import {fifoStatusLabel} from '@/lib/fifoTraceability.mjs';

export default function Trazabilidad() {
  const [query, setQuery] = useState("");
  const [result, setResult] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const request = useRef(0);
  const [allData, setAllData] = useState({ lots: [], bins: [], dumps: [], runs: [], pallets: [], shipments: [], movements: [] });

  async function loadData() {
        const [lots, bins, dumps, runs, pallets, shipments, movements, cycles] = await Promise.all([
          base44.entities.ReceiptLot.list(),
          base44.entities.Bin.list(),
          base44.entities.DumpingEvent.list(),
          base44.entities.ProductionRun.list(),
          base44.entities.Pallet.list(),
          base44.entities.Shipment.list(),
          base44.entities.MovementEvent.list(),
          base44.entities.CoolingCycle.list(),
        ]);
    const balance=await productionBalance(pallets);
    return { lots, bins, dumps, runs, pallets:balance.pallets, shipments, movements, cycles, balance };
  }

  async function search(code) {
    setError(""); setResult(null);
    if (!String(code || '').trim()) return;
    const sequence = ++request.current;
    setLoading(true);
    try {
      const data = await loadData();
      if (sequence !== request.current) return;
      setAllData(data);
      const found = findTrace(data, code);
      setResult(found);
      if (!found) setError(`No se encontró ningún registro con código: ${code.trim()}`);
    } catch (e) { if (sequence === request.current) setError(e.message || 'No se pudo consultar la trazabilidad'); }
    finally { if (sequence === request.current) setLoading(false); }
  }
  useEffect(() => () => { request.current++; }, []);

  function handleScan(code) { setQuery(code); search(code); }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-heading font-bold flex items-center gap-2"><Search className="w-6 h-6" /> Trazabilidad</h1>
        <p className="text-muted-foreground">Consultar historia de un lote, pallet o despacho</p>
      </div>

      <Card>
        <CardContent className="p-4 space-y-3">
          <QRScanner label="Escanear QR a consultar" onScan={handleScan} />
          <div className="flex gap-2">
            <Input placeholder="O ingrese el código…" value={query} onChange={e => setQuery(e.target.value)} onKeyDown={e => e.key === "Enter" && search(query)} />
            <Button disabled={loading} onClick={() => search(query)}><Search className="w-4 h-4 mr-1" /> Buscar</Button>
          </div>
          {error && <p className="text-sm text-destructive">{error}</p>}
        </CardContent>
      </Card>

      {loading && <div className="flex justify-center py-10"><div className="w-8 h-8 border-4 border-slate-200 border-t-red-600 rounded-full animate-spin" /></div>}

      {result && <><PageInfo title="Sobre el origen estimado"><p>Vinculación estimada por balance FIFO, productor, variedad y descarte. No identifica la fruta exacta de cada caja. Las asignaciones pueden cambiar al sincronizar vuelcos anteriores o ajustar el descarte.</p></PageInfo><TraceResult result={result} allData={allData} /></>}
    </div>
  );
}

function TraceResult({ result, allData }) {
  const { type, entity } = result;

  if (type === "lote") {
    // Hacia adelante: vuelcos → corridas → pallets → despachos
    const { dumps, runs, pallets, shipments } = lotTrace(allData, entity);

    return (
      <div className="space-y-4">
        <Card className="border-blue-300">
          <CardHeader className="pb-2"><CardTitle className="text-base flex items-center gap-2"><ArrowUpRight className="w-4 h-4 text-blue-600" /> Trazabilidad hacia adelante</CardTitle></CardHeader>
          <CardContent className="space-y-3">
            <EntityBlock icon={Layers} title="Lote de recepción" code={entity.lot_code} data={[
              ["Productor", entity.producer], ["Variedad", entity.variety],
              ["Neto", fmtKg(entity.net_weight)], ["Saldo sin volcar", fmtKg(entity.remaining_weight)],
              ["BINs volcados", `${entity.bins_dumped ?? (entity.status === "volcado" ? entity.bins_count || 0 : 0)} / ${entity.bins_count || 0}`],
              ["Estado", entity.status], ["Creado en campo", fmtDate(entity.field_created_at)],
              ["Cerrado en campo", fmtDate(entity.field_closed_at)], ["Pesado", fmtDate(entity.weighed_at)],
              ["Recepción Playa Empaque", fmtDate(entity.yard_received_at || entity.receipt_date)],
            ]} />
            <TraceSection icon={Layers} title="BINs del lote" items={allData.bins.filter(bin => bin.receipt_lot_id === entity.id)} render={bin => ({
              code: bin.bin_code, rows: [["Peso prorrateado", bin.net_weight != null ? fmtKg(bin.net_weight) : "Sin pesar"], ["Escaneado", fmtDate(bin.scanned_at)]]
            })} />
            <TraceSection icon={Repeat} title="Vuelcos" items={dumps} render={d => ({
              code: d.dump_code, rows: [
                ["BINs", d.bins_dumped ?? "—"], ["Kilos", fmtKg(d.net_weight)], ["Turno", d.shift], ["Línea", d.line || "—"], ["Fecha", fmtDate(d.dump_date)]
              ]
            })} />
            <TraceSection icon={Package} title="Corridas" items={runs} render={r => ({
              code: r.run_code, rows: [
                ["Línea", r.line], ["Turno", r.shift], ["Pendiente", fmtKg(r.dumped_pending)],
                ["Fresco", fmtKg(r.fresh_weight)], ["Arilos", fmtKg(r.aril_weight)]
              ]
            })} />
            <TraceSection icon={Package} title="Pallets producidos" items={pallets} render={p => ({
              code: p.romaneo_number, rows: [
                ["Producto", p.product_type === "fresco" ? "Fresco" : "Arilos"], ["Neto", fmtKg(p.net_weight)],
                ["Bultos", String(p.package_count || 0)], ["Estado", statusLabel(palletStage(p, allData.shipments))],
                ["Balance de origen",fifoStatusLabel(p.trace_balance?.status)]
              ]
            })} />
            <TraceSection icon={Truck} title="Despachos" items={shipments} render={s => ({
              code: s.load_number, rows: [
                ["Cliente", s.client || "—"], ["Destino", s.destination || "—"],
                ["Pallets", String((s.loaded_pallet_ids || []).length)], ["Estado", s.status]
              ]
            })} />
          </CardContent>
        </Card>
      </div>
    );
  }

  if (type === "pallet") {
    // Hacia atrás: corrida → vuelcos → lotes
    const { run, dumps, lots, shipment } = palletTrace(allData, entity);

    return (
      <Card className="border-purple-300">
        <CardHeader className="pb-2"><CardTitle className="text-base flex items-center gap-2"><ArrowDownRight className="w-4 h-4 text-purple-600" /> Trazabilidad hacia atrás</CardTitle></CardHeader>
        <CardContent className="space-y-3">
          <EntityBlock icon={Package} title="Pallet" code={entity.romaneo_number} data={[
            ["Código", entity.pallet_code], ["Producto", entity.product_type === "fresco" ? "Fresco" : "Arilos"],
            ["Neto", fmtKg(entity.net_weight)], ["Bultos", String(entity.package_count || 0)],
            ["Estado", statusLabel(palletStage(entity, allData.shipments))], ["Ubicación", entity.location_name || "—"],
            ["Creado", entity.created_date ? new Date(entity.created_date).toLocaleString("es-AR", { dateStyle: "short", timeStyle: "short" }) : "—"],
          ]} />
          {run && <EntityBlock icon={Package} title="Corrida de producción" code={run.run_code} data={[
            ["Línea", run.line], ["Turno", run.shift], ["Fecha", fmtDate(run.date)]
          ]} />}
          <PalletJourney pallet={entity} movements={allData.movements} shipments={allData.shipments} cycles={allData.cycles} />
          <p className="text-sm">{fifoStatusLabel(entity.trace_balance?.status)}{entity.trace_balance ? ` · ${fmtKg(entity.trace_balance.shortage_kg)} pendientes de conciliar` : ''}</p>
          {entity.trace_balance?.allocations.map(a=><p key={a.dump_id} className="text-xs">{a.lot_code}: {fmtKg(a.net_kg)} aprovechables estimados de {fmtKg(a.raw_kg)} volcados · descarte {a.discard_percent}%</p>)}
          {!lots.length && <p className="text-xs text-amber-700">Sin origen asignable con los vuelcos y porcentajes sincronizados. Puede avanzar hasta la carga. Para confirmar la salida se requiere conciliar el origen.</p>}
          <TraceSection icon={Repeat} title="Vuelcos registrados en los lotes de origen" items={dumps} render={d => ({
            code: d.dump_code, rows: [
              ["BINs", d.bins_dumped ?? "—"], ["Kilos", fmtKg(d.net_weight)], ["Lote", d.receipt_lot_code], ["Fecha", fmtDate(d.dump_date)]
            ]
          })} />
          <TraceSection icon={Layers} title="Lotes de recepción de origen" items={lots} render={l => ({
            code: l.lot_code, rows: [
              ["Productor", l.producer], ["Variedad", l.variety], ["Neto", fmtKg(l.net_weight)], ["Recibido en Empaque", fmtDate(l.receipt_date)]
            ]
          })} />
          {shipment && <EntityBlock icon={Truck} title="Despacho" code={shipment.load_number} data={[
            ["Cliente", shipment.client || "—"], ["Destino", shipment.destination || "—"], ["Estado", shipment.status]
          ]} />}
        </CardContent>
      </Card>
    );
  }

  if (type === "despacho") {
    const loadedIds = entity.loaded_pallet_ids || [];
    const pallets = allData.pallets.filter(p => loadedIds.includes(p.id));
    return (
      <Card>
        <CardHeader><CardTitle className="text-base">Despacho {entity.load_number}</CardTitle></CardHeader>
        <CardContent className="space-y-3">
          <EntityBlock icon={Truck} title="Carga" code={entity.shipment_code} data={[
            ["Cliente", entity.client || "—"], ["Destino", entity.destination || "—"],
            ["Producto", entity.product_type], ["Pallets", `${loadedIds.length}/${entity.target_capacity}`],
            ["Peso total", fmtKg(entity.total_weight)], ["Estado", entity.status],
          ]} />
          <TraceSection icon={Package} title="Pallets cargados" items={pallets} render={p => ({
            code: p.romaneo_number, rows: [
              ["Producto", p.product_type], ["Neto", fmtKg(p.net_weight)], ["Bultos", String(p.package_count || 0)],
              ["Lotes de origen", palletTrace(allData, p).lots.map(lot => lot.lot_code).join(', ') || 'Pendiente de confirmar']
            ]
          })} />
        </CardContent>
      </Card>
    );
  }

  if (type === "bin") {
    const lot = allData.lots.find(l => l.id === entity.receipt_lot_id);
    return (
      <Card>
        <CardHeader><CardTitle className="text-base">BIN {entity.bin_code}</CardTitle></CardHeader>
        <CardContent className="space-y-3">
          <EntityBlock icon={Layers} title="BIN" code={entity.bin_code} data={[
            ["N° visible", entity.visible_number || "—"], ["Neto", entity.net_weight != null ? fmtKg(entity.net_weight) : "Sin pesar"],
            ["Medido", entity.measured ? "Sí" : "Estimado"], ["Estado", entity.status],
          ]} />
          {Number(entity.harvest_workflow) === 3 && <BinInfo bin={entity} />}
          {lot && <EntityBlock icon={Layers} title="Lote de recepción" code={lot.lot_code} data={[
            ["Productor", lot.producer], ["Variedad", lot.variety], ["Neto total", fmtKg(lot.net_weight)]
          ]} />}
          <TraceSection icon={Layers} title="Historial de lotes de este BIN" items={allData.bins.filter(bin => bin.bin_code === entity.bin_code && bin.id !== entity.id)} render={bin => ({
            code: allData.lots.find(item => item.id === bin.receipt_lot_id)?.lot_code || bin.receipt_lot_code,
            rows: [["Escaneado", fmtDate(bin.scanned_at || bin.created_date)], ["Peso", fmtKg(bin.net_weight)]]
          })} />
        </CardContent>
      </Card>
    );
  }

  return null;
}

function EntityBlock({ icon: Icon, title, code, data }) {
  return (
    <div className="border rounded-lg p-3">
      <div className="flex flex-wrap items-center gap-2 mb-2">
        <Icon className="w-4 h-4 text-muted-foreground" />
        <span className="font-medium text-sm">{title}</span>
        <span className="font-mono text-xs text-muted-foreground ml-auto">{code}</span>
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-1 text-sm">
        {data.map(([k, v], i) => <div key={i} className="flex min-w-0 justify-between gap-3"><span className="text-muted-foreground">{k}</span><span className="min-w-0 break-words font-medium text-right">{v}</span></div>)}
      </div>
    </div>
  );
}

function TraceSection({ icon: Icon, title, items, render }) {
  if (!items || items.length === 0) return null;
  return (
    <div>
      <p className="text-xs font-medium flex items-center gap-1 mb-1 text-muted-foreground"><Icon className="w-3.5 h-3.5" /> {title} ({items.length})</p>
      <div className="space-y-1 pl-1">
        {items.map(item => {
          const r = render(item);
          return (
            <div key={item.id} className="border-l-2 border-muted pl-2 py-1 text-sm">
              <p className="font-mono text-xs">{r.code}</p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-3 gap-y-0.5">
                {r.rows.map(([k, v], i) => <div key={i} className="text-xs"><span className="text-muted-foreground">{k}:</span> {v}</div>)}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
