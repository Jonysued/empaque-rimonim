import React, { useEffect, useState } from 'react';
import { useAuth } from '@/lib/AuthContext';
import { canCorrect } from '@/lib/permissions';
import { submitOperation } from '@/lib/operationQueue';
import { loadCatalog } from '@/lib/catalogs';
import { fmtDate } from '@/lib/qr';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { ShieldAlert, ShieldCheck } from 'lucide-react';
import { toast } from 'sonner';

export function qualityHoldOperation(entity, id, action, reason = '', notes = '', operationId = crypto.randomUUID()) {
  return submitOperation('quality_hold_command',
    { p_entity: entity, p_id: id, p_action: action, p_reason: reason || null, p_notes: notes || null },
    `quality:${entity}:${id}`, operationId);
}

// Shows the current hold and lets Administrador / Supervisor retain or release it.
export default function QualityHold({ entity, record, onSaved }) {
  const { user } = useAuth();
  const [open, setOpen] = useState(false);
  const [reasons, setReasons] = useState([]);
  const [reason, setReason] = useState('');
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [operationId, setOperationId] = useState(() => crypto.randomUUID());
  const manager = canCorrect(user?.role);
  const held = Boolean(record.held);
  const closed = entity === 'ReceiptLot' ? ['volcado', 'anulado'].includes(record.status)
    : record.status === 'despachado' || Boolean(record.shipment_id);
  useEffect(() => {
    if (!open || held) return;
    loadCatalog('causa_retencion').then(setReasons).catch(e => setError(e.message || 'No se pudieron cargar las causas'));
  }, [open, held]);

  async function run(action) {
    if (busy) return;
    setError('');
    if (action === 'hold' && !reason) return setError('Elegí la causa de la retención.');
    setBusy(true);
    try {
      const result = await qualityHoldOperation(entity, record.id, action, reason, notes.trim(), operationId);
      toast[result.pending ? 'warning' : 'success'](result.pending
        ? 'Guardado en este dispositivo; la retención se aplica al sincronizar'
        : action === 'hold' ? 'Retenido por calidad. No puede avanzar hasta liberarlo.' : 'Liberado por calidad.');
      setOpen(false); setReason(''); setNotes(''); setOperationId(crypto.randomUUID());
      await onSaved?.();
    } catch (e) { setError(e.message || 'No se pudo registrar'); setOperationId(crypto.randomUUID()); }
    finally { setBusy(false); }
  }

  if (!held && (!manager || closed)) return null;
  return <div className={`rounded-lg border p-3 text-sm space-y-2 ${held ? 'border-red-300 bg-red-50' : ''}`}>
    {held ? <>
      <p className="font-medium text-red-800 flex items-center gap-2"><ShieldAlert className="w-4 h-4" /> Retenido por calidad</p>
      <p>Causa: <b>{record.hold_reason || 'Sin causa registrada'}</b>{record.held_at ? ` · desde ${fmtDate(record.held_at)}` : ''}</p>
      {record.hold_notes && <p className="text-muted-foreground">{record.hold_notes}</p>}
      {manager && <Button type="button" variant="outline" disabled={busy} onClick={() => run('release')}><ShieldCheck className="w-4 h-4 mr-2" />{busy ? 'Liberando…' : 'Liberar'}</Button>}
    </> : !open ? <Button type="button" variant="outline" className="text-red-700" onClick={() => setOpen(true)}><ShieldAlert className="w-4 h-4 mr-2" /> Retener por calidad</Button> : <>
      <p className="font-medium">Retener por calidad</p>
      <p className="text-xs text-muted-foreground">{entity === 'ReceiptLot' ? 'El lote no podrá recibirse en playa ni volcarse hasta liberarlo.' : 'El pallet no podrá moverse en frío ni cargarse en un despacho hasta liberarlo.'}</p>
      <div className="space-y-1"><Label htmlFor={`hold-reason-${record.id}`}>Causa *</Label>
        <select id={`hold-reason-${record.id}`} className="flex h-11 w-full rounded-md border bg-background px-3 text-sm" value={reason} disabled={busy} onChange={e => setReason(e.target.value)}>
          <option value="">Seleccionar causa</option>{reasons.map(item => <option key={item.id} value={item.label}>{item.label}</option>)}
        </select>
        {!reasons.length && <p className="text-xs text-muted-foreground">Cargá causas en Catálogos → Causas de retención.</p>}
      </div>
      <div className="space-y-1"><Label htmlFor={`hold-notes-${record.id}`}>Observaciones</Label><Textarea id={`hold-notes-${record.id}`} rows={2} maxLength={1000} disabled={busy} value={notes} onChange={e => setNotes(e.target.value)} /></div>
      <div className="flex gap-2"><Button type="button" variant="outline" disabled={busy} onClick={() => { setOpen(false); setError(''); }}>Cancelar</Button>
        <Button type="button" variant="destructive" disabled={busy} onClick={() => run('hold')}>{busy ? 'Guardando…' : 'Confirmar retención'}</Button></div>
    </>}
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
  </div>;
}
