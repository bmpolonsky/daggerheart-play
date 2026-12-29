# Trusted room media warm-up (prototype, not a release)

The current relay writes every file chunk to an addressed peer. A four-player
download of the same new scene therefore requires four GM copies and four
downloads. First-use scene fetching begins only after publish; prefetch moves
that delay to the lobby and does not by itself improve total relay throughput.

The optional `roomMediaV1` projection contains linked asset IDs, MIME types and
byte sizes, public bundled illustration paths and enabled/scene-linked Bard
tracks. It does not include future scene titles, notes, handout text, entity
definitions or asset filenames. This is a trusted-room switch: image/audio
contents are themselves potential spoilers. An old room with no explicit
setting continues on-demand, and a GM can disable future preloads at any time;
already downloaded files are not revocable. Old clients ignore the extension.
Optional manifest overflow falls back to the ordinary checkpoint.

Player starts warming on receipt of first connected checkpoint, before actor
selection or creation; entering the game is never gated on completion. Two
workers prioritize public files, check IndexedDB size/MIME first, and count
received payload bytes. Static HTTP files are counted separately by completion
(their byte lengths are not in the room manifest). Cache verification is not
cryptographic: this prototype relies on immutable asset identity. Reconnect or
retry rechecks persistent blobs and uses matching copies rather than re-fetching.
The prototype is not an audio streaming redesign.

## Next backend step (separate rollout)

1. Promote immutable binary chunks to room-scoped cache objects keyed by
   room incarnation + asset ID + immutable revision (prefer content hash).
   Concurrent pulls share one checked upload; distinguish incomplete vs committed
   objects so no player reads partially committed data by mistake.
2. Authenticate every read against room membership and an explicitly issued
   asset/revision grant: on-demand for current public assets, or a room opt-in
   trusted manifest. Never treat the key as authorization. Retain revocation for
   new downloads only; cached bytes cannot be taken back.
3. Add bounded per-room/owner bytes and upload concurrency, deduplication,
   expiry tied to room TTL plus abandoned upload cleanup, byte/rate diagnostics,
   and control-message priority. Media must not block board or action progress.
4. Feature negotiate the new cache; keep the addressed peer protocol for older
   clients and deploy migration/server changes separately. Validate with a
   real multi-player benchmark over throttled/interruptible links: upload bytes
   once, N reads, warmed reconnect, partial failure/resume, obsolete grants,
   hidden-file rejection, quota/TTL/isolation, and board/roll latency alongside
   large media. No production backend or policy changes in this prototype.

## Tests

- `tests/unit/room-media-preload.test.ts`: privacy and old/new projection,
  board roundtrip, cache size/MIME, bounded concurrency, byte accounting,
  reconnect, retry, room replacement.
- `tests/unit/p2p-asset-transfer.test.ts`: opt-in authorization, unlinked
  rejection and anonymous transfer metadata.
- `tests/e2e/roomstep-media-preload.spec.ts`: two real Chromium contexts on
  disposable local Roomstep, delayed download, entry while pending, future map
  in IndexedDB before reveal, hidden name withheld, then visible Social NPC,
  zero extra transfer on publish/reload, GM configuration persistence.
