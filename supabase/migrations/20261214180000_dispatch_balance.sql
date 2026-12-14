-- Reveal only the confirmed departure flag to Production. Keep station permissions.
create or replace function public.production_balance_inputs() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare company uuid:=empaque_private.current_company(); role_name text:=empaque_private.my_role();
begin
 if auth.uid() is null or company is null or coalesce(role_name,'') not in ('admin','supervisor','consulta','produccion') then
  raise exception 'Balance de producción no autorizado' using errcode='42501';
 end if;
 return jsonb_build_object('as_of',now(),
  'lots',coalesce((select jsonb_agg(jsonb_build_object('id',r.id,'lot_code',r.data->>'lot_code','producer',r.data->>'producer',
    'variety',r.data->>'variety','status',r.data->>'status','held',coalesce((r.data->>'held')::boolean,false)))
    from public.records r where r.entity='ReceiptLot' and r.company_id=company),'[]'::jsonb),
  'dumps',coalesce((select jsonb_agg(jsonb_build_object('id',r.id,'receipt_lot_id',r.data->>'receipt_lot_id',
    'net_weight',r.data->'net_weight','producer',r.data->>'producer','variety',r.data->>'variety','dump_date',r.data->>'dump_date','created_date',r.created_date,'status',r.data->>'status'))
    from public.records r where r.entity='DumpingEvent' and r.company_id=company),'[]'::jsonb),
  'pallets',coalesce((select jsonb_agg(empaque_private.station_data(role_name,'Pallet',r.data)||jsonb_build_object('id',r.id,'created_date',r.created_date,
    'departure_confirmed',exists(select 1 from public.records s where s.company_id=company and s.entity='Shipment'
      and s.id=r.data->>'shipment_id' and s.data->>'status'='enviado' and (s.data->'loaded_pallet_ids') ? r.id)))
    from public.records r where r.entity='Pallet' and r.company_id=company),'[]'::jsonb),
  'rates',coalesce((select jsonb_agg(jsonb_build_object('id',d.id,'effective_date',d.effective_date,'discard_percent',d.discard_percent,'created_at',d.created_at))
    from public.production_discard_rates d where d.company_id=company),'[]'::jsonb));
end $$;

-- Replay FIFO in grams. Unfilled demand never consumes future dumps.
-- Applies to online edits and offline replay, without changing historical records.
create function empaque_private.check_dispatch_balance() returns trigger
language plpgsql security definer set search_path='' as $$
declare
  ids text[]; ev record; prev_group text[]; available numeric; missing_rate boolean;
begin
  if new.company_id is distinct from empaque_private.current_company() then
    raise exception 'Empresa incorrecta';
  end if;
  ids:=array(select jsonb_array_elements_text(new.data->'loaded_pallet_ids'));
  if coalesce(cardinality(ids),0)=0 then raise exception 'La carga debe tener pallets'; end if;
  for ev in
    with pallets as (
      select r.id, date_trunc('milliseconds',r.created_date) at_time,
        array[upper(trim(r.data->>'producer')),upper(trim(r.data->>'variety'))] grp,
        round((r.data->>'net_weight')::numeric*1000) grams
      from public.records r where company_id=new.company_id and entity='Pallet'
        and coalesce(data->>'status','') not in ('anulado','cancelado')
    ), targets as (select distinct grp from pallets where id=any(ids)),
    dumps as (
      select d.id,date_trunc('milliseconds',coalesce(nullif(d.data->>'dump_date','')::timestamptz,d.created_date)) at_time,
       array[upper(trim(coalesce(nullif(d.data->>'producer',''),l.data->>'producer'))),
             upper(trim(coalesce(nullif(d.data->>'variety',''),l.data->>'variety')))] grp,
       round((d.data->>'net_weight')::numeric*1000) grams
      from public.records d join public.records l on l.company_id=d.company_id and l.entity='ReceiptLot' and l.id=d.data->>'receipt_lot_id'
      where d.company_id=new.company_id and d.entity='DumpingEvent'
       and coalesce(d.data->>'status','') not in ('anulado','cancelado')
       and coalesce(l.data->>'status','') not in ('anulado','cancelado')
    )
    select * from (
      select p.*,1 kind,null::numeric rate from pallets p join targets using(grp)
      union all
      select d.*,0 kind,(select discard_percent from public.production_discard_rates
        where company_id=new.company_id and effective_date <= (d.at_time at time zone 'America/Argentina/San_Juan')::date
        order by effective_date desc,created_at desc,id desc limit 1)
      from dumps d join targets using(grp) where d.grams>0
    ) events order by grp,at_time,kind,id collate "C"
  loop
    if prev_group is distinct from ev.grp then
      available:=0; missing_rate:=false; prev_group:=ev.grp;
    end if;
    if ev.kind=0 then
      if ev.rate is null then missing_rate:=true;
      else available:=available+floor(ev.grams*(100-ev.rate)/100); end if;
    else
      if ev.id=any(ids) then
        if coalesce(ev.grp[1],'')='' or coalesce(ev.grp[2],'')='' or coalesce(ev.grams,0)<=0 then
          raise exception 'Salida bloqueada. Revisá productor, variedad y peso del pallet %',ev.id;
        end if;
        if available<ev.grams then
          if missing_rate then raise exception 'Salida bloqueada. Configurá el descarte vigente al día del vuelco en Producción.'; end if;
          raise exception 'Salida bloqueada. Faltan % kg de origen para el pallet %. Revisá los vuelcos en Producción.',(ev.grams-available)/1000,ev.id;
        end if;
        ids:=array_remove(ids,ev.id);
      end if;
      available:=greatest(0,available-greatest(0,ev.grams));
    end if;
  end loop;
  if cardinality(ids)>0 then raise exception 'Salida bloqueada. Revisá los pallets de la carga.'; end if;
  return new;
end $$;
revoke all on function empaque_private.check_dispatch_balance() from public,anon,authenticated;
create trigger verify_dispatch_balance before update on public.records for each row
when (new.entity='Shipment' and new.data->>'status'='enviado' and old.data->>'status' is distinct from 'enviado')
execute function empaque_private.check_dispatch_balance();
