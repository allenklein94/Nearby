// LOCAL ONLY. For replay scripts about something other than memory screening (reports, holds, cleanup): with 20270444
// installed a memory is shared only once the server's photo check approved its exact stored object. This records that
// verdict as the worker would (record_memory_screening, service-only), bound to the object stored at the memory's path.
// No-op before 20270444. Memory screening itself is proven by gatheringMemoryScreening.journey.js.
async function approveMemoryAsServer(db, storyId) {
  const installed = (await db.query(`select to_regclass('private.memory_photo_screening') is not null t`)).rows[0].t;
  if (!installed) return 'not_installed';
  const r = await db.query(`select public.record_memory_screening(s.id, o.id, to_jsonb(o) ->> 'version', true) v
      from stories s join storage.objects o on o.bucket_id = 'stories' and o.name = s.media_path where s.id = $1`, [storyId]);
  return r.rows[0]?.v ?? 'no_object';
}
module.exports = { approveMemoryAsServer };
