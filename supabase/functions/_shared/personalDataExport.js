// Builds the personal data export from the paged database functions (20270461). Shared by export-data and Jest.
// rpc(name, args) -> { data, error } (supabase-js shape); signUrls(bucket, paths, seconds) -> { data: [{ path, signedUrl,
// error }], error }. ANY failure throws: the caller answers with an error, never a partial export.
export const LINK_SECONDS = 7 * 24 * 60 * 60;
const SIGN_BATCH = 100;
const MAX_PAGES_PER_SECTION = 10000; // 20 million rows at 2,000 a page: a guard against a loop, never reached in practice

async function call(rpc, name, args) {
  const { data, error } = await rpc(name, args);
  if (error || data == null) throw new Error(`${name} failed: ${error?.code || 'no data'}`);
  return data;
}

export async function buildPersonalDataExport({ userId, rpc, signUrls, now = () => new Date() }) {
  const manifest = await call(rpc, 'export_personal_data_manifest', { p_user: userId });
  const pageSize = manifest.page_size || 2000;
  const out = { exported_at: manifest.exported_at, format: manifest.format };
  for (const key of manifest.sections || []) {
    const rows = [];
    for (let page = 0, offset = 0; ; page += 1) {
      if (page >= MAX_PAGES_PER_SECTION) throw new Error(`section ${key}: too many pages`);
      const p = await call(rpc, 'export_personal_data_page', { p_user: userId, p_key: key, p_offset: offset, p_limit: pageSize });
      if (!Array.isArray(p.rows)) throw new Error(`section ${key}: unreadable page`);
      rows.push(...p.rows);
      if (!p.more) break;
      if (p.rows.length === 0) throw new Error(`section ${key}: empty page marked more`);
      offset += p.rows.length;
    }
    out[key] = rows;
  }
  const files = await call(rpc, 'export_personal_files', { p_user: userId });
  const expires = new Date(now().getTime() + LINK_SECONDS * 1000).toISOString();
  const byBucket = new Map();
  for (const f of files) if (f.link) byBucket.set(f.bucket, [...(byBucket.get(f.bucket) || []), f.path]);
  const urls = new Map();
  for (const [bucket, paths] of byBucket) {
    for (let i = 0; i < paths.length; i += SIGN_BATCH) {
      const chunk = paths.slice(i, i + SIGN_BATCH);
      const { data, error } = await signUrls(bucket, chunk, LINK_SECONDS);
      if (error || !Array.isArray(data) || data.length !== chunk.length) throw new Error(`signing ${bucket} failed`);
      for (const d of data) {
        if (d.error || !d.signedUrl) throw new Error(`signing ${bucket} failed`);
        urls.set(`${bucket}/${d.path}`, d.signedUrl);
      }
    }
  }
  out.files = {
    links_expire_at: expires,
    note: 'Each link downloads one of your files and stops working after 7 days. Ask for a new export to get fresh links.',
    items: files.map((f) => ({ bucket: f.bucket, path: f.path, bytes: f.bytes, created_at: f.created_at,
      download_url: f.link ? urls.get(`${f.bucket}/${f.path}`) || null : null })),
  };
  out.not_included = manifest.not_included;
  return out;
}
