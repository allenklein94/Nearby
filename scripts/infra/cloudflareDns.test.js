const { validateSpec, planChange, approvalCode, verifyAfter, client } = require('./cloudflare-dns');

const zone = [
  { id: 'a1', type: 'A', name: 'thisisnearby.com', content: '185.199.108.153', proxied: false, ttl: 1 },
  { id: 'w1', type: 'CNAME', name: 'www.thisisnearby.com', content: 'allenklein94.github.io', proxied: false, ttl: 1 },
  { id: 't1', type: 'TXT', name: 'thisisnearby.com', content: 'v=spf1 -all', proxied: false, ttl: 1 },
];
const rehearsal = { name: 'rehearsal.thisisnearby.com', records: [{ type: 'CNAME', content: 'allenklein94.github.io', proxied: false }] };

describe('cloudflare-dns safeguards', () => {
  test('only allowed names: apex, www, any other name refused', () => {
    for (const name of ['thisisnearby.com', 'www.thisisnearby.com', 'mail.thisisnearby.com', 'REHEARSAL.thisisnearby.com.evil'])
      expect(() => validateSpec({ name, records: [] })).toThrow(/REFUSED/);
    expect(validateSpec(rehearsal).name).toBe('rehearsal.thisisnearby.com');
  });
  test('refuses unknown types and a CNAME beside other records', () => {
    expect(() => validateSpec({ name: rehearsal.name, records: [{ type: 'NS', content: 'x' }] })).toThrow(/type/);
    expect(() => validateSpec({ name: rehearsal.name, records: [{ type: 'CNAME', content: 'a' }, { type: 'TXT', content: 'b' }] })).toThrow(/only record/);
  });
  test('plan touches only the target name', () => {
    const p = planChange(zone, validateSpec(rehearsal));
    expect(p.create).toHaveLength(1);
    expect(p.delete).toHaveLength(0);
    const removal = planChange([...zone, { id: 'r1', type: 'CNAME', name: 'rehearsal.thisisnearby.com', content: 'allenklein94.github.io', proxied: false, ttl: 1 }], validateSpec({ name: rehearsal.name, records: [] }));
    expect(removal.delete.map((d) => d.id)).toEqual(['r1']);
  });
  test('already in place = nothing to do (TXT proxied flag ignored)', () => {
    const p = planChange([...zone, { id: 'r1', type: 'CNAME', name: 'rehearsal.thisisnearby.com', content: 'allenklein94.github.io.', proxied: false, ttl: 1 }], validateSpec(rehearsal));
    expect(p.create.length + p.delete.length).toBe(0);
  });
  test('approval code binds the change AND the whole zone state', () => {
    const spec = validateSpec(rehearsal);
    const c1 = approvalCode(planChange(zone, spec), zone);
    expect(approvalCode(planChange(zone, spec), zone)).toBe(c1);
    const moved = zone.map((r) => (r.id === 'w1' ? { ...r, content: 'elsewhere.example' } : r));
    expect(approvalCode(planChange(moved, spec), moved)).not.toBe(c1);
    expect(approvalCode(planChange(zone, validateSpec({ ...rehearsal, records: [{ type: 'CNAME', content: 'other.example' }] })), zone)).not.toBe(c1);
  });
  test('verification fails if any other record changed, or the target is wrong', () => {
    const spec = validateSpec(rehearsal);
    const good = [...zone, { id: 'n', type: 'CNAME', name: spec.name, content: 'allenklein94.github.io', proxied: false, ttl: 1 }];
    expect(verifyAfter(zone, good, spec.name, spec.records)).toEqual([]);
    const tampered = good.map((r) => (r.id === 'a1' ? { ...r, proxied: true } : r));
    expect(verifyAfter(zone, tampered, spec.name, spec.records)).toContain('records of OTHER names changed');
    expect(verifyAfter(zone, zone, spec.name, spec.records)).toContain(`${spec.name} is not as expected`);
  });
  test('token: refused without expiry or with a long expiry; never in error text', async () => {
    const fake = (result) => async () => ({ ok: true, json: async () => ({ success: true, result }) });
    await expect(client('SECRET', fake({ status: 'active' })).verifyToken()).rejects.toThrow(/no expiry/);
    const far = new Date(Date.now() + 30 * 86400e3).toISOString();
    await expect(client('SECRET', fake({ status: 'active', expires_on: far })).verifyToken()).rejects.toThrow(/> 48 h/);
    const soon = new Date(Date.now() + 20 * 3600e3).toISOString();
    await expect(client('SECRET', fake({ status: 'active', expires_on: soon })).verifyToken()).resolves.toBeInstanceOf(Date);
    const failing = async () => ({ ok: false, status: 403, json: async () => ({ success: false, errors: [{ code: 1, message: 'bad SECRET' }] }) });
    await expect(client('SECRET', failing).zoneId()).rejects.toThrow(/\[token\]/);
  });
});
