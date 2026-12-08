'use client';

import { useEffect, useState } from 'react';
import { api } from '../../lib/api';
import AppShell from '../../components/AppShell';
import { RoleProvider } from '../../components/RoleContext';

// This route group covers every authenticated tab (dashboard, tenders,
// invoices, team). Next middleware used to turn away unauthenticated
// requests before the HTML was ever served; in a static export there is
// no server to do that, so the check happens here, on mount, against the
// API Worker — which is also the only thing that can answer it, since the
// session cookie is httpOnly.
//
// This is a routing affordance, not access control: the shell markup is
// public either way. Nothing in it is client data, and every request for
// actual data is refused by the Worker without a valid session.
export default function ProtectedLayout({ children }) {
  const [user, setUser] = useState(null);

  useEffect(() => {
    api('/auth/me')
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error('Not signed in'))))
      .then((data) => setUser(data.user))
      .catch(() => {
        window.location.href = '/login';
      });
  }, []);

  if (!user) {
    return <p className="p-6 text-xs text-fg/30">checking session…</p>;
  }

  return (
    <RoleProvider role={user.role}>
      <AppShell email={user.email} role={user.role}>
        {children}
      </AppShell>
    </RoleProvider>
  );
}
