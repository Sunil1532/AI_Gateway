import { useState, useEffect, useContext, createContext, useRef } from 'react';
import axios from 'axios';
import { X, Inbox, AlertCircle } from 'lucide-react';
export const base = (import.meta.env.VITE_API_URL || '/api').replace(/\/$/, '');
export const api = axios.create({ baseURL: base, timeout: 20000 });
export const AppContext = createContext(null);
export const useApp = () => useContext(AppContext);
export const errorText = (e) => e.response?.data?.error || e.message || 'Request failed';
export const money = (n) =>
  Number(n || 0).toLocaleString('en-US', {
    style: 'currency',
    currency: 'USD',
    maximumFractionDigits: 6,
  });
export const number = (n) => Number(n || 0).toLocaleString('en-US');
export const csv = (s) =>
  s
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean);
export function useData(path) {
  const { revision } = useApp(),
    [state, set] = useState({});
  useEffect(() => {
    const controller = new AbortController();
    if (path)
      api
        .get(path, { signal: controller.signal })
        .then(({ data }) => set({ path, data }))
        .catch((e) => {
          if (!controller.signal.aborted) set({ path, error: errorText(e) });
        });
    return () => controller.abort();
  }, [path, revision]);
  return state.path === path ? state : {};
}
export function Data({ state, children }) {
  const { refresh } = useApp();
  if (state.error)
    return (
      <div className="empty">
        <AlertCircle />
        {state.error}
        <button onClick={refresh}>Retry</button>
      </div>
    );
  return state.data ? (
    children(state.data)
  ) : (
    <div className="grid gap-3">
      {[1, 2, 3].map((i) => (
        <div className="skeleton" key={i} />
      ))}
    </div>
  );
}
export function Empty({ children }) {
  return (
    <div className="empty">
      <Inbox size={24} />
      {children || 'No activity in this period'}
    </div>
  );
}
export function Dialog({ title, close, children, onSave, label = 'Save changes' }) {
  const ref = useRef(),
    [busy, set] = useState(false),
    [error, fail] = useState('');
  useEffect(() => {
    ref.current.showModal();
  }, []);
  async function submit(e) {
    e.preventDefault();
    set(true);
    fail('');
    try {
      await onSave(Object.fromEntries(new FormData(e.currentTarget)));
    } catch (err) {
      fail(errorText(err));
    } finally {
      set(false);
    }
  }
  return (
    <dialog
      ref={ref}
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) close();
      }}
      aria-label={title}
    >
      <form onSubmit={submit}>
        <header>
          <h2>{title}</h2>
          <button type="button" aria-label="Close" disabled={busy} onClick={close}>
            <X />
          </button>
        </header>
        <div className="fields">{children}</div>
        {error && <p role="alert">{error}</p>}
        <footer>
          <button disabled={busy} type="button" onClick={close}>
            {onSave ? 'Cancel' : 'Done'}
          </button>
          {onSave && (
            <button className="primary" disabled={busy}>
              {busy ? 'Saving?' : label}
            </button>
          )}
        </footer>
      </form>
    </dialog>
  );
}
export function Field({ label, ...props }) {
  return (
    <label>
      {label}
      <input {...props} />
    </label>
  );
}
export function Table({ heads, rows, empty }) {
  return rows.length ? (
    <div className="scroll">
      <table>
        <thead>
          <tr>
            {heads.map((h) => (
              <th key={h}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <tr key={i}>
              {row.map((cell, j) => (
                <td key={j}>{cell}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  ) : (
    <Empty>{empty}</Empty>
  );
}
export function Badge({ children, ok = true }) {
  return <span className={ok ? 'badge' : 'badge muted'}>{children}</span>;
}
export function Title({ name, description, children }) {
  return (
    <div className="title">
      <div>
        <h1>{name}</h1>
        <p>{description}</p>
      </div>
      <div className="actions">{children}</div>
    </div>
  );
}
