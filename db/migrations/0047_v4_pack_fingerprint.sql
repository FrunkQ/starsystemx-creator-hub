-- SSE4 packs: the kernel's fingerprint beside the store's own hash (SSE4 pack contract section 5,
-- merged 9 Dec 2026; D-109). Run after 0046. Safe to run twice.
--
-- ============================================================================================
-- WHAT THIS CHANGES: one new, empty, nullable column on v4_items. No row is rewritten, nothing is
-- dropped or deleted, no file is touched. Adding a nullable column with no default is instant.
--
--   pack_fingerprint  `id@version#<hex>`, the kernel's canonical-CBOR content hash of the manifest,
--                     as SSE4 reports it when the pack is published. The store runs no kernel, so it
--                     cannot check it: it is kept as the uploader's report, checked only that it
--                     names this pack's own id and version. SSE4 recomputes it after every download
--                     and refuses a pack that does not match. `sha256` stays the store's own check
--                     of the exact bytes.
--
-- UNTIL THIS RUNS the hub works as before and simply does not keep a reported fingerprint.
-- ============================================================================================

alter table v4_items add column if not exists pack_fingerprint text;

comment on column v4_items.pack_fingerprint is
  'SSE4 kernel fingerprint id@version#hex as reported at publish (0047, D-109); not checked by the store, checked by SSE4 after download. NULL when none was reported.';
