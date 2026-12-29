alter table public.configuracion_negocio add column logo_path text;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('pos-logos', 'pos-logos', true, 2097152, array['image/jpeg','image/png','image/webp'])
on conflict (id) do update set public = true, file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "POS business logos upload" on storage.objects;
create policy "POS business logos upload" on storage.objects for insert to authenticated
  with check (bucket_id = 'pos-logos' and exists (
    select 1 from public.miembros m
    where m.negocio_id::text = split_part(name, '/', 1)
      and m.usuario_id = (select auth.uid()) and m.rol in ('dueno','admin')
  ));

drop policy if exists "POS business logos delete" on storage.objects;
create policy "POS business logos delete" on storage.objects for delete to authenticated
  using (bucket_id = 'pos-logos' and exists (
    select 1 from public.miembros m
    where m.negocio_id::text = split_part(name, '/', 1)
      and m.usuario_id = (select auth.uid()) and m.rol in ('dueno','admin')
  ));

create function public.obtener_logo_negocio(p_negocio uuid)
returns text language plpgsql stable security definer set search_path = '' as $$
declare resultado text;
begin
  if not privado.es_miembro(p_negocio) then raise exception 'Sin permiso'; end if;
  select c.logo_path into resultado from public.configuracion_negocio c where c.negocio_id = p_negocio;
  return resultado;
end $$;

create function public.guardar_logo_negocio(p_negocio uuid, p_logo_path text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not privado.es_miembro(p_negocio, array['dueno','admin']) then raise exception 'Sin permiso'; end if;
  if p_logo_path is not null and (
      p_logo_path not like (p_negocio::text || '/%')
      or not exists (select 1 from storage.objects o
        where o.bucket_id = 'pos-logos' and o.name = p_logo_path)
    ) then
    raise exception 'La imagen no pertenece a este negocio o no se pudo encontrar';
  end if;
  update public.configuracion_negocio set logo_path = p_logo_path where negocio_id = p_negocio;
end $$;

revoke execute on all functions in schema public from public, anon;
grant execute on function public.obtener_logo_negocio(uuid),
  public.guardar_logo_negocio(uuid,text) to authenticated;
