import { validateSelection } from '@/lib/shipmentDisplay.mjs';
import { subscribeOperationalRefresh } from '@/lib/operationalRefresh.mjs';
import { WriteButton, CorrectionButton } from '@/components/WriteButton';
import { canCorrect } from '@/lib/permissions';
import { useAuth } from '@/lib/AuthContext';
import { Table, TableHeader, TableRow, TableHead, TableBody, TableCell } from "@/components/ui/table";
import { Input as SearchInput } from "@/components/ui/input";
import React, { useState, useEffect, useRef } from "react";
import { base44 } from "@/api/base44Client";
import { generateCode, fmtKg, fmtDate, fmtNum } from "@/lib/qr";
import { loadCatalog } from "@/lib/catalogs";
import { loadPalletsIntoShipment, unloadPalletFromShipment, reopenShipmentForCorrection, AVAILABLE_FOR_SHIPMENT } from "@/lib/shipments";
import { Checkbox } from "@/components/ui/checkbox";
import QRLabel from "@/components/QRLabel";
import PrintPackingList from "@/components/PrintPackingList";
import StatusBadge, { statusLabel } from "@/components/StatusBadge";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Truck, Plus, Package, CheckCircle2, ClipboardList, Pencil, Trash2 } from "lucide-react";
import { toast } from "sonner";

export default function Despachos() {
  const [shipments, setShipments] = useState([]);
  const [pallets, setPallets] = useState([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("todos");
  const [loadError, setLoadError] = useState('');
  const request = useRef(0);
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState(null);
  const [selected, setSelected] = useState(null);
  const [cats, setCats] = useState({});

  async function refresh() {
    const sequence = ++request.current;
    setLoading(true);
    try {
      const [s, p, clients, destinations] = await Promise.all([
        base44.entities.Shipment.list("-created_date"),
        base44.entities.Pallet.list(),
        loadCatalog("cliente"),
        loadCatalog("destino"),
      ]);
      if (sequence !== request.current) return;
      setShipments(s || []);
      setPallets(p || []);
      setSelected(previous => previous ? (s || []).find(item => item.id === previous.id) || null : null);
      setCats({ cliente: clients, destino: destinations });
      setLoadError('');
    } catch (e) { if (sequence === request.current) setLoadError(e.message || 'No se pudieron cargar los despachos'); }
    finally { if (sequence === request.current) setLoading(false); }
  }

  useEffect(() => {
    const stop = subscribeOperationalRefresh(refresh);
    return () => { request.current++; stop(); };
  }, []);

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div>
          <h1 className="text-2xl font-heading font-bold flex items-center gap-2"><Truck className="w-6 h-6" /> Despachos</h1>
          <p className="text-muted-foreground">Cargas y contenedores</p>
        </div>
        <WriteButton size="lg" onClick={() => setShowForm(true)}><Plus className="w-5 h-5 mr-1" /> Nueva carga</WriteButton>
      </div>

      {loadError && <p role="alert" className="text-sm text-destructive">{loadError}</p>}
      {loading ? (
        <div className="flex justify-center py-20"><div className="w-8 h-8 border-4 border-slate-200 border-t-red-600 rounded-full animate-spin" /></div>
      ) : shipments.length === 0 ? (
        <Card><CardContent className="py-16 text-center text-muted-foreground">
          <Truck className="w-12 h-12 mx-auto mb-3 opacity-40" />
          <p>No hay despachos registrados.</p>
        </CardContent></Card>
      ) : (
        <div className="space-y-3"><div className="md:hidden rounded-xl border bg-card p-4 space-y-3"><SearchInput aria-label="Buscar carga" placeholder="Buscar carga o cliente" value={search} onChange={event => setSearch(event.target.value)}/><select className="min-h-11 w-full rounded-md border bg-background px-3" aria-label="Estado de la carga" value={statusFilter} onChange={event=>setStatusFilter(event.target.value)}><option value="todos">Todos los estados</option>{[...new Set(shipments.map(item=>item.status))].map(value=><option key={value} value={value}>{statusLabel(value)}</option>)}</select><Table aria-label="Cargas y despachos"><TableHeader><TableRow><TableHead>Carga / cliente</TableHead><TableHead>Pallets</TableHead><TableHead>Estado</TableHead></TableRow></TableHeader><TableBody>{shipments.filter(s=>(statusFilter==="todos"||s.status===statusFilter)&&(!search.trim()||[s.load_number,s.client,s.destination,s.container_number].some(value=>String(value||"").toLowerCase().includes(search.trim().toLowerCase())))).map(s=><TableRow key={s.id} onClick={()=>setSelected(s)} className="cursor-pointer"><TableCell><button className="min-h-11 text-left font-semibold" onClick={()=>setSelected(s)}>{s.load_number}</button><p className="text-xs text-muted-foreground">{s.client||"Sin cliente"}</p></TableCell><TableCell>{(s.loaded_pallet_ids||[]).length} / {s.target_capacity||21}<p className="text-xs text-muted-foreground">{s.pendingTotalsUnavailable?"Peso pendiente":fmtKg(s.total_weight)}</p></TableCell><TableCell><StatusBadge status={s.status}/>{s.pendingStatus&&<p className="text-xs text-amber-800">{s.pendingStatus==="conflict"?"Requiere revisión":"Pendiente de sincronizar"}</p>}</TableCell></TableRow>)}</TableBody></Table></div><div className="hidden md:grid gap-3">
          {shipments.map(s => (
            <Card key={s.id} className="cursor-pointer hover:shadow-md" onClick={() => setSelected(s)}>
              <CardContent className="p-4">
                <div className="flex items-start justify-between gap-3 flex-wrap">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-bold">{s.load_number}</span>
                      <StatusBadge status={s.status} />
                      {s.pendingStatus && <p className="text-xs text-amber-700">{s.pendingStatus === 'conflict' ? 'Requiere revisión' : s.pendingDeparture ? 'Salida pendiente de sincronizar' : 'Pendiente de sincronizar'}</p>}
                    </div>
                    <p className="text-sm text-muted-foreground">{s.client || "Sin cliente"} · {s.destination || "—"}</p>
                    <p className="text-xs text-muted-foreground">{s.product_type === "fresco" ? "Fresco" : "Arilos"} · {fmtDate(s.date)}</p>
                    {s.container_number && <p className="text-xs font-mono">Contenedor: {s.container_number}</p>}
                  </div>
                  <div className="text-right space-y-1">
                    <p className="text-sm"><b>{(s.loaded_pallet_ids || []).length}</b> / {s.target_capacity || 21} pallets</p>
                    <p className="text-sm">{s.pendingTotalsUnavailable ? 'Peso pendiente de datos locales' : fmtKg(s.total_weight)}</p>
                    <p className="text-xs text-muted-foreground">{s.pendingTotalsUnavailable ? 'Bultos pendientes de datos locales' : `${fmtNum(s.total_packages)} bultos`}</p>
                  </div>
                </div>
              </CardContent>
            </Card>
          ))}
        </div></div>
      )}

      {showForm && <ShipmentForm cats={cats} pallets={pallets} onClose={() => setShowForm(false)} onSaved={() => { setShowForm(false); refresh(); }} />}
      {editing && <ShipmentForm key={editing.id} shipment={editing} cats={cats} pallets={pallets} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); refresh(); }} />}
      {selected && !editing && <ShipmentDetail shipment={selected} pallets={pallets} onClose={() => setSelected(null)} onEdit={() => setEditing(selected)} onChanged={refresh} />}
    </div>
  );
}

function ShipmentForm({ shipment = null, cats, pallets, onClose, onSaved }) {
  const [form, setForm] = useState({
    load_number: shipment?.load_number || "", client: shipment?.client || "", destination: shipment?.destination || "",
    product_type: shipment?.product_type || "fresco", target_capacity: String(shipment?.target_capacity || 21), carrier: shipment?.carrier || "",
    container_number: shipment?.container_number || "", remito: shipment?.remito || "", thermograph: shipment?.thermograph || "", seal: shipment?.seal || "",
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [selectedIds, setSelectedIds] = useState(new Set());

  const capacity = Number(form.target_capacity);
  const loadedCount = shipment?.loaded_pallet_ids?.length || 0;
  const available = (pallets || []).filter(p => AVAILABLE_FOR_SHIPMENT.includes(p.status) && p.product_type === form.product_type && !p.location_id && !p.shipment_id && !p.held);

  function togglePallet(id, checked) {
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (checked) { if (next.size >= capacity) return prev; next.add(id); } else { next.delete(id); }
      return next;
    });
  }

  const selection = validateSelection(available, selectedIds, capacity);
  async function handleSubmit(e) {
    e.preventDefault();
    if (!form.load_number.trim()) return setError("Número de carga obligatorio");
    if (!Number.isInteger(capacity) || capacity < 1) return setError("La capacidad debe ser un número entero mayor a cero");
    if (!shipment && selection.error) return;
    if (capacity < loadedCount) return setError(`La capacidad no puede ser menor a los ${loadedCount} pallets ya cargados`);
    if (shipment && loadedCount > 0 && form.product_type !== shipment.product_type) return setError("No se puede cambiar el producto de una carga con pallets");
    setSaving(true);
    let created;
    try {
      if (shipment) {
        const latest = await base44.entities.Shipment.get(shipment.id);
        const currentCount = latest.loaded_pallet_ids?.length || 0;
        if (capacity < currentCount) throw new Error(`La carga ahora tiene ${currentCount} pallets. Actualizá la capacidad.`);
        if (currentCount > 0 && form.product_type !== latest.product_type) throw new Error("La carga ya tiene pallets y no permite cambiar el producto");
        const saved = await base44.entities.Shipment.update(shipment.id, {
          load_number: form.load_number.trim(), client: form.client, destination: form.destination.trim(),
          product_type: form.product_type, target_capacity: capacity, carrier: form.carrier.trim(),
          container_number: form.container_number.trim(), remito: form.remito.trim(),
          thermograph: form.thermograph.trim(), seal: form.seal.trim(),
        });
        toast[saved.pendingStatus ? 'warning' : 'success'](saved.pendingStatus ? 'Cambios guardados; pendientes de sincronizar' : 'Carga actualizada');
        onSaved();
        return;
      }
      created = await base44.entities.Shipment.create({
        ...form, load_number: form.load_number.trim(), destination: form.destination.trim(), carrier: form.carrier.trim(),
        shipment_code: generateCode("DSP"),
        date: new Date().toISOString(),
        target_capacity: capacity,
        status: "borrador",
        reserved_pallet_ids: [], loaded_pallet_ids: [],
        total_weight: 0, total_packages: 0,
      });
      const selected = selection.selected;
      const results = selected.length > 0 ? await loadPalletsIntoShipment(created, selected) : [];
      if (created.pendingStatus || results.some(result => result.pending)) toast.warning("Carga guardada en este dispositivo; pendiente de sincronizar");
      onSaved();
    } catch (e) {
      if (created) {
        toast.error(`Se creó la carga ${created.load_number}, pero no se completaron todos los pallets. Revisala en Despachos: ${e.message || "error de carga"}`);
        onSaved();
      } else {
        setError(e.message || "Error");
        setSaving(false);
      }
    }
  }

  return (
    <Dialog open onOpenChange={onClose}>
      <DialogContent className="max-w-xl max-h-[90vh] overflow-y-auto">
        <DialogHeader><DialogTitle>{shipment ? `Editar carga ${shipment.load_number}` : "Nueva carga / despacho"}</DialogTitle></DialogHeader>
        <form onSubmit={handleSubmit} className="space-y-3">
          {error && <p className="text-sm text-destructive bg-destructive/10 p-2 rounded">{error}</p>}
          <div className="space-y-1"><Label className="text-xs">Número de carga *</Label><Input value={form.load_number} onChange={e => setForm(f => ({ ...f, load_number: e.target.value }))} placeholder="Carga-001" /></div>
          <div className="space-y-1">
            <Label className="text-xs">Cliente</Label>
            <Select value={form.client} onValueChange={v => setForm(f => ({ ...f, client: v }))}>
              <SelectTrigger><SelectValue placeholder="Seleccionar" /></SelectTrigger>
              <SelectContent>{form.client && !(cats.cliente || []).some(o => o.label === form.client) && <SelectItem value={form.client}>{form.client}</SelectItem>}{(cats.cliente || []).map(o => <SelectItem key={o.label} value={o.label}>{o.label}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          <div className="space-y-1"><Label className="text-xs">Destino</Label><Select value={form.destination} onValueChange={v => setForm(f => ({ ...f, destination: v }))}><SelectTrigger><SelectValue placeholder="Seleccionar" /></SelectTrigger><SelectContent>{form.destination && !(cats.destino || []).some(o => o.label === form.destination) && <SelectItem value={form.destination}>{form.destination}</SelectItem>}{(cats.destino || []).map(o => <SelectItem key={o.id} value={o.label}>{o.label}</SelectItem>)}</SelectContent></Select></div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1">
              <Label className="text-xs">Producto</Label>
              <Select value={form.product_type} disabled={loadedCount > 0} onValueChange={v => { setForm(f => ({ ...f, product_type: v })); setSelectedIds(new Set()); }}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent><SelectItem value="fresco">Fresco</SelectItem><SelectItem value="arilos">Arilos</SelectItem></SelectContent>
              </Select>
            </div>
            <div className="space-y-1"><Label className="text-xs">Capacidad objetivo</Label><Input type="number" min={Math.max(1, loadedCount)} step="1" value={form.target_capacity} onChange={e => setForm(f => ({ ...f, target_capacity: e.target.value }))} /></div>
          </div>
          <div className="space-y-1"><Label className="text-xs">Transportista</Label><Input value={form.carrier} onChange={e => setForm(f => ({ ...f, carrier: e.target.value }))} /></div>
          {shipment && <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1"><Label className="text-xs">Contenedor</Label><Input value={form.container_number} onChange={e => setForm(f => ({ ...f, container_number: e.target.value }))} /></div>
            <div className="space-y-1"><Label className="text-xs">Remito</Label><Input value={form.remito} onChange={e => setForm(f => ({ ...f, remito: e.target.value }))} /></div>
            <div className="space-y-1"><Label className="text-xs">Termógrafo</Label><Input value={form.thermograph} onChange={e => setForm(f => ({ ...f, thermograph: e.target.value }))} /></div>
            <div className="space-y-1"><Label className="text-xs">Precinto</Label><Input value={form.seal} onChange={e => setForm(f => ({ ...f, seal: e.target.value }))} /></div>
          </div>}
          {shipment && ["borrador", "reservado", "cargado"].includes(shipment.status) && (
            <ShipmentPalletEditor shipment={shipment} pallets={pallets} onSaved={onSaved} />
          )}
          {!shipment && <div className="space-y-2">
            <Label className="text-xs">Pallets disponibles ({available.length})</Label>
            {available.length === 0 ? (
              <p className="text-sm text-muted-foreground">No hay pallets liberados del prefrio o cámaras para este producto.</p>
            ) : (
              <div className="max-h-48 overflow-y-auto border rounded-md divide-y">
                {available.map(p => (
                  <label key={p.id} className="flex items-center gap-3 p-2 text-sm cursor-pointer hover:bg-accent">
                    <Checkbox checked={selectedIds.has(p.id)} onCheckedChange={v => togglePallet(p.id, v)} />
                    <span className="font-mono font-medium">{p.romaneo_number}</span>
                    <StatusBadge status={p.status} />
                    <span className="ml-auto text-muted-foreground">{fmtKg(p.net_weight)} · {p.package_count || 0} bultos</span>
                  </label>
                ))}
              </div>
            )}
            {selection.error && <p role="alert" className="text-sm text-destructive">{selection.error}</p>}
            {selection.missing && <Button type="button" variant="outline" onClick={() => setSelectedIds(new Set(selection.selected.map(p => p.id)))}>Quitar los no disponibles</Button>}
            <p className="text-xs text-muted-foreground">Selección: {selectedIds.size}/{capacity} pallets.</p>
          </div>}
          <div className="flex flex-wrap gap-2 justify-end pt-2">
            <Button type="button" variant="outline" onClick={onClose}>Cancelar</Button>
            <Button type="submit" disabled={saving || (!shipment && Boolean(selection.error))}>{saving ? "Guardando…" : shipment ? "Guardar cambios" : "Crear carga"}</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function ShipmentPalletEditor({ shipment, pallets, onSaved }) {
  const [palletToRemove, setPalletToRemove] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const loadedIds = shipment.loaded_pallet_ids || [];
  const loaded = loadedIds.map(id => pallets.find(p => p.id === id) || { id, romaneo_number: "Pallet sin datos locales" });
  const available = pallets.filter(p => AVAILABLE_FOR_SHIPMENT.includes(p.status) && p.product_type === shipment.product_type && !p.location_id && !p.shipment_id && !p.held);

  async function changePallet(pallet, remove = false) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const result = remove
        ? await unloadPalletFromShipment(shipment.id, pallet.id)
        : (await loadPalletsIntoShipment(shipment, [pallet]))[0];
      if (result?.pending) toast.warning("Cambio guardado en este dispositivo; pendiente de sincronizar");
      else toast.success(remove ? "Pallet retirado de la carga" : "Pallet agregado a la carga");
      onSaved();
    } catch (e) {
      setError(e.message || "No se pudo modificar el pallet");
      setBusy(false);
    }
  }

  return <div className="border-t pt-3 space-y-2">
    <Label>Pallets cargados ({loaded.length}/{shipment.target_capacity || 21})</Label>
    <p className="text-xs text-muted-foreground">Los pallets se actualizan al agregarlos o retirarlos. Guardá los cambios en los datos de la carga por separado.</p>
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    {loaded.length === 0 && <p className="text-sm text-muted-foreground">Sin pallets cargados.</p>}
    <div className="max-h-40 overflow-y-auto divide-y border rounded-md">
      {loaded.map(p => <div key={p.id} className="flex items-center justify-between gap-2 p-2 text-sm">
        <span className="font-mono">{p.romaneo_number}</span>
        <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => setPalletToRemove(p)}>Retirar</Button>
      </div>)}
    </div>
    {palletToRemove && <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 space-y-2 text-sm">
      <p>¿Retirar el pallet {palletToRemove.romaneo_number} de la carga {shipment.load_number}?</p>
      <p>Volverá a estar disponible y se recalcularán el peso y los bultos.</p>
      <div className="flex flex-wrap gap-2 justify-end">
        <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => setPalletToRemove(null)}>Cancelar</Button>
        <Button type="button" size="sm" disabled={busy} onClick={() => changePallet(palletToRemove, true)}>{busy ? "Retirando…" : "Confirmar retiro"}</Button>
      </div>
    </div>}
    <Label>Pallets disponibles ({available.length})</Label>
    {available.length === 0 && <p className="text-sm text-muted-foreground">No hay pallets disponibles para este producto.</p>}
    <div className="max-h-40 overflow-y-auto divide-y border rounded-md">
      {available.map(p => <div key={p.id} className="flex items-center justify-between gap-2 p-2 text-sm">
        <span className="font-mono">{p.romaneo_number}</span>
        <Button type="button" size="sm" variant="outline" disabled={busy || loaded.length >= (shipment.target_capacity || 21)} onClick={() => changePallet(p)}>Agregar</Button>
      </div>)}
    </div>
  </div>;
}

function ShipmentDetail({ shipment, pallets, onClose, onEdit, onChanged }) {
  const { user } = useAuth();
  const readOnly = user?.role === 'consulta';
  const [error, setError] = useState("");
  const [palletToRemove, setPalletToRemove] = useState(null);
  const [removing, setRemoving] = useState(false);
  const [confirmReopen, setConfirmReopen] = useState(false);
  const [sending, setSending] = useState(false);
  const [reopening, setReopening] = useState(false);
  const [reopenOperationId] = useState(() => crypto.randomUUID());
  const [extra, setExtra] = useState({ container_number: "", remito: "", thermograph: "", seal: "" });

  useEffect(() => {
    setExtra({
      container_number: shipment.container_number || "",
      remito: shipment.remito || "",
      thermograph: shipment.thermograph || "",
      seal: shipment.seal || "",
    });
  }, [shipment.id]);

  async function saveExtra() {
    try {
      const saved = await base44.entities.Shipment.update(shipment.id, extra);
      if (saved.pendingStatus) toast.warning('Datos guardados; pendientes de sincronizar');
      onChanged();
    } catch (e) { setError(e.message); }
  }

  async function removePallet() {
    if (!palletToRemove || removing) return;
    setRemoving(true);
    setError("");
    try {
      const result = await unloadPalletFromShipment(shipment.id, palletToRemove.id);
      setPalletToRemove(null);
      if (result.pending) toast.warning("Retiro guardado en este dispositivo; pendiente de sincronizar");
      else toast.success("Pallet retirado de la carga");
      onChanged();
    } catch (e) { setError(e.message || "No se pudo retirar el pallet"); }
    finally { setRemoving(false); }
  }

  async function reopenShipment() {
    if (reopening) return;
    setReopening(true);
    setError("");
    try {
      const result = await reopenShipmentForCorrection(shipment.id, reopenOperationId);
      setConfirmReopen(false);
      toast[result.pending ? 'warning' : 'success'](result.pending ? 'Reapertura pendiente de sincronizar' : 'Carga reabierta. Ya podés corregir los pallets.');
      onChanged();
    } catch (e) { setError(e.message || "No se pudo reabrir la carga"); }
    finally { setReopening(false); }
  }

  async function closeShipment() {
    if (sending) return;
    setSending(true); setError("");
    try {
      const saved = await base44.entities.Shipment.update(shipment.id, { status: "enviado", ...extra });
      toast[saved.pendingStatus ? 'warning' : 'success'](saved.pendingStatus ? 'Salida guardada en este dispositivo; pendiente de confirmación al sincronizar' : 'Salida confirmada');
      onChanged();
    } catch (e) { setError(e.message); }
    finally { setSending(false); }
  }

  const loadedPallets = (shipment.loaded_pallet_ids || []).map(id => pallets.find(p => p.id === id)).filter(Boolean);
  const canChangePallets = !readOnly && !shipment.pendingDeparture && ["borrador", "reservado", "cargado"].includes(shipment.status);

  return (
    <Dialog open onOpenChange={onClose}>
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader><DialogTitle>Carga {shipment.load_number}</DialogTitle></DialogHeader>
          <CorrectionButton size="sm" variant="outline" disabled={Boolean(shipment.pendingDeparture)} className="self-start" onClick={onEdit}><Pencil className="w-4 h-4 mr-1" /> Editar carga</CorrectionButton>
          {shipment.pendingDeparture && <p role="status" className="text-sm text-amber-700">Salida guardada en este dispositivo, pendiente de sincronizar. La carga queda bloqueada hasta confirmar la salida.</p>}
          {shipment.pendingStatus && !shipment.pendingDeparture && <p role="status" className="text-sm text-amber-700">{shipment.pendingStatus === 'conflict' ? 'La carga requiere revisión.' : 'Cambios y totales locales pendientes de sincronizar.'}</p>}
          <PrintPackingList shipment={{ ...shipment, ...Object.fromEntries(Object.entries(extra).filter(entry => entry[1])) }} pallets={loadedPallets} />
        <div className="space-y-4">
          <div className="flex justify-center"><QRLabel code={shipment.shipment_code} title="Despacho" subtitle={shipment.load_number} /></div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-sm">
            <Info label="Cliente" value={shipment.client || "—"} />
            <Info label="Destino" value={shipment.destination || "—"} />
            <Info label="Producto" value={shipment.product_type === "fresco" ? "Fresco" : "Arilos"} />
            <Info label="Estado" value={shipment.status} />
            <Info label="Salida confirmada" value={shipment.dispatched_at ? fmtDate(shipment.dispatched_at) : "—"} />
            <Info label="Pallets cargados" value={`${loadedPallets.length}/${shipment.target_capacity || 21}`} />
            <Info label="Peso total" value={shipment.pendingTotalsUnavailable ? 'Pendiente de datos locales' : fmtKg(shipment.total_weight)} />
            <Info label="Bultos totales" value={shipment.pendingTotalsUnavailable ? 'Pendiente de datos locales' : fmtNum(shipment.total_packages)} />
          </div>

          {/* Datos de carga */}
          <div className="border-t pt-3 space-y-2">
            <h4 className="font-medium flex items-center gap-2"><ClipboardList className="w-4 h-4" /> Datos de carga</h4>
            <fieldset disabled={readOnly} className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <div className="space-y-1"><Label className="text-xs">Contenedor</Label><Input readOnly={!canCorrect(user?.role) && Boolean(shipment.container_number)} value={extra.container_number} onChange={e => setExtra(f => ({ ...f, container_number: e.target.value }))} /></div>
              <div className="space-y-1"><Label className="text-xs">Remito</Label><Input readOnly={!canCorrect(user?.role) && Boolean(shipment.remito)} value={extra.remito} onChange={e => setExtra(f => ({ ...f, remito: e.target.value }))} /></div>
              <div className="space-y-1"><Label className="text-xs">Termógrafo</Label><Input readOnly={!canCorrect(user?.role) && Boolean(shipment.thermograph)} value={extra.thermograph} onChange={e => setExtra(f => ({ ...f, thermograph: e.target.value }))} /></div>
              <div className="space-y-1"><Label className="text-xs">Precinto</Label><Input readOnly={!canCorrect(user?.role) && Boolean(shipment.seal)} value={extra.seal} onChange={e => setExtra(f => ({ ...f, seal: e.target.value }))} /></div>
            </fieldset>
            <CorrectionButton size="sm" variant="outline" onClick={saveExtra}>Guardar datos</CorrectionButton>
          </div>

          {/* Carga de pallets */}
          <div className="border-t pt-3 space-y-2">
            {canCorrect(user?.role) && shipment.status === "enviado" && <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 space-y-2 text-sm">
              <p>Esta carga está enviada. Reabrila para corregir los pallets y volvé a cerrarla al terminar.</p>
              {!confirmReopen ? (
                <Button type="button" size="sm" variant="outline" onClick={() => setConfirmReopen(true)}>Reabrir para corregir pallets</Button>
              ) : <div className="space-y-2">
                <p className="font-medium">¿Confirmás la reapertura de la carga {shipment.load_number}?</p>
                <div className="flex flex-wrap gap-2 justify-end">
                  <Button size="sm" variant="outline" disabled={reopening} onClick={() => setConfirmReopen(false)}>Cancelar</Button>
                  <Button size="sm" disabled={reopening} onClick={reopenShipment}>{reopening ? "Reabriendo…" : "Confirmar reapertura"}</Button>
                </div>
              </div>}
            </div>}
            <h4 className="font-medium flex items-center gap-2"><Package className="w-4 h-4" /> Pallets cargados ({loadedPallets.length})</h4>
            {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
            {loadedPallets.length === 0 ? (
              <p className="text-sm text-muted-foreground">Sin pallets cargados.</p>
            ) : (
              <div className="space-y-1 max-h-48 overflow-y-auto">
                {loadedPallets.map(p => (
                  <div key={p.id} className="flex flex-wrap items-center justify-between gap-2 text-sm border rounded p-2">
                    <span className="font-mono">{p.romaneo_number}</span>
                    <span className="ml-auto">{fmtKg(p.net_weight)} · {p.package_count || 0} bultos</span>
                    {canChangePallets && canCorrect(user?.role) && <Button type="button" size="sm" variant="outline" aria-label={`Retirar pallet ${p.romaneo_number}`} onClick={() => setPalletToRemove(p)}><Trash2 className="w-4 h-4 mr-1" /> Retirar</Button>}
                  </div>
                ))}
              </div>
            )}
            {palletToRemove && <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 space-y-2 text-sm" role="group" aria-label="Confirmar retiro de pallet">
              <p className="font-medium">¿Retirar el pallet {palletToRemove.romaneo_number} de la carga {shipment.load_number}?</p>
              <p>Volverá a estar disponible para despacho. Se recalcularán el peso y los bultos, y el movimiento quedará registrado.</p>
              <div className="flex flex-wrap gap-2 justify-end">
                <Button size="sm" variant="outline" disabled={removing} onClick={() => setPalletToRemove(null)}>Cancelar</Button>
                <Button size="sm" disabled={removing} onClick={removePallet}>{removing ? "Retirando…" : "Confirmar retiro"}</Button>
              </div>
            </div>}
          </div>

          {canChangePallets && loadedPallets.length > 0 && (
            <Button disabled={sending} onClick={closeShipment} className="w-full"><CheckCircle2 className="w-4 h-4 mr-2" /> {sending ? "Confirmando salida…" : "Confirmar salida del transporte"}</Button>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

function Info({ label, value }) {
  return <div className="min-w-0 flex justify-between gap-3 border-b pb-1"><span className="text-muted-foreground">{label}</span><span className="min-w-0 break-words font-medium text-right">{value}</span></div>;
}
