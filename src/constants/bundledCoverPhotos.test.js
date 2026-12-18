import fs from 'fs';
import path from 'path';
import { imageSource } from '../utils/imageSource';

// Owner 2026-12-18 (Build 90 exception): gathering cover fallbacks and the no-photo avatar ship inside the app, so no phone
// contacts Unsplash or placehold.co to show them. The module is read as text (Jest here runs plain Node: a require() of a
// .jpg can't load), the files are checked on disk, and the shared imageSource() rule is tested directly.
const ROOT = path.join(__dirname, '../..');
const SRC = fs.readFileSync(path.join(__dirname, 'gatheringCoverPhotos.js'), 'utf8');
const map = SRC.slice(SRC.indexOf('export const CATEGORY_COVER_PHOTOS'), SRC.indexOf('};', SRC.indexOf('export const CATEGORY_COVER_PHOTOS')));
const entries = [...map.matchAll(/^ {2}([A-Za-z]+): require\('\.\.\/\.\.\/(assets\/covers\/[a-z]+\.jpg)'\),$/gm)];

function walk(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) => (d.isDirectory()
    ? walk(path.join(dir, d.name)) : (d.name.endsWith('.js') && !d.name.endsWith('.test.js') ? [path.join(dir, d.name)] : [])));
}

describe('bundled cover photos', () => {
  it('all 24 categories point at a bundled file, none at a web address', () => {
    expect(entries.length).toBe(24);
    expect(map).not.toMatch(/https?:\/\//);
  });
  it('every file exists, is a JPEG, at most 1080 px wide-quality budget (<= 300 KB each, <= 2.5 MB together)', () => {
    let total = 0;
    for (const [, , rel] of entries) {
      const buf = fs.readFileSync(path.join(ROOT, rel));
      expect(buf[0]).toBe(0xff); expect(buf[1]).toBe(0xd8);
      expect(buf.length).toBeLessThanOrEqual(300 * 1024);
      total += buf.length;
    }
    expect(total).toBeLessThanOrEqual(2.5 * 1024 * 1024);
  });
  it('the source ids are kept for the record (one per category)', () => {
    const ids = [...SRC.matchAll(/^ {2}([A-Za-z]+): '(photo-[0-9a-f-]+)',$/gm)];
    expect(ids.map((m) => m[1]).sort()).toEqual(entries.map((m) => m[1]).sort());
  });
  it('no app code loads an image from Unsplash or placehold.co', () => {
    const offenders = walk(path.join(ROOT, 'src')).filter((f) => {
      const s = fs.readFileSync(f, 'utf8').replace(/\/\/.*$/gm, '');
      return /images\.unsplash\.com|placehold\.co/.test(s);
    });
    expect(offenders).toEqual([]);
  });
  it('the avatar placeholder is bundled', () => {
    expect(fs.readFileSync(path.join(__dirname, 'avatarPlaceholder.js'), 'utf8')).toMatch(/require\('\.\.\/\.\.\/assets\/avatar-placeholder\.png'\)/);
    expect(fs.existsSync(path.join(ROOT, 'assets/avatar-placeholder.png'))).toBe(true);
  });
});

describe('imageSource(): one rule for bundled images and web addresses', () => {
  it('a bundled module (number) is passed as is', () => { expect(imageSource(7)).toBe(7); });
  it('a bundled module on the website ({ uri, width, height }) is passed as is, not dropped', () => {
    const web = { uri: '/assets/covers/coffee.jpg', width: 1080, height: 720 };
    expect(imageSource(web)).toBe(web);
    expect(imageSource({ uri: '' })).toBeNull();
  });
  it('a web address becomes { uri }, with headers only when given', () => {
    expect(imageSource('https://x/y.jpg')).toEqual({ uri: 'https://x/y.jpg' });
    expect(imageSource('https://x/y.jpg', { a: 'b' })).toEqual({ uri: 'https://x/y.jpg', headers: { a: 'b' } });
  });
  it('nothing usable = null (no image, never a broken one)', () => {
    for (const v of [null, undefined, '', {}, NaN === 1]) expect(imageSource(v)).toBeNull();
  });
});
