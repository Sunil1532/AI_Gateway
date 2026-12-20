import { useState, useEffect, lazy, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import {
  BrowserRouter,
  Routes,
  Route,
  NavLink,
  Navigate,
  useLocation,
  useNavigate,
} from 'react-router-dom';
import {
  LayoutDashboard,
  Box,
  Cable,
  Users,
  KeyRound,
  ScrollText,
  ChartNoAxesCombined,
  SquareTerminal,
  Settings,
  Sun,
  Moon,
  LogOut,
  RefreshCw,
  Menu,
  ArrowRight,
  Layers,
  ChevronRight,
  ShieldCheck,
  UserRound,
  Check,
  X,
} from 'lucide-react';
import { api, errorText, AppContext } from './common';
const Overview = lazy(() => import('./reports').then((m) => ({ default: m.Overview })));
const Logs = lazy(() => import('./reports').then((m) => ({ default: m.Logs })));
import { Registry, Keys, People, Preferences } from './management';
import Playground from './playground';
import '@fontsource-variable/inter';
import './style.css';
const pages = [
  ['overview', 'Overview', LayoutDashboard, <Overview />],
  ['analytics', 'Analytics', ChartNoAxesCombined, <Overview analytics />],
  ['logs', 'Request logs', ScrollText, <Logs />],
  ['playground', 'AI Playground', SquareTerminal, <Playground />],
  ['providers', 'Providers', Cable, <Registry providers />],
  ['models', 'Models', Box, <Registry />],
  ['keys', 'Virtual keys', KeyRound, <Keys />],
  ['users', 'Users', Users, <People />],
  ['settings', 'Settings', Settings, <Preferences />],
];
function Brand() {
  return (
    <div className="brand">
      <b>
        <Layers size={23} />
      </b>
      Relay <span>AI Gateway</span>
    </div>
  );
}
function Diagram() {
  return (
    <svg viewBox="0 0 560 340" className="diagram" aria-hidden="true">
      <defs>
        <pattern id="grid" width="48" height="28" patternUnits="userSpaceOnUse">
          <path d="M0 0L48 28M48 0L0 28" stroke="#8cf6df" opacity=".09" fill="none" />
        </pattern>
        <linearGradient id="glass" x2="1" y2="1">
          <stop stopColor="#27bea6" />
          <stop offset="1" stopColor="#093f43" />
        </linearGradient>
      </defs>
      <rect width="560" height="340" fill="url(#grid)" />
      {[0, 1, 2].map((i) => (
        <g key={i}>
          <path
            d={'M280 172 L' + (402 + i * 42) + ' ' + (102 + i * 24) + ' V' + (62 + i * 24)}
            fill="none"
            stroke="#66dec4"
            strokeWidth="2"
          />
          <circle cx={402 + i * 42} cy={62 + i * 24} r="5" fill="#96ffe4" />
        </g>
      ))}
      <path d="M35 254L110 211L154 236L280 164" stroke="#7affdf" strokeWidth="2" fill="none" />
      <circle cx="35" cy="254" r="5" fill="#9cfce9" />
      {[74, 37, 0].map((y) => (
        <g key={y} transform={'translate(0 ' + y + ')'}>
          <path d="M165 138L280 72L395 138V151L280 217L165 151Z" stroke="#5ed3bb" fill="#105054" />
          <path
            d="M165 138L280 72L395 138L280 204Z"
            fill="url(#glass)"
            stroke="#a4ffed"
            strokeWidth="1.5"
          />
          <path d="M190 138L280 87L370 138L280 189Z" fill="none" stroke="#a4ffed" opacity=".35" />
          <circle cx="186" cy="157" r="2.5" fill="#aeffe7" />
        </g>
      ))}
      <path
        d="M242 139L280 117L318 139L280 161Z M259 139L280 151L301 139L280 127Z"
        fill="#d1fff6"
        fillRule="evenodd"
      />
    </svg>
  );
}
function Login({ login, theme }) {
  const [role, set] = useState('admin'),
    [error, fail] = useState(''),
    [busy, wait] = useState(false);
  async function submit(e) {
    e.preventDefault();
    wait(true);
    fail('');
    try {
      const { data } = await api.post('/auth/' + role, null, {
        headers: { Authorization: 'Bearer ' + e.target.secret.value.trim() },
      });
      login({ ...data, until: Date.now() + data.expiresIn * 1000 });
    } catch (e) {
      fail(errorText(e));
    } finally {
      wait(false);
    }
  }
  return (
    <main className="login">
      <section>
        <Brand />
        <Diagram />
        <div>
          <h1>AI gateway console</h1>
          <p>Manage model routing, monitor spend and trace requests.</p>
        </div>
      </section>
      <article>
        {theme}
        <form onSubmit={submit}>
          <div className="lg:hidden mb-8">
            <Brand />
          </div>
          <h1>Sign in</h1>
          <p>Choose your access level to continue.</p>
          <div className="tabs">
            {[
              ['admin', 'Administrator', ShieldCheck],
              ['user', 'Member', UserRound],
            ].map(([id, label, I]) => (
              <button
                type="button"
                key={id}
                aria-pressed={id === role}
                disabled={busy}
                onClick={() => {
                  set(id);
                  fail('');
                }}
              >
                <I />
                {label}
              </button>
            ))}
          </div>
          <label>
            {role === 'admin' ? 'Admin secret' : 'Virtual key'}
            <input
              key={role}
              type="password"
              autoComplete="off"
              name="secret"
              placeholder={role === 'admin' ? 'Enter your admin secret' : 'gw_????????'}
              required
            />
          </label>
          {error && <p role="alert">{error}</p>}
          <button className="primary w-full" disabled={busy}>
            {busy ? 'Signing in?' : 'Sign in'}
            <ArrowRight />
          </button>
          <small>Sessions expire after 15 minutes.</small>
        </form>
      </article>
    </main>
  );
}
function App() {
  const [session, set] = useState(() => JSON.parse(sessionStorage.getItem('relay') || 'null')),
    [dark, toggle] = useState(localStorage.theme === 'dark'),
    [open, menu] = useState(false),
    [revision, bump] = useState(0),
    [toast, notify] = useState(''),
    [health, status] = useState(null);
  const { pathname } = useLocation(),
    go = useNavigate();
  function login(s) {
    sessionStorage.setItem('relay', JSON.stringify(s));
    set(s);
    go(s ? '/overview' : '/login', { replace: true });
  }
  useEffect(() => {
    document.documentElement.classList.toggle('dark', dark);
    localStorage.theme = dark ? 'dark' : 'light';
  }, [dark]);
  useEffect(() => {
    menu(false);
  }, [pathname]);
  useEffect(() => {
    const t = setTimeout(() => notify(''), 3500);
    return () => clearTimeout(t);
  }, [toast]);
  useEffect(() => {
    if (!session) return;
    const timer = setTimeout(() => login(null), Math.max(0, session.until - Date.now()));
    const id = api.interceptors.response.use(null, (e) => {
      if ([401, 403].includes(e.response?.status) && !e.config?.external) login(null);
      return Promise.reject(e);
    });
    return () => {
      clearTimeout(timer);
      api.interceptors.response.eject(id);
    };
  }, [session]);
  useEffect(() => {
    if (session)
      api
        .get('/health')
        .then((r) => status(r.data))
        .catch(() => status(false));
  }, [revision, session]);
  const theme = (
    <button aria-label="Switch theme" onClick={() => toggle(!dark)}>
      {dark ? <Sun /> : <Moon />}
    </button>
  );
  if (!session) {
    delete api.defaults.headers.common.Authorization;
    return <Login login={login} theme={theme} />;
  }
  api.defaults.headers.common.Authorization = 'Bearer ' + session.token;
  const admin = session.role === 'admin',
    allowed = admin ? pages : pages.slice(0, 4);
  return (
    <AppContext.Provider
      value={{ admin, session, revision, refresh: () => bump((x) => x + 1), notify }}
    >
      {open && <div className="shade" onClick={() => menu(false)} />}
      <aside className={open ? 'open' : ''}>
        <Brand />
        <nav>
          {allowed.map(([id, name, I], i) => (
            <div key={id}>
              {(i === 0 || i === 4) && <small>{i ? 'Management' : 'Workspace'}</small>}
              <NavLink to={'/' + id}>
                <I />
                {name}
              </NavLink>
            </div>
          ))}
        </nav>
        <div className="identity">
          <b>{admin ? 'AD' : 'ME'}</b>
          <div>
            {admin ? 'Administrator' : 'Member'}
            <small>Gateway console</small>
          </div>
          <button aria-label="Sign out" onClick={() => login(null)}>
            <LogOut />
          </button>
        </div>
      </aside>
      <main className="workspace">
        <header>
          <button className="mobile" aria-label="Menu" onClick={() => menu(true)}>
            <Menu />
          </button>
          <span>Workspace</span>
          <ChevronRight />
          {allowed.find((p) => pathname === '/' + p[0])?.[1]}
          <div className="grow" />
          <div className={health?.redis === 'up' ? 'health' : 'health offline'}>
            {health === null
              ? 'Checking'
              : health?.redis === 'up'
                ? 'Gateway online'
                : health
                  ? 'Redis offline'
                  : 'Offline'}
          </div>
          <button aria-label="Refresh" onClick={() => bump((x) => x + 1)}>
            <RefreshCw />
          </button>
          {theme}
        </header>
        <div className="content">
          <Suspense fallback={<div className="skeleton" />}>
            <Routes>
              {allowed.map(([id, , , page]) => (
                <Route key={id} path={'/' + id} element={<div key={id}>{page}</div>} />
              ))}
              <Route path="*" element={<Navigate to="/overview" replace />} />
            </Routes>
          </Suspense>
        </div>
      </main>
      {toast && (
        <div className="toast" role="status">
          <Check />
          {toast}
          <button onClick={() => notify('')}>
            <X />
          </button>
        </div>
      )}
    </AppContext.Provider>
  );
}
createRoot(document.getElementById('root')).render(
  <BrowserRouter>
    <App />
  </BrowserRouter>,
);
