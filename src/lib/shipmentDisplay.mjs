// "despachado" on a pallet means loaded. Only the shipment confirms departure.
export function palletStage(pallet, shipments) {
  if (pallet.status !== 'despachado') return pallet.status;
  const shipment = shipments?.find(s => s.id === pallet.shipment_id);
  if (shipment) {
    return shipment.status === 'enviado' && !shipment.pendingDeparture ? 'enviado' : 'cargado';
  }
  if (pallet.pendingStatus) return 'cargado';
  if (typeof pallet.departure_confirmed !== 'boolean') return 'sin_confirmar';
  return pallet.departure_confirmed ? 'enviado' : 'cargado';
}

export function validateSelection(available, ids, capacity) {
  const selected = available.filter(p => ids.has(p.id));
  const missing = selected.length !== ids.size;
  const error = missing ? 'Cambió la disponibilidad de los pallets. Revisá la selección.'
    : ids.size > capacity ? `Seleccionaste ${ids.size} pallets para ${capacity} lugares. Quitá ${ids.size - capacity} o aumentá la capacidad.`
    : '';
  return { selected, error, missing };
}
