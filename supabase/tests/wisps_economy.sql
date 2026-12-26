-- Rollback-only integration test. No member balance, vote, ledger, Wisp or
-- prize-pool state persists after this test.
begin;
do $$
declare
  voter uuid; owner_id uuid; a uuid:=gen_random_uuid(); b uuid:=gen_random_uuid();
  c uuid:=gen_random_uuid(); d uuid:=gen_random_uuid(); r jsonb;
  pool_start numeric; pool_before numeric; bal_before numeric; blocked boolean;
begin
  select v.id,p.id into voter,owner_id from public.profiles v cross join public.profiles p
    where v.id<>p.id and v.is_member and p.is_member
      and not exists(select 1 from public.vote_events e where e.voter_id=v.id and e.target_user_id=p.id
        and e.created_at>now()-interval '24 hours' and abs(e.new_value)>=50 and e.source_type in ('post','profile','wisp'))
      and not exists(select 1 from public.profile_votes x where x.voter_id=v.id and x.target_id=p.id and x.value=50)
    limit 1;
  if voter is null then raise exception 'No suitable test member pair'; end if;
  perform set_config('request.jwt.claim.sub',voter::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',voter,'role','authenticated')::text,true);

  -- Explicit baselines are test-only and rolled back.
  update public.profiles set aura=250 where id=voter;
  update public.profiles set aura=990 where id=owner_id;
  select amount into pool_start from public.tax_bucket where id=1;
  insert into public.wisps(id,user_id,storage_path,duration_ms,file_bytes,content_type,state,starred_at)
    values(a,owner_id,'test/'||a||'.mp4',1000,1000,'video/mp4','ready',now()),
      (b,owner_id,'test/'||b||'.mp4',1000,1000,'video/mp4','ready',now()),
      (c,owner_id,'test/'||c||'.mp4',1000,1000,'video/mp4','ready',null),
      (d,owner_id,'test/'||d||'.mp4',1000,1000,'video/mp4','ready',null);
  update public.wisps set expires_at=now()-interval '1 minute' where id=d;

  r:=public.cast_wisp_vote(a,50);
  if (r->>'ok')::boolean is not true or (r->>'wisp_aura')::numeric<>50 or
     (select aura from public.profiles where id=voter)<>245 or
     (select aura from public.profiles where id=owner_id)<>1030 or
     (select amount from public.tax_bucket where id=1)<>pool_start+10 then
    raise exception 'FAIL vote cost, 1000+ redistribution or score: %',r;
  end if;
  r:=public.cast_wisp_vote(a,50);
  if (r->>'unchanged')::boolean is not true or (select aura from public.profiles where id=voter)<>245 then raise exception 'FAIL idempotence'; end if;
  r:=public.cast_wisp_vote(a,25);
  if (r->>'wisp_aura')::numeric<>25 or (select aura from public.profiles where id=voter)<>247 or
     (select aura from public.profiles where id=owner_id)<>1005 then raise exception 'FAIL changed vote/refund'; end if;

  update public.profiles set aura=-100 where id=owner_id;
  select amount into pool_before from public.tax_bucket where id=1;
  r:=public.cast_wisp_vote(b,20);
  if (r->>'tax')::numeric<>5 or (select aura from public.profiles where id=owner_id)<>-85 or
     (select aura from public.profiles where id=voter)<>245 or (select amount from public.tax_bucket where id=1)<>pool_before+5
    then raise exception 'FAIL clown tax: %',r; end if;
  r:=public.cast_wisp_vote(c,-10);
  if (r->>'wisp_aura')::numeric<>-10 or (select aura from public.profiles where id=voter)<>245 or
     (select aura from public.profiles where id=owner_id)<>-95 then raise exception 'FAIL negative vote'; end if;

  -- One real +50 Wisp event, one synthetic normal post event: a third
  -- large Wisp/profile vote must hit the same rolling limit.
  insert into public.vote_events(voter_id,target_user_id,source_type,old_value,new_value,delta)
    values(voter,owner_id,'post',0,50,50);
  r:=public.cast_wisp_vote(c,50);
  if r->>'reason'<>'anti_glaze' or (select aura from public.profiles where id=voter)<>195 or
     (select value from public.wisp_votes where wisp_id=c and voter_id=voter)<>-10 then raise exception 'FAIL cross-type Wisp anti-glaze'; end if;
  r:=public.cast_profile_vote(owner_id,50);
  if r->>'reason'<>'anti_glaze' or (select aura from public.profiles where id=voter)<>145 then raise exception 'FAIL Wisp counted by profile anti-glaze'; end if;

  update public.wisp_votes set created_at=now()-interval '25 hours' where wisp_id=a and voter_id=voter;
  update public.wisps set expires_at=now()-interval '1 hour' where id=a;
  blocked:=false;
  begin perform public.cast_wisp_vote(a,10); exception when others then if sqlerrm like '%permanent after 24 hours%' then blocked:=true; else raise; end if; end;
  if not blocked then raise exception 'FAIL vote permanence'; end if;
  blocked:=false;
  begin perform public.cast_wisp_vote(d,5); exception when others then if sqlerrm like '%no longer available%' then blocked:=true; else raise; end if; end;
  if not blocked then raise exception 'FAIL expired Wisp'; end if;

  perform set_config('request.jwt.claim.sub',owner_id::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',owner_id,'role','authenticated')::text,true);
  blocked:=false;
  begin perform public.cast_wisp_vote(a,5); exception when others then if sqlerrm like '%own Wisp%' then blocked:=true; else raise; end if; end;
  if not blocked then raise exception 'FAIL self vote'; end if;
  select aura into bal_before from public.profiles where id=owner_id;
  delete from public.wisps where id=a;
  if exists(select 1 from public.wisp_votes where wisp_id=a) or
     not exists(select 1 from public.vote_events where wisp_id=a and source_type='wisp') or
     (select aura from public.profiles where id=owner_id)<>bal_before then raise exception 'FAIL expiry/deletion permanence'; end if;
end $$;
rollback;
select 'PASS: cost, refund, redistribution, clown tax, negative vote, idempotence, cross-feature anti-glaze, locked votes, self vote, expiry, durable ledger' as result;
