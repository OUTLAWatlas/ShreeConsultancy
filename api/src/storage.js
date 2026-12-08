// R2 object storage.
//
// The bucket is bound to the Worker directly (see wrangler.toml), so there
// are no credentials to configure and no S3 SDK to bundle — env.BUCKET is
// the client. The bucket stays private: downloads go out as a short-lived
// signed URL pointing at this Worker's own /files/raw route (see
// src/index.js), never a public bucket policy.

// Object keys are built from untrusted filenames, so reduce one to a plain
// basename before anything else — a browser can send "../../etc/passwd",
// and while R2 keys are flat strings (so slashes alone can't traverse), it
// costs nothing to never let those segments into the key at all.
export function safeKeySegment(filename) {
  const base = String(filename).split(/[\\/]/).pop() || '';
  const cleaned = base
    .replace(/[^\w.\- ]+/g, '_') // anything exotic becomes an underscore
    .replace(/\.{2,}/g, '.') // collapse dot runs, so no ".." survives
    .replace(/^[.\-]+/, '') // no leading dot (hidden files) or dash
    .replace(/\s+/g, '-')
    .slice(0, 120);
  return cleaned || 'file';
}

export function buildKey(projectId, filename) {
  return `projects/${projectId}/${Date.now()}-${safeKeySegment(filename)}`;
}
