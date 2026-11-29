// M7 (20270444): gathering memory photos are shared only after the profile-photo rules pass on those exact bytes; an
// incomplete check never decides (stays pending, retried), and only the poster or the service-key worker can ask.
import { memoryVerdict, memoryRequester, NSFW_REJECT_THRESHOLD } from '../../supabase/functions/_shared/memoryScreening';

const fs = require('fs');
const path = require('path');
const read = (p) => fs.readFileSync(path.join(__dirname, '../..', p), 'utf8');

describe('memoryVerdict', () => {
  test('clean photo of adults = shared', () => {
    expect(memoryVerdict([], [{ AgeRange: { Low: 25 } }])).toEqual({ decided: true, safe: true, reason: null });
    expect(memoryVerdict([{ Name: 'Suggestive', Confidence: NSFW_REJECT_THRESHOLD - 1 }], [])).toMatchObject({ safe: true });
  });
  test('explicit content at the threshold = refused', () => {
    expect(memoryVerdict([{ Name: 'Explicit Nudity', Confidence: NSFW_REJECT_THRESHOLD }], [])).toMatchObject({ decided: true, safe: false, reason: 'content' });
  });
  test('a face that may be a minor = refused (the profile-photo rule)', () => {
    expect(memoryVerdict([], [{ AgeRange: { Low: 15 } }])).toMatchObject({ decided: true, safe: false, reason: 'possible_minor' });
  });
  test('either check missing (outage) = not decided: never shared, never refused', () => {
    expect(memoryVerdict(null, [])).toEqual({ decided: false });
    expect(memoryVerdict([], null)).toEqual({ decided: false });
    expect(memoryVerdict([{ Name: 'Explicit Nudity', Confidence: 99 }], null)).toEqual({ decided: false });
  });
});

describe('memoryRequester', () => {
  test('poster, worker with the service key, nobody else', () => {
    expect(memoryRequester({ userId: 'u1', posterId: 'u1' })).toBe('poster');
    expect(memoryRequester({ userId: 'u2', posterId: 'u1' })).toBe(null);
    expect(memoryRequester({ token: 'k', serviceKey: 'k', worker: true })).toBe('worker');
    expect(memoryRequester({ token: 'x', serviceKey: 'k', worker: true })).toBe(null);
    expect(memoryRequester({ token: 'k', serviceKey: 'k', worker: false })).toBe(null);
    expect(memoryRequester({ token: '', serviceKey: '', worker: true })).toBe(null);
  });
});

describe('moderate-photo memory branch (code)', () => {
  const fn = read('supabase/functions/moderate-photo/index.ts');
  const body = fn.slice(fn.indexOf('async function screenMemory'));
  test('reads the exact object before the download and binds the verdict to it', () => {
    expect(body.indexOf("rpc('memory_screening_target'")).toBeLessThan(body.indexOf(".from('stories').download"));
    expect(body).toMatch(/record_memory_screening[\s\S]{0,140}p_object_id: target\.object_id, p_object_version: target\.object_version/);
  });
  test('every failure path schedules a retry (pending), never records a verdict', () => {
    expect(body).toMatch(/if \(!verdict\.decided\) return await retryLater\('provider_error'\)/);
    expect(body).toMatch(/if \(!AWS_ACCESS_KEY_ID \|\| !AWS_SECRET_ACCESS_KEY\)[\s\S]{0,120}retryLater\('key_missing'\)/);
    expect(body).toMatch(/downloadError \|\| !fileData\) return await retryLater/);
  });
  test('the worker path needs the service key; a person must be the poster', () => {
    expect(body).toMatch(/body\?\.worker === true && token === SERVICE_ROLE_KEY/);
    expect(body).toMatch(/if \(!target\?\.story_id \|\| !who\) return jsonResponse\(\{ error: 'Memory not found' \}, 404\)/);
  });
});

describe('20270444 (SQL)', () => {
  const sql = read('supabase/migrations/20270444_gathering_memory_screening.sql');
  test('both reads are gated by RESTRICTIVE policies (every existing rule still applies)', () => {
    expect(sql).toMatch(/create policy "Memories shared only once screened" on public\.stories\s+as restrictive for select/);
    expect(sql).toMatch(/create policy "Memory files shared only once screened" on storage\.objects\s+as restrictive for select/);
  });
  test('never widens schema access (the policy helpers live in public, like viewer_was_at_gathering)', () => {
    expect(sql).not.toMatch(/grant usage on schema private/i);
    expect(sql).toMatch(/revoke all on function public\.memory_story_shareable\(uuid, uuid, uuid\), public\.memory_object_shareable\(uuid, text, text\)\s+from public, anon;/);
  });
  test('the verdict functions are service-role only; the screening table has no client grant', () => {
    expect(sql).toMatch(/revoke all on private\.memory_photo_screening from public, anon, authenticated/);
    expect(sql).toMatch(/grant execute on function public\.memory_screening_target\(uuid\), public\.record_memory_screening\(uuid, uuid, text, boolean\),\s+public\.fail_memory_screening\(uuid, text\), public\.claim_due_memory_screenings\(integer\) to service_role/);
  });
});
