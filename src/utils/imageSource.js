// One rule for an <Image> source that may be a bundled image (a module number from require()) or a web address
// (owner 2026-12-18: gathering cover fallbacks ship inside the app). Number = the bundled image as is; non-empty string =
// { uri } (+ headers when given); anything else = null (render no image).
export function imageSource(value, headers) {
  if (typeof value === 'number') return value;
  if (typeof value === 'string' && value.length > 0) return headers ? { uri: value, headers } : { uri: value };
  return null;
}
