// The export-data edge function's builder (supabase/functions/_shared/personalDataExport.js, Round 6, 20270461):
// pages every section until `more` is false, signs only linkable files, and fails WHOLE on any error (never partial).
import { buildPersonalDataExport, LINK_SECONDS } from '../../supabase/functions/_shared/personalDataExport';

function fakeDb({ sections = { messages_sent: 5, profile: 1 }, files = [], failOn = null } = {}) {
  const calls = [];
  const rpc = async (name, args) => {
    calls.push([name, args]);
    if (failOn && failOn(name, args)) return { data: null, error: { code: '57014' } };
    if (name === 'export_personal_data_manifest') {
      return { data: { exported_at: 'T', format: 'nearby-personal-data-export-3', page_size: 2, sections: Object.keys(sections), not_included: { files: 'x' } } };
    }
    if (name === 'export_personal_data_page') {
      const n = sections[args.p_key];
      const rows = Array.from({ length: n }, (_, i) => ({ i })).slice(args.p_offset, args.p_offset + args.p_limit);
      return { data: { rows, more: args.p_offset + args.p_limit < n } };
    }
    if (name === 'export_personal_files') return { data: files };
    return { data: null, error: { code: 'unknown' } };
  };
  return { rpc, calls };
}
const okSign = async (bucket, paths, seconds) => ({ data: paths.map((p) => ({ path: p, signedUrl: `https://x/${bucket}/${p}?e=${seconds}` })), error: null });

test('reads every page of every section, in order', async () => {
  const db = fakeDb();
  const out = await buildPersonalDataExport({ userId: 'u', rpc: db.rpc, signUrls: okSign });
  expect(out.messages_sent.map((r) => r.i)).toEqual([0, 1, 2, 3, 4]);
  expect(out.profile).toHaveLength(1);
  expect(db.calls.filter(([n, a]) => n === 'export_personal_data_page' && a.p_key === 'messages_sent').map(([, a]) => a.p_offset)).toEqual([0, 2, 4]);
  expect(out.format).toBe('nearby-personal-data-export-3');
  expect(out.not_included).toEqual({ files: 'x' });
});

test('any failed page = the whole export fails (never a partial export)', async () => {
  const db = fakeDb({ failOn: (n, a) => n === 'export_personal_data_page' && a.p_offset === 2 });
  await expect(buildPersonalDataExport({ userId: 'u', rpc: db.rpc, signUrls: okSign })).rejects.toThrow(/failed/);
});

test('a failed manifest or file list fails the export', async () => {
  for (const name of ['export_personal_data_manifest', 'export_personal_files']) {
    const db = fakeDb({ failOn: (n) => n === name });
    await expect(buildPersonalDataExport({ userId: 'u', rpc: db.rpc, signUrls: okSign })).rejects.toThrow(name);
  }
});

test('files: linkable ones get a 7-day signed link; ID images are listed without one', async () => {
  const db = fakeDb({ files: [
    { bucket: 'profile-photos', path: 'u/a.jpg', bytes: 1, created_at: 'c', link: true },
    { bucket: 'id-verification', path: 'u/id.jpg', bytes: 2, created_at: 'c', link: false }] });
  const signed = [];
  const out = await buildPersonalDataExport({ userId: 'u', rpc: db.rpc, now: () => new Date('2026-12-12T00:00:00Z'),
    signUrls: async (b, p, s) => { signed.push(b); return okSign(b, p, s); } });
  expect(signed).toEqual(['profile-photos']);
  expect(out.files.items[0].download_url).toBe(`https://x/profile-photos/u/a.jpg?e=${LINK_SECONDS}`);
  expect(out.files.items[1].download_url).toBeNull();
  expect(out.files.links_expire_at).toBe('2026-12-19T00:00:00.000Z');
});

test('a signing failure (whole call or one file) fails the export', async () => {
  const files = [{ bucket: 'profile-photos', path: 'u/a.jpg', link: true }];
  await expect(buildPersonalDataExport({ userId: 'u', rpc: fakeDb({ files }).rpc, signUrls: async () => ({ data: null, error: { message: 'x' } }) })).rejects.toThrow(/signing/);
  await expect(buildPersonalDataExport({ userId: 'u', rpc: fakeDb({ files }).rpc,
    signUrls: async (b, p) => ({ data: p.map((x) => ({ path: x, signedUrl: null, error: 'Not found' })), error: null }) })).rejects.toThrow(/signing/);
});

test('signs in batches of 100', async () => {
  const files = Array.from({ length: 250 }, (_, i) => ({ bucket: 'stories', path: `u/${i}.jpg`, link: true }));
  const sizes = [];
  await buildPersonalDataExport({ userId: 'u', rpc: fakeDb({ files }).rpc, signUrls: async (b, p, s) => { sizes.push(p.length); return okSign(b, p, s); } });
  expect(sizes).toEqual([100, 100, 50]);
});

test('an empty page that says more is refused (no endless loop)', async () => {
  const rpc = async (name) => (name === 'export_personal_data_manifest'
    ? { data: { sections: ['x'], page_size: 2 } } : { data: { rows: [], more: true } });
  await expect(buildPersonalDataExport({ userId: 'u', rpc, signUrls: okSign })).rejects.toThrow(/empty page/);
});
