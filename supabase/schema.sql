-- Flair IA — module I : jeu 100 % VIRTUEL entre amis (Supabase, offre gratuite).
-- À coller dans Supabase > SQL Editor > New query > Run. Activer aussi : Authentication > Providers > Anonymous sign-ins.
-- Toutes les règles du jeu sont vérifiées ICI (côté serveur) : impossible de tricher depuis l'app.
-- Aucun argent réel, aucun lot. Pseudonymes uniquement. Suppression du compte = données effacées ou anonymisées.

create table if not exists public.matches (
  id bigint primary key, competition text, home text, away text, kickoff timestamptz not null,
  status text, fthg int, ftag int, odds_h numeric, odds_d numeric, odds_a numeric, odds_at timestamptz, ai_pick text,
  updated_at timestamptz default now()
);
create table if not exists public.players (
  user_id uuid primary key references auth.users(id) on delete cascade,
  pseudo text check (char_length(pseudo) between 1 and 20),
  season text not null, balance int not null default 3000,
  pause_until timestamptz, daily_limit int not null default 10 check (daily_limit between 1 and 50),
  trophies text[] not null default '{}', created_at timestamptz default now()
);
create table if not exists public.groups (
  id uuid primary key default gen_random_uuid(), name text not null check (char_length(name) between 1 and 40),
  code text unique not null default substr(md5(random()::text), 1, 8), created_by uuid, created_at timestamptz default now()
);
create table if not exists public.members (
  group_id uuid references public.groups(id) on delete cascade, user_id uuid references auth.users(id) on delete cascade,
  role text not null default 'membre' check (role in ('admin', 'membre')), joined_at timestamptz default now(),
  primary key (group_id, user_id)
);
create table if not exists public.bets (
  id bigserial primary key, user_id uuid references auth.users(id) on delete set null, season text not null,
  match_id bigint references public.matches(id), selection text not null check (selection in ('H','D','A')),
  stake int not null check (stake >= 10), odds numeric not null, odds_at timestamptz not null,
  placed_at timestamptz not null default now(), status text not null default 'en cours',
  payout int, settled_at timestamptz, ai_pick text
);
-- Journal immuable : un pari ne peut plus être modifié par un joueur (seules les fonctions ci-dessous écrivent)
alter table public.matches enable row level security;
alter table public.players enable row level security;
alter table public.groups enable row level security;
alter table public.members enable row level security;
alter table public.bets enable row level security;
create policy "matchs lisibles" on public.matches for select using (true);
create policy "mon profil" on public.players for select using (auth.uid() = user_id);
create policy "mes paris" on public.bets for select using (auth.uid() = user_id);
create policy "mes groupes" on public.members for select using (auth.uid() = user_id);

create or replace function public.current_season() returns text language sql stable as $$
  select case when extract(month from now()) >= 7 then extract(year from now())::int || '-' || right((extract(year from now())::int + 1)::text, 2)
              else (extract(year from now())::int - 1) || '-' || right(extract(year from now())::text, 2) end $$;

create or replace function public.ensure_player() returns public.players language plpgsql security definer set search_path = public as $$
declare p public.players;
begin
  if auth.uid() is null then raise exception 'Connexion requise'; end if;
  insert into players(user_id, season) values (auth.uid(), current_season()) on conflict (user_id) do nothing;
  select * into p from players where user_id = auth.uid();
  if p.season <> current_season() then   -- nouvelle saison : 3 000 crédits
    update players set season = current_season(), balance = 3000 where user_id = auth.uid() returning * into p;
  end if;
  return p;
end $$;

create or replace function public.my_state() returns json language plpgsql security definer set search_path = public as $$
declare p public.players;
begin
  p := ensure_player();
  return json_build_object('pseudo', p.pseudo, 'balance', p.balance, 'pause_until', p.pause_until, 'daily_limit', p.daily_limit,
    'trophies', p.trophies,
    'bets', coalesce((select json_agg(json_build_object('id', b.id, 'match_id', b.match_id, 'label', m.home || ' - ' || m.away,
       'selection', b.selection, 'stake', b.stake, 'odds', b.odds, 'odds_at', b.odds_at, 'placed_at', b.placed_at,
       'status', b.status, 'payout', b.payout, 'settled_at', b.settled_at, 'ai_pick', b.ai_pick,
       'ai_win', case when m.fthg is null then null else (case when m.fthg > m.ftag then 'H' when m.fthg = m.ftag then 'D' else 'A' end) = b.ai_pick end)
       order by b.placed_at) from bets b join matches m on m.id = b.match_id where b.user_id = auth.uid() and b.season = p.season), '[]'::json));
end $$;

create or replace function public.set_pseudo(p text) returns void language plpgsql security definer set search_path = public as $$
begin perform ensure_player(); update players set pseudo = left(trim(p), 20) where user_id = auth.uid(); end $$;
create or replace function public.set_daily_limit(n int) returns void language plpgsql security definer set search_path = public as $$
begin perform ensure_player(); update players set daily_limit = greatest(1, least(50, n)) where user_id = auth.uid(); end $$;
create or replace function public.pause_me() returns void language plpgsql security definer set search_path = public as $$
begin perform ensure_player(); update players set pause_until = now() + interval '24 hours' where user_id = auth.uid(); end $$;

create or replace function public.place_bet(p_match_id bigint, p_selection text, p_stake int) returns json
language plpgsql security definer set search_path = public as $$
declare p public.players; m public.matches; o numeric; today int;
begin
  p := ensure_player();
  if p.pause_until is not null and p.pause_until > now() then raise exception 'Pause active : paris bloqués'; end if;
  select * into m from matches where id = p_match_id;
  if m.id is null or m.kickoff <= now() then raise exception 'Match fermé aux paris virtuels'; end if;
  o := case p_selection when 'H' then m.odds_h when 'D' then m.odds_d when 'A' then m.odds_a end;
  if o is null then raise exception 'Cote indisponible'; end if;
  if p_stake < 10 then raise exception 'Mise minimale : 10 crédits'; end if;
  if p_stake > floor(p.balance * 0.10) then raise exception 'Mise maximale : 10 %% du solde'; end if;
  select count(*) into today from bets where user_id = auth.uid() and placed_at::date = now()::date;
  if today >= p.daily_limit then raise exception 'Limite de paris du jour atteinte'; end if;
  update players set balance = balance - p_stake where user_id = auth.uid();
  insert into bets(user_id, season, match_id, selection, stake, odds, odds_at, ai_pick)
    values (auth.uid(), p.season, m.id, p_selection, p_stake, o, coalesce(m.odds_at, now()), m.ai_pick);
  return json_build_object('ok', true, 'odds', o);
end $$;

-- Appelée par le robot (clé de service) après chaque mise à jour des résultats
create or replace function public.settle_bets() returns int language plpgsql security definer set search_path = public as $$
declare n int := 0; b record;
begin
  for b in select bets.*, m.status as mstatus, m.fthg, m.ftag from bets join matches m on m.id = bets.match_id where bets.status = 'en cours' loop
    if b.mstatus in ('annulé', 'reporté') then
      update bets set status = 'remboursé', payout = b.stake, settled_at = now() where id = b.id;
      update players set balance = balance + b.stake where user_id = b.user_id and season = b.season; n := n + 1;
    elsif b.mstatus = 'terminé' and b.fthg is not null then
      if (case when b.fthg > b.ftag then 'H' when b.fthg = b.ftag then 'D' else 'A' end) = b.selection then
        update bets set status = 'gagné', payout = round(b.stake * b.odds), settled_at = now() where id = b.id;
        update players set balance = balance + round(b.stake * b.odds) where user_id = b.user_id and season = b.season;
      else
        update bets set status = 'perdu', payout = 0, settled_at = now() where id = b.id;
      end if;
      n := n + 1;
    end if;
  end loop;
  return n;
end $$;
revoke execute on function public.settle_bets() from public, anon, authenticated;
revoke execute on function public.ensure_player() from public, anon;

create or replace function public.create_group(p_name text) returns json language plpgsql security definer set search_path = public as $$
declare g public.groups;
begin
  perform ensure_player();
  insert into groups(name, created_by) values (left(trim(p_name), 40), auth.uid()) returning * into g;
  insert into members(group_id, user_id, role) values (g.id, auth.uid(), 'admin');
  return json_build_object('id', g.id, 'name', g.name, 'code', g.code);
end $$;
create or replace function public.join_group(p_code text) returns json language plpgsql security definer set search_path = public as $$
declare g public.groups;
begin
  perform ensure_player();
  select * into g from groups where code = p_code;
  if g.id is null then raise exception 'Code d''invitation inconnu'; end if;
  insert into members(group_id, user_id) values (g.id, auth.uid()) on conflict do nothing;
  return json_build_object('id', g.id, 'name', g.name);
end $$;
create or replace function public.my_groups() returns json language sql security definer set search_path = public as $$
  select coalesce(json_agg(json_build_object('id', g.id, 'name', g.name, 'code', g.code,
    'members', (select count(*) from members x where x.group_id = g.id))), '[]'::json)
  from groups g join members mb on mb.group_id = g.id where mb.user_id = auth.uid() $$;

create or replace function public.group_leaderboard(p_group uuid, p_period text) returns json
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from members where group_id = p_group and user_id = auth.uid()) then raise exception 'Groupe privé'; end if;
  return (with base as (
    select mb.user_id, coalesce(pl.pseudo, 'Joueur') as pseudo, pl.balance, mb.joined_at,
      count(b.id) filter (where b.status in ('gagné','perdu')) as n,
      count(b.id) filter (where b.status = 'gagné') as won,
      coalesce(sum(b.payout - b.stake) filter (where b.settled_at > now() - interval '7 days' and b.status in ('gagné','perdu')), 0) as week,
      coalesce(sum(b.payout - b.stake) filter (where b.settled_at > now() - interval '30 days' and b.status in ('gagné','perdu')), 0) as month
    from members mb join players pl on pl.user_id = mb.user_id
    left join bets b on b.user_id = mb.user_id and b.season = pl.season
    where mb.group_id = p_group group by mb.user_id, pl.pseudo, pl.balance, mb.joined_at
  ), streaks as (
    select user_id, coalesce(max(run), 0) as best from (
      select user_id, count(*) as run from (
        select user_id, status, row_number() over (partition by user_id order by settled_at)
               - row_number() over (partition by user_id, status order by settled_at) as grp
        from bets where status in ('gagné','perdu') and user_id in (select user_id from members where group_id = p_group)) t
      where status = 'gagné' group by user_id, grp) s group by user_id
  ), scored as (
    select base.*, coalesce(streaks.best, 0) as best,
      case p_period when 'week' then week when 'month' then month
                    when 'precision' then case when n >= 10 then round(100.0 * won / n) else -1 end
                    when 'streak' then coalesce(streaks.best, 0) else balance end as score
    from base left join streaks using (user_id)
  )
  select coalesce(json_agg(json_build_object('rank', rk, 'pseudo', pseudo, 'is_me', user_id = auth.uid(),
          'value', case when p_period = 'precision' and score < 0 then 'moins de 10 paris' when p_period = 'precision' then score || ' %' else score::text end)
          order by rk), '[]'::json)
  from (select scored.*, rank() over (order by score desc, won desc, joined_at asc) as rk from scored) r);
end $$;

-- Suppression du compte en 1 geste : le profil et les adhésions sont effacés, les paris restent ANONYMES (journal du jeu)
create or replace function public.delete_me() returns void language plpgsql security definer set search_path = public as $$
begin
  update bets set user_id = null where user_id = auth.uid();
  delete from members where user_id = auth.uid();
  delete from players where user_id = auth.uid();
  delete from auth.users where id = auth.uid();
end $$;

grant execute on function public.my_state, public.set_pseudo, public.set_daily_limit, public.pause_me, public.place_bet,
  public.create_group, public.join_group, public.my_groups, public.group_leaderboard, public.delete_me to authenticated;
