const MIDI_EXT_RE = /\.(mid|midi|kar)$/i;
const VALID_ID_RE = /^[a-zA-Z0-9_-]{10,80}$/;

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Range',
  'Access-Control-Expose-Headers': 'Content-Length, Content-Range, Accept-Ranges, ETag, Content-Disposition'
};

function decodeHtmlEntities(str) {
  return str
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => {
      const cp = Number(n);
      return cp >= 0 && cp <= 0x10FFFF ? String.fromCodePoint(cp) : '';
    })
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => {
      const cp = parseInt(h, 16);
      return cp >= 0 && cp <= 0x10FFFF ? String.fromCodePoint(cp) : '';
    })
    .replace(/&amp;/g, '&');
}

function parseDriveEntries(html) {
  const files = [];
  const seen = new Set();
  const chunks = html.split('id="entry-');
  for (let i = 1; i < chunks.length; i++) {
    const chunk = chunks[i];
    const idMatch = chunk.match(/^([a-zA-Z0-9_-]+)"/);
    const titleMatch = chunk.match(/<div class="flip-entry-title">([^<]+)<\/div>/);
    if (!idMatch || !titleMatch) continue;
    const id = idMatch[1];
    const name = decodeHtmlEntities(titleMatch[1]).trim();
    if (!id || !name || seen.has(id)) continue;
    if (!MIDI_EXT_RE.test(name)) continue;
    seen.add(id);
    files.push({
      id,
      name,
      title: name.replace(/\.[^/.]+$/, '').trim() || name
    });
  }
  return files;
}

async function listViaGoogleApi(folderId, apiKey) {
  const files = [];
  const seen = new Set();
  let pageToken = '';
  for (let page = 0; page < 20; page++) {
    const q = encodeURIComponent(`'${folderId}' in parents and trashed = false`);
    const fields = encodeURIComponent('nextPageToken,files(id,name,size)');
    const tokenPart = pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : '';
    const apiUrl = `https://www.googleapis.com/drive/v3/files?q=${q}&fields=${fields}&pageSize=1000&orderBy=name&key=${encodeURIComponent(apiKey)}${tokenPart}`;
    const resp = await fetch(apiUrl, {
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; StageRhythmBox/1.0)' }
    });
    if (!resp.ok) throw new Error(`Drive API failed (${resp.status})`);
    const data = await resp.json();
    for (const f of data.files || []) {
      if (!f?.id || !f?.name || seen.has(f.id)) continue;
      if (!MIDI_EXT_RE.test(f.name)) continue;
      seen.add(f.id);
      files.push({
        id: f.id,
        name: f.name,
        title: f.name.replace(/\.[^/.]+$/, '').trim() || f.name,
        size: Number(f.size) || 0
      });
    }
    if (!data.nextPageToken) break;
    pageToken = data.nextPageToken;
  }
  return files;
}

function jsonResponse(data, status = 200, cacheSec = 0) {
  const headers = {
    ...CORS_HEADERS,
    'Content-Type': 'application/json; charset=utf-8'
  };
  if (cacheSec > 0) headers['Cache-Control'] = `public, max-age=${cacheSec}`;
  else headers['Cache-Control'] = 'no-store';
  return new Response(JSON.stringify(data), { status, headers });
}

export default {
  async fetch(request, env) {
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return jsonResponse({ error: 'Method not allowed' }, 405);
    }

    const url = new URL(request.url);

    if (url.pathname === '/list' || url.pathname === '/') {
      const folderId = (url.searchParams.get('folderId') || env.DEFAULT_FOLDER_ID || '').trim();
      if (!VALID_ID_RE.test(folderId)) {
        return jsonResponse({ error: 'Invalid folderId' }, 400);
      }

      try {
        let files = null;
        if (env.GOOGLE_API_KEY) {
          try {
            files = await listViaGoogleApi(folderId, env.GOOGLE_API_KEY);
          } catch (_) {
            files = null;
          }
        }
        if (!files) {
          const embedUrl = `https://drive.google.com/embeddedfolderview?id=${encodeURIComponent(folderId)}#list`;
          const upstream = await fetch(embedUrl, {
            headers: { 'User-Agent': 'Mozilla/5.0 (compatible; StageRhythmBox/1.0)' }
          });
          if (!upstream.ok) {
            return jsonResponse({ error: `Drive folder fetch failed (${upstream.status})` }, 502);
          }
          const html = await upstream.text();
          files = parseDriveEntries(html);
        }

        files.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));
        const noCache = url.searchParams.get('nocache') === '1';
        return jsonResponse({
          folderId,
          count: files.length,
          updatedAt: new Date().toISOString(),
          files
        }, 200, noCache ? 0 : 60);
      } catch (err) {
        return jsonResponse({ error: err?.message || 'Failed to read Google Drive folder' }, 500);
      }
    }

    if (url.pathname === '/download') {
      const fileId = (url.searchParams.get('id') || '').trim();
      if (!VALID_ID_RE.test(fileId)) {
        return jsonResponse({ error: 'Invalid file id' }, 400);
      }

      try {
        const dlUrl = `https://drive.usercontent.google.com/download?id=${encodeURIComponent(fileId)}&export=download&confirm=t`;
        const baseHeaders = { 'User-Agent': 'Mozilla/5.0 (compatible; StageRhythmBox/1.0)' };
        const reqHeaders = { ...baseHeaders };
        const range = request.headers.get('Range');
        if (range) reqHeaders['Range'] = range;

        let upstream = await fetch(dlUrl, {
          method: request.method,
          headers: reqHeaders,
          redirect: 'follow'
        });

        const ct = (upstream.headers.get('content-type') || '').toLowerCase();
        if ((upstream.ok || upstream.status === 206) && ct.includes('text/html')) {
          let confirmPageResp = upstream;
          if (request.method === 'HEAD' || range) {
            try { await upstream.body?.cancel(); } catch {}
            confirmPageResp = await fetch(dlUrl, { method: 'GET', headers: baseHeaders, redirect: 'follow' });
          }
          if (!confirmPageResp.ok) {
            return jsonResponse({ error: `Drive confirmation failed (${confirmPageResp.status})` }, 502);
          }
          const html = await confirmPageResp.text();
          const uuidMatch = html.match(/name="uuid"\s+value="([^"]+)"/);
          if (uuidMatch) {
            const confirmedUrl = `https://drive.usercontent.google.com/download?id=${encodeURIComponent(fileId)}&export=download&confirm=t&uuid=${encodeURIComponent(uuidMatch[1])}`;
            upstream = await fetch(confirmedUrl, {
              method: request.method,
              headers: reqHeaders,
              redirect: 'follow'
            });
            const confirmedCt = (upstream.headers.get('content-type') || '').toLowerCase();
            if ((upstream.ok || upstream.status === 206) && confirmedCt.includes('text/html')) {
              try { await upstream.body?.cancel(); } catch {}
              return jsonResponse({ error: 'Drive returned HTML after confirmation (quota exceeded or permission error)' }, 502);
            }
          } else {
            return jsonResponse({ error: 'Drive returned HTML (check sharing permission: Anyone with the link)' }, 502);
          }
        }

        if (!upstream.ok && upstream.status !== 206) {
          const safeStatus = (upstream.status >= 400 && upstream.status <= 599) ? upstream.status : 502;
          return jsonResponse({ error: `Drive download failed (${upstream.status})` }, safeStatus);
        }

        const outHeaders = new Headers(CORS_HEADERS);
        for (const h of ['content-type', 'content-length', 'content-range', 'accept-ranges', 'etag', 'content-disposition']) {
          const val = upstream.headers.get(h);
          if (val) outHeaders.set(h, val);
        }
        outHeaders.set('Cache-Control', 'public, max-age=3600');
        return new Response(upstream.body, {
          status: upstream.status,
          headers: outHeaders
        });
      } catch (err) {
        return jsonResponse({ error: err?.message || 'Download stream failed' }, 500);
      }
    }

    return jsonResponse({ error: 'Not found' }, 404);
  }
};
