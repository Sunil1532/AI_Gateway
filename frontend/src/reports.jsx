import { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowUpRight,
  Activity,
  Database,
  Coins,
  Timer,
  Layers,
  Wallet,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Search,
} from 'lucide-react';
import {
  AreaChart,
  Area,
  CartesianGrid,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  PieChart,
  Pie,
  Cell,
} from 'recharts';
import { useApp, useData, Data, Table, Title, money, number, Empty, Badge, Dialog } from './common';
const colors = ['#0aad8e', '#6175ed', '#f6a541', '#ba75e1', '#ec718a', '#4197c9'];
function Period({ days, set }) {
  return (
    <label className="period">
      <CalendarDays />
      <select aria-label="Date range" value={days} onChange={(e) => set(+e.target.value)}>
        {[1, 7, 30, 90].map((n) => (
          <option key={n} value={n}>
            {n === 1 ? 'Today' : 'Last ' + n + ' days'}
          </option>
        ))}
      </select>
    </label>
  );
}
function useReport() {
  return useApp().admin ? '/admin/reports/' : '/me/reports/';
}
function Stats({ total: t }) {
  const values = [
    [Activity, 'Total requests', number(t.requests)],
    [Wallet, 'Total spend', money(t.cost / 1e6)],
    [Coins, 'Est. savings', money((t.baseline - t.cost) / 1e6)],
    [Layers, 'Tokens', number(t.tokens)],
    [Database, 'Cache hit rate', t.requests ? ((t.hits / t.requests) * 100).toFixed(1) + '%' : '?'],
    [Timer, 'Avg. latency', t.requests ? Math.round(t.latency) + ' ms' : '?'],
  ];
  return (
    <div className="stats">
      {values.map(([I, name, value], i) => (
        <section key={name}>
          <span>
            <I style={{ color: colors[i] }} />
            {name}
          </span>
          <strong>{value}</strong>
        </section>
      ))}
    </div>
  );
}
function Trend({ data, days, analytics }) {
  const [metric, change] = useState(analytics ? 'Spend' : 'Requests');
  const series = Array.from({ length: days }, (_, i) => {
    const date = new Date(Date.now() - (days - 1 - i) * 86400000).toISOString().slice(0, 10);
    const r = data.days.find((d) => d._id === date);
    return {
      date: date.slice(5),
      Requests: r?.requests || 0,
      Spend: (r?.cost || 0) / 1e6,
      Tokens: r?.tokens || 0,
    };
  });
  return (
    <section>
      <header>
        <h2>Usage trends</h2>
        <select aria-label="Chart metric" value={metric} onChange={(e) => change(e.target.value)}>
          {['Requests', 'Spend', 'Tokens'].map((m) => (
            <option key={m}>{m}</option>
          ))}
        </select>
      </header>
      {data.days.length ? (
        <div className="chart">
          <ResponsiveContainer>
            <AreaChart data={series} margin={{ top: 12, right: 18, left: 0, bottom: 4 }}>
              <defs>
                <linearGradient id="shade" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor={colors[0]} stopOpacity=".3" />
                  <stop offset="100%" stopColor={colors[0]} stopOpacity=".01" />
                </linearGradient>
              </defs>
              <CartesianGrid vertical={false} stroke="var(--line)" strokeDasharray="4 4" />
              <XAxis dataKey="date" axisLine={false} tickLine={false} minTickGap={20} />
              <YAxis
                width={66}
                axisLine={false}
                tickLine={false}
                tickFormatter={(v) => (metric === 'Spend' ? money(v) : number(v))}
              />
              <Tooltip
                contentStyle={{
                  background: 'var(--panel)',
                  border: '1px solid var(--line)',
                  borderRadius: 8,
                }}
                formatter={(v) => (metric === 'Spend' ? money(v) : number(v))}
              />
              <Area
                isAnimationActive={false}
                dataKey={metric}
                type="monotone"
                stroke={colors[0]}
                strokeWidth={2.5}
                fill="url(#shade)"
                dot={days === 1}
              />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      ) : (
        <Empty>Send a request in the Playground to see usage.</Empty>
      )}
    </section>
  );
}
function Mix({ models }) {
  const rows = models.slice(0, 4);
  if (models.length > 4)
    rows.push({ _id: 'Others', requests: models.slice(4).reduce((n, x) => n + x.requests, 0) });
  return (
    <section>
      <header>
        <h2>Model usage</h2>
        <small>Requests</small>
      </header>
      {!rows.length ? (
        <Empty />
      ) : (
        <div className="mix">
          <PieChart width={150} height={150}>
            <Pie
              isAnimationActive={false}
              data={rows}
              dataKey="requests"
              nameKey="_id"
              innerRadius={49}
              outerRadius={69}
              paddingAngle={2}
              stroke="none"
            >
              {rows.map((x, i) => (
                <Cell key={i} fill={colors[i]} />
              ))}
            </Pie>
          </PieChart>
          <div>
            {rows.map((m, i) => (
              <div className="line" key={i}>
                <i style={{ background: colors[i] }} />
                <span className="truncate">{m._id || 'Unknown'}</span>
                <b>{number(m.requests)}</b>
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
export function Overview({ analytics = false }) {
  const [days, set] = useState(7),
    path = useReport(),
    state = useData(path + 'summary?days=' + days);
  return (
    <>
      <Title
        name={analytics ? 'Analytics' : 'Overview'}
        description={
          analytics
            ? 'Compare costs, model traffic and cache performance.'
            : 'Gateway activity and spending across ' +
              (path.startsWith('/me') ? 'your virtual key.' : 'all virtual keys.')
        }
      >
        <Period days={days} set={set} />
      </Title>
      <Data state={state}>
        {(d) => (
          <div className="stack">
            <Stats total={d.total[0] || {}} />
            <div className="charts">
              <Trend {...{ days, data: d, analytics }} />
              <Mix models={d.models} />
            </div>
            {analytics ? (
              <>
                {['providers', 'models'].map((name) => (
                  <section key={name}>
                    <header>
                      <h2>{name === 'providers' ? 'Provider comparison' : 'Model performance'}</h2>
                    </header>
                    <Table
                      heads={[
                        name === 'providers' ? 'Provider' : 'Model',
                        'Requests',
                        'Tokens',
                        'Spend',
                        'Cache hits',
                        'Semantic hits',
                        'Avg. latency',
                      ]}
                      rows={d[name].map((m) => [
                        m._id || 'Unknown',
                        number(m.requests),
                        number(m.tokens),
                        money(m.cost / 1e6),
                        m.hits,
                        m.semantic,
                        Math.round(m.latency) + ' ms',
                      ])}
                    />
                  </section>
                ))}
              </>
            ) : (
              <History days={days} recent />
            )}
            <small>
              UTC calendar days ? Settled usage only. Savings compare actual and baseline prices.
            </small>
          </div>
        )}
      </Data>
    </>
  );
}
function History({ days, recent = false }) {
  const [q, search] = useState(''),
    [term, setTerm] = useState(''),
    [filter, select] = useState(''),
    [page, go] = useState(1),
    [row, inspect] = useState();
  useEffect(() => {
    const timer = setTimeout(() => {
      setTerm(q);
      go(1);
    }, 250);
    return () => clearTimeout(timer);
  }, [q]);
  const state = useData(
    useReport() + 'logs?' + new URLSearchParams({ days, page, filter, q: term }),
  );
  return (
    <section>
      {recent ? (
        <header>
          <h2>Recent requests</h2>
          <Link to="/logs">
            View all <ArrowUpRight />
          </Link>
        </header>
      ) : (
        <header>
          <label className="search">
            <Search />
            <input
              placeholder="Search model, provider or request ID"
              value={q}
              maxLength={150}
              onChange={(e) => search(e.target.value)}
            />
          </label>
          <select
            aria-label="Filter requests"
            value={filter}
            onChange={(e) => {
              select(e.target.value);
              go(1);
            }}
          >
            <option value="">All requests</option>
            <option value="hit">Cache hit</option>
            <option value="miss">Cache miss</option>
            <option value="estimated">Estimated</option>
            <option value="incomplete">Incomplete</option>
          </select>
        </header>
      )}
      <Data state={state}>
        {(d) => (
          <>
            <Table
              heads={['Model', 'Provider', 'Cache', 'Tokens', 'Cost', 'Latency', 'Time (UTC)']}
              empty="No matching requests"
              rows={d.rows.slice(0, recent ? 5 : 15).map((r) => [
                <button className="link" onClick={() => inspect(r)}>
                  {r.resolvedModel || r.requestedModel}
                </button>,
                r.provider || '?',
                <Badge ok={r.cacheHit}>
                  {r.semanticHit ? 'Semantic' : r.cacheHit ? 'Hit' : 'Miss'}
                </Badge>,
                number(r.totalTokens),
                (r.estimated ? '~ ' : '') + money(r.costMicros / 1e6),
                r.latencyMs + ' ms',
                r.createdAt.slice(5, 19).replace('T', ' '),
              ])}
            />
            {!recent && (
              <footer>
                <span className="grow">
                  {d.total} requests ? Page {page}
                </span>
                <button aria-label="Previous" disabled={page === 1} onClick={() => go(page - 1)}>
                  <ChevronLeft />
                </button>
                <button
                  aria-label="Next"
                  disabled={page * 15 >= d.total}
                  onClick={() => go(page + 1)}
                >
                  <ChevronRight />
                </button>
              </footer>
            )}
          </>
        )}
      </Data>
      {row && (
        <Dialog title="Request details" close={() => inspect(null)}>
          {Object.entries(row).map(([k, v]) => (
            <div className="line" key={k}>
              <small>{k}</small>
              <code>{String(v)}</code>
            </div>
          ))}
        </Dialog>
      )}
    </section>
  );
}
export function Logs() {
  const [days, set] = useState(30);
  return (
    <>
      <Title
        name="Request logs"
        description="Select a model in the table to inspect request metadata."
      >
        <Period days={days} set={set} />
      </Title>
      <History key={days} days={days} />
    </>
  );
}
