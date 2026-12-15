-- A registration that changes nothing writes nothing and takes no lock.
--
-- Every launch and foreground registered, taking the global allocator lock and
-- writing the installation row whether or not anything differed. A call whose
-- installation row already holds the same capability, account, auth session,
-- token, key, project, bundle, permission and opt-in, active, with its
-- preferences row present, now returns the current binding before the lock,
-- from a plain read: no row lock and no write. Anything that differs, a token
-- held by another installation included, takes the locked path as before.
--
-- Patched in place over the live definition.

do $register$
declare
  _fn constant regprocedure :=
    'app_public.notification_register(uuid,text,text,text,text,uuid,text,boolean,boolean,integer)'::regprocedure;
  _definition text := pg_get_functiondef(_fn);
  _anchor constant text := E'  -- Registration is rare; one allocator lock avoids cross-token swap deadlocks.\n';
begin
  if (length(_definition) - length(replace(_definition, _anchor, ''))) <> length(_anchor) then
    raise exception 'notification_register: allocator lock anchor not found exactly once';
  end if;
  execute replace(_definition, _anchor,
    E'  -- Nothing differs: answer from the row as it stands, with no lock and no write.\n'
    || E'  select i.binding_id into b from notification_installations i\n'
    || E'    where i.id=p_installation_id and i.capability_hash=h and i.user_id=u and i.auth_session_id=sid\n'
    || E'      and i.token=p_token and i.encryption_key=p_encryption_key and i.environment=c.environment\n'
    || E'      and i.project_id=c.project_id and i.bundle_id=c.bundle_id and i.permission=p_permission\n'
    || E'      and i.opted_in=p_opted_in and i.active\n'
    || E'      and exists(select 1 from notification_preferences np where np.user_id=u);\n'
    || E'  if found then\n'
    || E'    return jsonb_build_object(''binding_id'',b,''permission'',p_permission,''opted_in'',p_opted_in,''payload_version'',1);\n'
    || E'  end if;\n'
    || _anchor);
end
$register$;
