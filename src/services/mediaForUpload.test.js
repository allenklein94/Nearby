// The phone + website halves of the one upload reader (rules themselves: utils/mediaPrivacy.test.js).
import fs from 'fs';
import path from 'path';

const mockFiles = {};
const mockManipulate = jest.fn(async () => ({ uri: 'converted.jpg' }));
jest.mock('expo-file-system/legacy', () => ({ readAsStringAsync: async (uri) => mockFiles[uri]?.toString('base64') ?? '' }));
jest.mock('expo-image-manipulator', () => ({ manipulateAsync: (...a) => mockManipulate(...a), SaveFormat: { JPEG: 'jpeg' } }));
const { readMediaForUpload, readWebMediaForUpload, BUSINESS_PICTURES } = require('./mediaForUpload');

const SRC = path.join(__dirname, '..');
const jpg = fs.readFileSync(path.join(SRC, '../assets/covers/coffee.jpg'));
const mov = fs.readFileSync(path.join(SRC, 'utils/__fixtures__/video/clip-30.0.mov'));
const heic = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypheic\0\0\0\0mif1heic Exif 26.5901', 'latin1')]);
const gif = Buffer.from('474946383961010001000000002c00000000010001000002024401003b', 'hex');
const place = Buffer.from('26.5901', 'latin1');
const dirtyJpg = Buffer.concat([jpg.subarray(0, 2), Buffer.from([0xff, 0xfe, 0, 9]), place, jpg.subarray(2)]);
beforeEach(() => { mockManipulate.mockClear(); Object.assign(mockFiles, { 'a.jpg': dirtyJpg, 'a.heic': heic, 'converted.jpg': dirtyJpg, 'a.mov': mov, 'a.gif': gif, 'bad.jpg': Buffer.from('not a picture at all') }); });

test('phone photo: cleaned, no re-encoding', async () => {
  const r = await readMediaForUpload('a.jpg');
  expect([r.contentType, r.ext, Buffer.from(r.bytes).includes(place)]).toEqual(['image/jpeg', 'jpg', false]);
  expect(mockManipulate).not.toHaveBeenCalled();
});
test('HEIC becomes a cleaned JPEG', async () => {
  const r = await readMediaForUpload('a.heic');
  expect([r.contentType, r.ext, Buffer.from(r.bytes).includes(place), mockManipulate.mock.calls[0][0]]).toEqual(['image/jpeg', 'jpg', false, 'a.heic']);
});
test('a GIF stays a GIF only where the storage takes one', async () => {
  expect((await readMediaForUpload('a.gif', { accept: BUSINESS_PICTURES })).contentType).toBe('image/gif');
  expect((await readMediaForUpload('a.gif')).contentType).toBe('image/jpeg');
});
test('video; and a file that is not what was picked, unreadable or empty is refused', async () => {
  const r = await readMediaForUpload('a.mov', { video: true });
  expect([r.contentType, r.ext, r.bytes.length]).toEqual(['video/quicktime', 'mov', mov.length]);
  expect(await readMediaForUpload('a.mov')).toBeNull();
  expect(await readMediaForUpload('a.jpg', { video: true })).toBeNull();
  expect(await readMediaForUpload('missing.jpg')).toBeNull();
  mockFiles['converted.jpg'] = mockFiles['bad.jpg'];
  expect(await readMediaForUpload('bad.jpg')).toBeNull();
});
test('a picture the phone cannot convert is refused, never a raw error', async () => {
  mockManipulate.mockRejectedValueOnce(new Error('ERR_IMAGE_MANIPULATOR'));
  expect(await readMediaForUpload('bad.jpg')).toBeNull();
});
describe('website', () => {
  const realFetch = global.fetch;
  afterEach(() => { global.fetch = realFetch; });
  const pick = (buf, type) => { global.fetch = async () => ({ blob: async () => ({ size: buf.length, type, arrayBuffer: async () => buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length) }) }); };
  test('cleaned, typed by its real content (not its label); unreadable refused', async () => {
    pick(dirtyJpg, 'image/png');
    const r = await readWebMediaForUpload('blob:x');
    expect([r.contentType, r.ext, r.blob.type]).toEqual(['image/jpeg', 'jpg', 'image/jpeg']);
    expect(r.blob.size).toBeLessThan(dirtyJpg.length);
    pick(mov, 'video/mp4');
    expect(await readWebMediaForUpload('blob:x')).toMatchObject({ contentType: 'video/mp4', ext: 'mp4' });
    pick(heic, 'image/heic');
    expect(await readWebMediaForUpload('blob:x')).toBeNull();
    pick(Buffer.alloc(0), '');
    expect(await readWebMediaForUpload('blob:x')).toBeNull();
  });
});
