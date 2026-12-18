// Business website (owner, 2026-11-14): profile photos upload from a browser (no expo-file-system there).
import fs from 'fs';
import path from 'path';

jest.mock('./supabase', () => ({ supabase: {}, functionUrl: (n) => n }));
jest.mock('expo-file-system/legacy', () => ({ readAsStringAsync: jest.fn() }));
jest.mock('expo-image-picker', () => ({}));
jest.mock('react-native', () => ({ Alert: {}, Platform: { OS: 'ios' } }));
jest.mock('expo-image-manipulator', () => ({}));

test('web reads the picked blob; native keeps the base64 path; web skips the camera/library confirm box', () => {
  const src = fs.readFileSync(path.join(__dirname, 'photos.js'), 'utf8');
  expect(src).toMatch(/Platform\.OS === 'web' \? await readWebMediaForUpload\(asset\.uri\) : null/);
  expect(src).toMatch(/await readMediaForUpload\(asset\.uri\)/);
  expect(src).toMatch(/if \(Platform\.OS === 'web'\) return pickFromLibrary\(\);/);
});
