// One rule for an <Image> source that may be a bundled image (a module number from require()) or a web address
// (owner 2026-12-18: gathering cover fallbacks ship inside the app). A bundled image = a number on the phone, a
// { uri, width, height } object on the website (Metro's web bundle): both pass as they are; non-empty string =
// { uri } (+ headers when given); anything else = null (render no image).
export function imageSource(value, headers) {
  if (typeof value === 'number') return value;
  if (value && typeof value === 'object' && typeof value.uri === 'string' && value.uri.length > 0) return value;
  if (typeof value === 'string' && value.length > 0) return headers ? { uri: value, headers } : { uri: value };
  return null;
}
