// The export file never stays on the phone (Round 6, 2026-12-12): deleted after sharing, after a failed share, and when
// sharing isn't available.
const mockDelete = jest.fn(() => Promise.resolve());
const mockWrite = jest.fn(() => Promise.resolve());
let mockAvailable = true;
let mockShareFails = false;
let mockBody = '{\n  "a": 1,\n  "complete": true\n}\n';
const COMPLETE = mockBody;
jest.mock('expo-file-system/legacy', () => ({ documentDirectory: 'file:///docs/', writeAsStringAsync: (...a) => mockWrite(...a), deleteAsync: (...a) => mockDelete(...a) }));
jest.mock('expo-sharing', () => ({ isAvailableAsync: () => Promise.resolve(mockAvailable), shareAsync: () => (mockShareFails ? Promise.reject(new Error('x')) : Promise.resolve()) }));
jest.mock('./supabase', () => ({ supabase: { auth: { getSession: () => Promise.resolve({ data: { session: { access_token: 't' } } }) } }, functionUrl: (n) => n }));
jest.mock('./functionFetch', () => ({ functionFetch: () => Promise.resolve({ ok: true, text: () => Promise.resolve(mockBody) }) }));
const { requestDataExport } = require('./dataExport');

beforeEach(() => { mockDelete.mockClear(); mockAvailable = true; mockShareFails = false; mockBody = COMPLETE; mockWrite.mockClear(); });

test('a file without the complete marker is refused and never written to the phone', async () => {
  mockBody = '{\n  "a": 1,\n';
  await expect(requestDataExport()).rejects.toThrow('Could not generate your data export');
  expect(mockWrite).not.toHaveBeenCalled();
});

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
