'use client';

import { useEffect } from 'react';

// A static export has no server to issue a redirect, so / sends the
// browser on itself. The protected layout at /dashboard is what then
// checks the session.
export default function RootPage() {
  useEffect(() => {
    window.location.replace('/dashboard');
  }, []);

  return null;
}
