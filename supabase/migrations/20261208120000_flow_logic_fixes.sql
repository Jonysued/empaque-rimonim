-- Correcciones de lógica del flujo (revisión dic-2026):
-- 1) El origen FIFO de los pallets usa productor/variedad de cada vuelco (BIN),
--    no el texto concatenado de un lote con productores mezclados.
-- 2) Las operaciones guardan la hora real en que ocurrieron (hora del dispositivo
--    enviada por la cola offline), acotada a los últimos 7 días y nunca futura.
-- 3) Retener / liberar lotes y pallets por calidad con causa y registro.
-- Las funciones existentes se corrigen en su lugar, verificando cada reemplazo.

-- ---------------------------------------------------------------------------
-- Hora del evento
-- ---------------------------------------------------------------------------
create or replace function empaque_private.event_time(p_after timestamptz default null, p_claimed timestamptz default null)
returns timestamptz language plpgsql stable set search_path='' as $$
declare v_claimed timestamptz:=p_claimed; v_raw text;
begin
  if v_claimed is null then
    v_raw:=nullif(nullif(current_setting('request.headers',true),'')::json->>'x-empaco-occurred-at','');
    if v_raw is not null then
      begin v_claimed:=v_raw::timestamptz; exception when others then v_claimed:=null; end;
    end if;
  end if;
  -- Nunca en el futuro ni más de 7 días atrás; nunca antes de la etapa anterior.
  return least(now(), greatest(coalesce(v_claimed, now()), now() - interval '7 days', coalesce(p_after, '-infinity'::timestamptz)));
end $$;
revoke all on function empaque_private.event_time(timestamptz,timestamptz) from public,anon;
grant execute on function empaque_private.event_time(timestamptz,timestamptz) to authenticated, empaco_station_executor;

-- Reemplazo verificado dentro de la definición vigente de una función.
create or replace function empaque_private.tmp_patch_function(p_fn regprocedure, p_old text, p_new text, p_expected integer)
returns void language plpgsql set search_path='' as $$
declare v_def text:=pg_get_functiondef(p_fn); v_count integer;
begin
  v_count:=(length(v_def)-length(replace(v_def,p_old,'')))/length(p_old);
  if v_count<>p_expected then
    raise exception 'Parche de % : se esperaban % coincidencias de [%] y hay %',p_fn,p_expected,p_old,v_count;
  end if;
  execute replace(v_def,p_old,p_new);
end $$;

do $$
declare
  v_harvest regprocedure:='empaque_private.station_impl_harvest_bin_operation(uuid,text,jsonb)';
  v_field regprocedure:='empaque_private.station_impl_field_lot_operation(uuid,text,text,jsonb,text,numeric,numeric)';
  v_dump regprocedure:='empaque_private.station_impl_dump_bin_by_qr(uuid,text,text,text,text,timestamptz)';
  v_cycle regprocedure:='empaque_private.station_impl_change_cooling_cycle(uuid,text,text)';
  v_cold regprocedure:='empaque_private.station_impl_cold_storage_command(uuid,text,jsonb)';
  v_departure regprocedure:='public.record_shipment_departure()';
  v_balance regprocedure:='public.production_balance_inputs()';
begin
  -- Cosecha
  perform empaque_private.tmp_patch_function(v_harvest,$x$'scanned_at',now()$x$,$x$'scanned_at',empaque_private.event_time()$x$,1);
  -- Consolidado, pesado y playa (cada etapa no puede quedar antes de la anterior)
  perform empaque_private.tmp_patch_function(v_field,$x$'field_created_at',now()$x$,$x$'field_created_at',empaque_private.event_time()$x$,1);
  perform empaque_private.tmp_patch_function(v_field,$x$'scanned_at',now()$x$,$x$'scanned_at',empaque_private.event_time()$x$,1);
  perform empaque_private.tmp_patch_function(v_field,$x$'field_closed_at',now()$x$,
    $x$'field_closed_at',empaque_private.event_time((v_lot.data->>'field_created_at')::timestamptz)$x$,1);
  perform empaque_private.tmp_patch_function(v_field,$x$'weighed_at',now()$x$,
    $x$'weighed_at',empaque_private.event_time((v_lot.data->>'field_closed_at')::timestamptz)$x$,1);
  perform empaque_private.tmp_patch_function(v_field,$x$'yard_received_at',now()$x$,
    $x$'yard_received_at',empaque_private.event_time((v_lot.data->>'weighed_at')::timestamptz)$x$,2);
  perform empaque_private.tmp_patch_function(v_field,$x$'receipt_date',now()$x$,
    $x$'receipt_date',empaque_private.event_time((v_lot.data->>'weighed_at')::timestamptz)$x$,1);
  -- Vuelco: ya enviaba la hora del escaneo; ahora se acota igual que el resto
  perform empaque_private.tmp_patch_function(v_dump,$x$v_time timestamptz:=coalesce(p_scanned_at,now());$x$,
    $x$v_time timestamptz:=empaque_private.event_time(null,p_scanned_at);$x$,1);
  -- Prefrío y cámaras
  perform empaque_private.tmp_patch_function(v_cycle,$x$v_now timestamptz:=now();$x$,$x$v_now timestamptz:=empaque_private.event_time();$x$,1);
  perform empaque_private.tmp_patch_function(v_cold,$x$v_now timestamptz:=now();$x$,$x$v_now timestamptz:=empaque_private.event_time();$x$,1);
  -- Salida del despacho
  perform empaque_private.tmp_patch_function(v_departure,$x$'dispatched_at',now()$x$,$x$'dispatched_at',empaque_private.event_time()$x$,1);
  perform empaque_private.tmp_patch_function(v_departure,$x$'occurred_at',now()$x$,$x$'occurred_at',empaque_private.event_time()$x$,1);
  -- Balance: cada vuelco informa su propio productor y variedad (los del BIN)
  perform empaque_private.tmp_patch_function(v_balance,
    $x$'net_weight',r.data->'net_weight','dump_date',r.data->>'dump_date'$x$,
    $x$'net_weight',r.data->'net_weight','producer',r.data->>'producer','variety',r.data->>'variety','dump_date',r.data->>'dump_date'$x$,1);
end $$;

drop function empaque_private.tmp_patch_function(regprocedure,text,text,integer);

-- ---------------------------------------------------------------------------
-- Retención por calidad
-- ---------------------------------------------------------------------------
create or replace function public.quality_hold_command(
  p_operation_id uuid, p_entity text, p_id text, p_action text, p_reason text default null, p_notes text default null
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  v_role text:=empaque_private.my_role(); v_company uuid:=empaque_private.current_company();
  v_record public.records; v_previous public.records; v_held boolean; v_at timestamptz; v_event jsonb;
  v_reason text:=nullif(trim(coalesce(p_reason,'')),''); v_notes text:=nullif(trim(coalesce(p_notes,'')),'');
begin
  if auth.uid() is null or v_company is null or coalesce(v_role,'') not in ('admin','supervisor') then
    raise exception 'Solo Administrador o Supervisor pueden retener o liberar por calidad' using errcode='42501';
  end if;
  if p_operation_id is null or nullif(trim(coalesce(p_id,'')),'') is null then raise exception 'Falta el identificador'; end if;
  if p_entity not in ('ReceiptLot','Pallet') then raise exception 'Solo se pueden retener lotes o pallets'; end if;
  if p_action not in ('hold','release') then raise exception 'Acción de calidad inválida'; end if;
  if p_action='hold' and v_reason is null then raise exception 'Indicá la causa de la retención'; end if;
  if length(coalesce(v_reason,''))>120 or length(coalesce(v_notes,''))>1000 then raise exception 'Causa o nota demasiado largas'; end if;

  perform pg_advisory_xact_lock(hashtextextended('quality:'||p_entity||':'||p_id,0));
  select * into v_previous from public.records where entity='QualityHold' and id=p_operation_id::text;
  if found then
    if v_previous.data->>'record_id'<>p_id or v_previous.data->>'action'<>p_action then
      raise exception 'El identificador de operación ya se utilizó con otros datos';
    end if;
    select * into v_record from public.records where entity=p_entity and id=p_id and company_id=v_company;
    return jsonb_build_object('already_applied',true,'record',v_record.data||jsonb_build_object('id',v_record.id));
  end if;

  select * into v_record from public.records where entity=p_entity and id=p_id and company_id=v_company for update;
  if not found then raise exception 'Registro no encontrado'; end if;
  v_held:=coalesce((v_record.data->>'held')::boolean,false);
  if p_action='hold' then
    if v_held then raise exception 'Ya está retenido por calidad'; end if;
    if p_entity='ReceiptLot' and coalesce(v_record.data->>'status','') in ('volcado','anulado') then
      raise exception 'El lote ya fue volcado completo; retené los pallets que salieron de él';
    end if;
    if p_entity='Pallet' then
      if coalesce(v_record.data->>'status','') in ('despachado','anulado') then raise exception 'El pallet ya fue despachado'; end if;
      if nullif(v_record.data->>'shipment_id','') is not null then
        raise exception 'El pallet está asignado a una carga; retiralo de la carga antes de retenerlo';
      end if;
    end if;
  elsif not v_held then
    raise exception 'No está retenido';
  end if;

  v_at:=empaque_private.event_time();
  v_event:=jsonb_build_object('id',p_operation_id,'action',p_action,'reason',v_reason,'notes',v_notes,'at',v_at,'by',auth.uid());
  -- Contexto requerido por las protecciones de lotes de campo (solo cambian datos de calidad).
  perform set_config('rimonim.field_lot_id',case when p_entity='ReceiptLot' then p_id else '' end,true);
  update public.records set data=data||jsonb_build_object(
      'held',p_action='hold',
      'hold_reason',case when p_action='hold' then v_reason else data->>'hold_reason' end,
      'hold_notes',case when p_action='hold' then v_notes else data->>'hold_notes' end,
      'held_at',case when p_action='hold' then to_jsonb(v_at) else data->'held_at' end,
      'held_by',case when p_action='hold' then to_jsonb(auth.uid()) else data->'held_by' end,
      'released_at',case when p_action='release' then to_jsonb(v_at) else 'null'::jsonb end,
      'released_by',case when p_action='release' then to_jsonb(auth.uid()) else 'null'::jsonb end,
      'hold_history',coalesce(data->'hold_history','[]'::jsonb)||jsonb_build_array(v_event)),
    updated_date=now()
    where entity=p_entity and id=p_id and company_id=v_company returning * into v_record;
  perform set_config('rimonim.field_lot_id','',true);
  insert into public.records(entity,id,data,company_id) values('QualityHold',p_operation_id::text,
    v_event||jsonb_build_object('entity',p_entity,'record_id',p_id,
      'code',coalesce(v_record.data->>'lot_code',v_record.data->>'romaneo_number',v_record.data->>'pallet_code')),v_company);
  return jsonb_build_object('already_applied',false,'record',v_record.data||jsonb_build_object('id',v_record.id));
end $$;
revoke all on function public.quality_hold_command(uuid,text,text,text,text,text) from public,anon;
grant execute on function public.quality_hold_command(uuid,text,text,text,text,text) to authenticated;
