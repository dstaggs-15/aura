-- Set the initial balance for new invited members, preserving the active invite hash.
do $migration$
declare
  v_definition text := pg_get_functiondef('public.claim_aura_membership(text,text)'::regprocedure);
  v_old constant text := 'values(v_uid,v_username,100,100,0,true);';
  v_new constant text := 'values(v_uid,v_username,250,250,0,true);';
begin
  if strpos(v_definition,v_old) = 0 then
    raise exception 'Unexpected membership signup function; review before changing the initial award';
  end if;
  execute replace(v_definition,v_old,v_new);
end
$migration$;
