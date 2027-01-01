// -----------------------------------------------------------------------------
// The two requests of a read: the page listing the files of the day, then the
// newest file (every station, 1-minute records). Node 22+ ships `fetch`: no
// dependency.
//
// Every request carries a timeout (body included), the User-Agent of the
// integration, and a bound on the body: a server sending something huge is
// cut before it fills the container. An error answer is read (bounded) and
// dropped, whatever its Content-Type.
//
// The name of a file carries the local hour of Slovakia, which comes twice on
// the night summer time ends: the newest file is chosen by its modification
// date in the listing, never by its name.
// -----------------------------------------------------------------------------

import {
  DATA_URL,
  HTTP_TIMEOUT,
  MAX_BODY,
  MAX_ERROR_BODY,
  MAX_LISTING,
  PAUSE_MAX,
  TIME_ZONE,
  USER_AGENT,
} from './constants.js';

/**
 * A failed read. `kind`:
 *   limited   429
 *   server    5xx
 *   refused   401 / 403 (SHMU may block a client that loads its server)
 *   http      another status
 *   missing   404 / 410
 *   answer    a 2xx that is not the expected file (HTML, cut, empty...)
 *   ahead     every measurement is dated after the clock of this machine
 *   network   DNS, refused, timeout, a body too large...
 * `retryAfterMs`: the Retry-After of the answer, if any.
 */
export class SourceError extends Error {
  constructor(kind, detail = kind, retryAfterMs = undefined) {
    super(`opendata.shmu.sk: ${detail}`);
    this.name = 'SourceError';
    this.kind = kind;
    this.retryAfterMs = retryAfterMs;
  }
}

/**
 * Retry-After: seconds, or an HTTP date (compared with the Date header of the
 * same answer when it has one, so a server clock ahead is no longer pause).
 * Capped to PAUSE_MAX; undefined when absent or unreadable.
 */
export function retryAfterMs(value, dateHeader, wallNow) {
  if (value === null || value === undefined || String(value).trim() === '') {
    return undefined;
  }
  const text = String(value).trim();
  if (/^[0-9]{1,9}$/.test(text)) {
    return Math.min(PAUSE_MAX, Number(text) * 1000);
  }
  const at = Date.parse(text);
  if (!Number.isFinite(at)) {
    return undefined;
  }
  const served = Date.parse(dateHeader ?? '');
  const reference = Number.isFinite(served) ? served : wallNow;
  return Math.min(PAUSE_MAX, Math.max(0, at - reference));
}

const reasonOf = (err) =>
  err?.name === 'TimeoutError' || err?.name === 'AbortError'
    ? 'timeout'
    : String(err?.cause?.code ?? err?.code ?? 'failed').slice(0, 40);

/** Read at most `maxBytes` of the body; past it, the read stops and fails. */
export async function readBounded(response, maxBytes) {
  const declared = Number(response.headers?.get?.('content-length'));
  if (Number.isFinite(declared) && declared > maxBytes) {
    await response.body?.cancel?.().catch(() => {});
    throw new SourceError('network', 'answer too large');
  }
  if (!response.body?.getReader) {
    const text = await response.text();
    if (Buffer.byteLength(text) > maxBytes) {
      throw new SourceError('network', 'answer too large');
    }
    return text;
  }
  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel().catch(() => {});
      throw new SourceError('network', 'answer too large');
    }
    chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks).toString('utf8');
}

const kindOf = (status) => {
  if (status === 429) {
    return 'limited';
  }
  if (status >= 500) {
    return 'server';
  }
  if (status === 401 || status === 403) {
    return 'refused';
  }
  return status === 404 || status === 410 ? 'missing' : 'http';
};

/** One GET, bounded in time and size: its text, or a SourceError. */
export async function getText(
  url,
  { fetchImpl = globalThis.fetch, wallNow = Date.now, accept, maxBytes, timeout = HTTP_TIMEOUT },
) {
  try {
    const response = await fetchImpl(url, {
      headers: { 'User-Agent': USER_AGENT, Accept: accept },
      redirect: 'error',
      signal: AbortSignal.timeout(timeout),
    });
    if (response.status < 200 || response.status > 299) {
      // Read (bounded) and dropped, so the connection is freed.
      await readBounded(response, MAX_ERROR_BODY).catch(() => {});
      const retry = retryAfterMs(
        response.headers?.get?.('retry-after'),
        response.headers?.get?.('date'),
        wallNow(),
      );
      throw new SourceError(kindOf(response.status), `http ${response.status}`, retry);
    }
    return await readBounded(response, maxBytes);
  } catch (err) {
    throw err instanceof SourceError ? err : new SourceError('network', reasonOf(err));
  }
}

const slovakDay = new Intl.DateTimeFormat('en-CA', {
  timeZone: TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/**
 * The folders to look into, newest first: the day in Slovakia, then the day
 * before (just after midnight the new folder may not be there yet).
 */
export function dayFolders(now) {
  const today = slovakDay.format(new Date(now)).replace(/[^0-9]/g, '');
  // Noon UTC minus a day: the calendar day before, summer time or not.
  const noon = Date.UTC(
    Number(today.slice(0, 4)),
    Number(today.slice(4, 6)) - 1,
    Number(today.slice(6, 8)) - 1,
    12,
  );
  return [today, new Date(noon).toISOString().slice(0, 10).replaceAll('-', '')];
}

/**
 * The newest file of a listing page: `{ name, modified }`, null when the page
 * lists none. Only names of the expected form are kept, so that nothing of
 * the page can lead to another address; an empty file (being written) is
 * skipped. Throws when the page is not a listing.
 */
export function newestFile(html) {
  if (!/<title>Index of \//i.test(html.slice(0, 2_000))) {
    throw new SourceError('answer', 'not a listing');
  }
  let newest = null;
  for (const line of html.split('\n')) {
    const href = /href="([^"]{1,120})"/.exec(line)?.[1];
    const name = href?.replaceAll('%20', ' ');
    if (
      !name ||
      !/^aws1min - [0-9]{4}-[0-9]{2}-[0-9]{2} [0-9]{2}-[0-9]{2}-[0-9]{2}\.json$/.test(name)
    ) {
      continue;
    }
    const cells =
      /([0-9]{4}-[0-9]{2}-[0-9]{2} [0-9]{2}:[0-9]{2})\s{0,9}<\/td><td[^>]{0,40}>\s{0,9}([^<\s]{1,12})/.exec(
        line,
      );
    if (!cells || cells[2] === '0') {
      continue;
    }
    if (!newest || cells[1] > newest.modified) {
      newest = { name, modified: cells[1] };
    }
  }
  return newest;
}

/**
 * Read the newest file. Resolves `{ key, body }`, `key` naming that version
 * of the file; `body` is undefined when it is `lastKey`, the one read before
 * (not downloaded again). Throws a SourceError otherwise.
 */
export async function fetchNewest({ baseUrl = DATA_URL, lastKey, wallNow = Date.now, ...options }) {
  let folder;
  let file = null;
  for (const day of dayFolders(wallNow())) {
    folder = `${baseUrl}${day}/`;
    try {
      const html = await getText(`${folder}?C=M;O=D`, {
        ...options,
        wallNow,
        accept: 'text/html',
        maxBytes: MAX_LISTING,
      });
      file = newestFile(html);
    } catch (err) {
      if (err.kind !== 'missing') {
        throw err;
      }
    }
    if (file) {
      break;
    }
  }
  if (!file) {
    throw new SourceError('missing', 'no file for today nor yesterday');
  }
  const key = `${file.name}|${file.modified}`;
  if (key === lastKey) {
    return { key, body: undefined };
  }
  const text = await getText(`${folder}${encodeURIComponent(file.name)}`, {
    ...options,
    wallNow,
    accept: 'application/json',
    maxBytes: MAX_BODY,
  });
  try {
    return { key, body: JSON.parse(text) };
  } catch {
    throw new SourceError('answer', 'not JSON');
  }
}
