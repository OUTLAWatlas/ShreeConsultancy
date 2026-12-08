'use client';

import { useEffect, useState } from 'react';
import { api } from './api';

// Loads one collection from the API on mount.
//
// This is what replaced the server components that used to fetch on the
// server and pass rows down as props. Returns the setter too, because
// several tabs update a row optimistically and then reconcile.
//
// `rows` is null until the first response lands, so a caller can tell
// "still loading" from "loaded, and there is nothing".
export function useResource(path, shape) {
  const [rows, setRows] = useState(null);
  const [loadError, setLoadError] = useState('');

  useEffect(() => {
    let cancelled = false;

    api(path)
      .then(async (res) => {
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || 'Could not load this.');
        return data;
      })
      .then((data) => {
        if (!cancelled) setRows(shape(data));
      })
      .catch((err) => {
        // Show an empty table plus the reason, rather than a spinner that
        // never resolves.
        if (!cancelled) {
          setRows([]);
          setLoadError(err.message);
        }
      });

    return () => {
      cancelled = true;
    };
    // `shape` is an inline function at every call site, so it is
    // deliberately not a dependency — the path is what identifies the
    // request.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path]);

  return [rows, setRows, loadError];
}
