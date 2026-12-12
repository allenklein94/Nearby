// The export file never stays on the phone (Round 6, 2026-12-12): deleted after sharing, after a failed share, and when
// sharing isn't available.
const mockDelete = jest.fn(() => Promise.resolve());
const mockWrite = jest.fn(() => Promise.resolve());
let mockAvailable = true;
let mockShareFails = false;
jest.mock('expo-file-system/legacy', () => ({ documentDirectory: 'file:///docs/', writeAsStringAsync: (...a) => mockWrite(...a), deleteAsync: (...a) => mockDelete(...a) }));
jest.mock('expo-sharing', () => ({ isAvailableAsync: () => Promise.resolve(mockAvailable), shareAsync: () => (mockShareFails ? Promise.reject(new Error('x')) : Promise.resolve()) }));
jest.mock('./supabase', () => ({ supabase: { auth: { getSession: () => Promise.resolve({ data: { session: { access_token: 't' } } }) } }, functionUrl: (n) => n }));
jest.mock('./functionFetch', () => ({ functionFetch: () => Promise.resolve({ ok: true, text: () => Promise.resolve('{"a":1}') }) }));
const { requestDataExport } = require('./dataExport');

beforeEach(() => { mockDelete.mockClear(); mockAvailable = true; mockShareFails = false; });

test('deleted after a successful share', async () => {
  await requestDataExport();
  expect(mockDelete).toHaveBeenCalledWith(mockWrite.mock.calls[0][0], { idempotent: true });
});
test('deleted when the share fails', async () => {
  mockShareFails = true;
  await expect(requestDataExport()).rejects.toThrow();
  expect(mockDelete).toHaveBeenCalledTimes(1);
});
test('deleted when sharing is not available', async () => {
  mockAvailable = false;
  await expect(requestDataExport()).rejects.toThrow('Sharing is not available');
  expect(mockDelete).toHaveBeenCalledTimes(1);
});
