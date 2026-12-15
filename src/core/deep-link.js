/**
 * Parse the `file` query parameter of a deep link into everything the viewer
 * needs: the address to fetch, the bundle-relative path used for rendering,
 * and the base URL used to resolve sibling assets.
 *
 * Absolute POSIX paths, Windows drive paths and file:// URLs are accepted. A
 * relative path is ambiguous without a picker, so it is rejected.
 */
import { safeDecode, toPosix } from './paths.js';

const WINDOWS_DRIVE_RE = /^[a-zA-Z]:[\\/]/;

export function parseFileArgument(value) {
  const raw = String(value ?? '').trim();
  if (!raw) return null;

  let url;
  if (/^file:/i.test(raw)) {
    try {
      url = new URL(raw);
    } catch {
      return null;
    }
  } else if (toPosix(raw).startsWith('//')) {
    url = uncUrl(raw);
    if (!url) return null;
  } else {
    const pathname = absolutePathname(raw);
    if (!pathname) return null;
    try {
      url = new URL(`file://${encodePathname(pathname)}`);
    } catch {
      return null;
    }
  }

  if (url.protocol !== 'file:') return null;

  const path = safeDecode(url.pathname);
  if (!path || path.endsWith('/')) return null;

  return { url: url.href, path, baseUrl: new URL('.', url).href };
}

function absolutePathname(value) {
  const posix = toPosix(value);
  if (WINDOWS_DRIVE_RE.test(value) || WINDOWS_DRIVE_RE.test(posix)) {
    return `/${posix.replace(/^\/+/, '')}`;
  }
  return posix.startsWith('/') ? posix : null;
}

/**
 * Turn a `\\server\share\file` UNC path into a file URL whose host is the
 * server, so sibling assets resolve against that share.
 */
function uncUrl(value) {
  const [host, ...segments] = toPosix(value).slice(2).split('/');
  if (!host) return null;
  const path = segments.map((segment) => encodeURIComponent(segment)).join('/');
  try {
    return new URL(`file://${encodeURIComponent(host)}/${path}`);
  } catch {
    return null;
  }
}

/**
 * Percent-encode every segment so spaces, `#` and `?` survive in file names.
 * A Windows drive segment keeps its colon.
 */
function encodePathname(pathname) {
  return pathname
    .split('/')
    .map((segment, index) => {
      if (index === 0) return '';
      if (index === 1 && /^[a-zA-Z]:$/.test(segment)) return segment;
      return encodeURIComponent(segment);
    })
    .join('/');
}
