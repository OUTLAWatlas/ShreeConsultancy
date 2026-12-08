// Every call this app makes to the API Worker goes through here.
//
// There is no server in front of this app any more, so there is no
// server-to-server API key to attach — the session cookie the Worker set
// at login is the whole credential, and `credentials: 'include'` is what
// sends it cross-origin.
export const API_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8787';

export async function api(path, options = {}) {
  const res = await fetch(`${API_URL}${path}`, { ...options, credentials: 'include' });

  // A 401 outside /auth means the 8-hour session ran out mid-use. Bounce
  // here rather than letting every component invent its own wording for
  // it. /auth is excluded because a failed sign-in is also a 401, and
  // redirecting to /login from /login is a loop.
  if (res.status === 401 && !path.startsWith('/auth/')) {
    window.location.href = '/login';
  }

  return res;
}
