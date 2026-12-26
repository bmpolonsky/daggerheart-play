-- Additive only. No references to the old dh_* tables, Storage or world backups.
begin;
set local search_path = roomstep, pg_catalog;

create table play_rooms (
  -- NULL revokes the invitation immediately while keeping data until its normal expiry.
  code text unique,
  room text primary key references rl_rooms(id) on delete cascade,
  invitations jsonb not null
);
create table play_members (
  room text not null references play_rooms(room) on delete cascade,
  seat text not null, peer text not null,
  primary key (room, seat), unique (room, peer)
);
-- The public log contains only an operation id. Private actions and receipts
-- are returned only to their destination, and discarded on journal compaction.
create table play_packets (
  room text not null references play_rooms(room) on delete cascade,
  seq integer not null, recipient text, envelope jsonb not null,
  primary key (room, seq)
);
-- On-demand transfers. Never mirror the asset library or put file data into a checkpoint.
create table play_chunks (
  room text not null references play_rooms(room) on delete cascade,
  sender text not null, recipient text not null, transfer text not null,
  part integer not null, payload bytea not null,
  primary key(room, sender, transfer, part)
);
alter table play_rooms enable row level security;
alter table play_members enable row level security;
alter table play_packets enable row level security;
alter table play_chunks enable row level security;
revoke all on play_rooms, play_members, play_packets, play_chunks from public, anon, authenticated;
create function roomstep.expire_play_rooms() returns void language sql
  set search_path = pg_catalog, roomstep as $$
  delete from roomstep.rl_rooms where game = 'daggerheart.play.v1'
    and expires <= floor(extract(epoch from clock_timestamp()) * 1000)::bigint;
$$;
revoke all on function roomstep.expire_play_rooms() from public, anon, authenticated;
do $$ begin
  if exists(select 1 from pg_extension where extname='pg_cron') then
    perform cron.schedule('expire-daggerheart-play-rooms', '* * * * *', 'select roomstep.expire_play_rooms()');
  end if;
end $$;
commit;
