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

// Indent a JSON value the way JSON.stringify(out, null, 2) does at depth `depth`.
function jsonAt(value, depth) {
  return JSON.stringify(value, null, 2).replace(/\n/g, '\n' + '  '.repeat(depth));
}

// The export as text chunks, written section by section and page by page (Round 6, 2026-12-12). FOUND: assembling a large
// account's whole file in memory (72 MB file: about 308 MB peak in Deno) exceeds Supabase's 256 MB edge-function memory limit;
// streaming keeps memory at about one page. The text is byte-identical to JSON.stringify(<whole export>, null, 2) and ends with
// "complete": true, so a cut-off file is recognisable (the app refuses it). Any failure throws: the caller aborts the stream.
// The manifest is read first by the caller (prepare), so a failure there still answers with an error status.
export async function prepareExport({ userId, rpc }) {
  return call(rpc, 'export_personal_data_manifest', { p_user: userId });
}

export async function* streamPersonalDataExport({ userId, rpc, signUrls, now = () => new Date(), manifest = null }) {
  const m = manifest || await prepareExport({ userId, rpc });
  const pageSize = m.page_size || 2000;
  // a key whose value is undefined is left out, as JSON.stringify does
  const head = [['exported_at', m.exported_at], ['format', m.format]].filter(([, v]) => v !== undefined)
    .map(([k, v]) => `\n  ${JSON.stringify(k)}: ${jsonAt(v, 1)}`);
  let first = head.length === 0;
  yield `{${head.join(',')}`;
  for (const key of m.sections || []) {
    yield `${first ? '' : ','}\n  ${JSON.stringify(key)}: [`;
    first = false;
    let written = 0;
    for (let page = 0, offset = 0; ; page += 1) {
      if (page >= MAX_PAGES_PER_SECTION) throw new Error(`section ${key}: too many pages`);
      const p = await call(rpc, 'export_personal_data_page', { p_user: userId, p_key: key, p_offset: offset, p_limit: pageSize });
      if (!Array.isArray(p.rows)) throw new Error(`section ${key}: unreadable page`);
      let chunk = '';
      for (const row of p.rows) { chunk += (written ? ',' : '') + '\n    ' + jsonAt(row, 2); written += 1; }
      if (chunk) yield chunk;
      if (!p.more) break;
      if (p.rows.length === 0) throw new Error(`section ${key}: empty page marked more`);
      offset += p.rows.length;
    }
    yield written ? '\n  ]' : ']';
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
  const filesPart = {
    links_expire_at: expires,
    note: 'Each link downloads one of your files and stops working after 7 days. Ask for a new export to get fresh links.',
    items: files.map((f) => ({ bucket: f.bucket, path: f.path, bytes: f.bytes, created_at: f.created_at,
      download_url: f.link ? urls.get(`${f.bucket}/${f.path}`) || null : null })),
  };
  const tail = [['files', filesPart], ['not_included', m.not_included], ['complete', true]].filter(([, v]) => v !== undefined)
    .map(([k, v]) => `\n  ${JSON.stringify(k)}: ${jsonAt(v, 1)}`);
  yield `${first ? '' : ','}${tail.join(',')}\n}`;
}

// The same export as one object (Jest and small callers). Built from the stream, so the two can never differ.
export async function buildPersonalDataExport(opts) {
  let text = '';
  for await (const c of streamPersonalDataExport(opts)) text += c;
  return JSON.parse(text);
}

export const EXPORT_COMPLETE_TAIL = '"complete": true\n}';
