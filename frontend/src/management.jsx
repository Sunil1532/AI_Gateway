import { useState } from 'react';
import { Plus, Copy, RotateCw, Ban, Settings2 } from 'lucide-react';
import {
  api,
  useData,
  useApp,
  Title,
  Data,
  Dialog,
  Table,
  Field,
  Badge,
  csv,
  money,
} from './common';
export { Registry } from './registry';
function useEdit() {
  const [item, edit] = useState(null),
    { refresh, notify } = useApp();
  return {
    item,
    edit,
    close: () => edit(null),
    done: (message, next = null) => {
      edit(next);
      refresh();
      notify(message);
    },
  };
}
function Secret({ value, close }) {
  const { notify } = useApp();
  return (
    <Dialog title="Save your virtual key" close={close}>
      <p>This secret is only available now. Store it in a password manager before closing.</p>
      <code className="secret">{value}</code>
      <button
        type="button"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(value);
            notify('Copied');
          } catch {
            notify('Select the key and copy manually');
          }
        }}
      >
        <Copy />
        Copy key
      </button>
    </Dialog>
  );
}
export function Keys() {
  const state = useData('/admin/keys'),
    { item: k, edit, close, done } = useEdit();
  const url = '/admin/keys/' + k?.id;
  async function save(f) {
    if (!f.name) delete f.name;
    const data = {
      ...f,
      budgetUsd: +f.budgetUsd,
      requestsPerMinute: +f.requestsPerMinute,
      tokensPerMinute: +f.tokensPerMinute,
      maxConcurrent: +f.maxConcurrent,
      allowedModels: csv(f.allowedModels),
      expiresAt: f.expiresAt ? new Date(f.expiresAt + 'Z').toISOString() : null,
      semanticCache: !!f.semanticCache,
    };
    if (k.id) {
      await api.patch(url, data);
      done('Key updated');
    } else done('Key created', { secret: (await api.post('/admin/keys', data)).data.key });
  }
  return (
    <>
      <Title name="Virtual keys" description="Control model access, budgets and traffic limits.">
        <button className="primary" onClick={() => edit({})}>
          <Plus />
          Create key
        </button>
      </Title>
      <section>
        <Data state={state}>
          {(rows) => (
            <Table
              heads={['Key', 'Owner', 'Status', 'Spent / Budget', 'RPM', 'Actions']}
              empty="Create your first virtual key to send requests."
              rows={rows.map((r) => [
                <>
                  {r.name}
                  <small>{r.prefix}????</small>
                </>,
                r.owner,
                <Badge
                  ok={
                    r.status === 'active' && !(r.expiresAt && Date.parse(r.expiresAt) <= Date.now())
                  }
                >
                  {r.status === 'active' && r.expiresAt && Date.parse(r.expiresAt) <= Date.now()
                    ? 'expired'
                    : r.status}
                </Badge>,
                <>
                  {money(r.spentUsd)} / {money(r.budgetUsd)}
                  <small>{r.period}</small>
                </>,
                r.requestsPerMinute,
                r.status !== 'revoked' && (
                  <div className="actions">
                    <button onClick={() => edit(r)}>Configure</button>
                    <button title="Rotate" onClick={() => edit({ ...r, action: 'Rotate' })}>
                      <RotateCw />
                    </button>
                    <button title="Revoke" onClick={() => edit({ ...r, action: 'Revoke' })}>
                      <Ban />
                    </button>
                  </div>
                ),
              ])}
            />
          )}
        </Data>
      </section>
      {k &&
        (k.secret ? (
          <Secret value={k.secret} close={close} />
        ) : k.action ? (
          <Dialog
            close={close}
            title={k.action + ' ' + k.name + '?'}
            label={k.action}
            onSave={async () => {
              if (k.action === 'Rotate')
                done('Key rotated', { secret: (await api.post(url + '/rotate')).data.key });
              else {
                await api.delete(url);
                done('Key revoked');
              }
            }}
          >
            The current secret and its dashboard sessions will immediately stop working. This cannot
            be undone.
          </Dialog>
        ) : (
          <Dialog
            title={k.id ? 'Configure ' + k.name : 'Create virtual key'}
            close={close}
            onSave={save}
            label={k.id ? 'Save changes' : 'Create key'}
          >
            {!k.id && (
              <>
                <Field required label="Key name" name="keyName" />
                <Field required label="Owner email" type="email" name="email" />
                <Field label="Owner name (optional)" name="name" placeholder="Defaults to email" />
              </>
            )}
            <div className="pair">
              <Field
                label="Budget (USD)"
                name="budgetUsd"
                required
                type="number"
                step="0.000001"
                min={k.id ? 0 : 0.000001}
                defaultValue={k.budgetUsd}
              />
              {k.id ? (
                <label>
                  Status
                  <select name="status" defaultValue={k.status}>
                    <option>active</option>
                    <option>suspended</option>
                  </select>
                </label>
              ) : (
                <label>
                  Budget period
                  <select name="period">
                    <option>monthly</option>
                    <option>daily</option>
                    <option>lifetime</option>
                  </select>
                </label>
              )}
              <Field
                label="Requests / min"
                name="requestsPerMinute"
                type="number"
                required
                min="1"
                defaultValue={k.requestsPerMinute || 60}
              />
              <Field
                label="Tokens / min"
                name="tokensPerMinute"
                type="number"
                required
                min="0"
                defaultValue={k.tokensPerMinute || 0}
              />
              <Field
                label="Concurrent requests"
                name="maxConcurrent"
                type="number"
                required
                min="0"
                defaultValue={k.maxConcurrent || 0}
              />
              <Field
                label="Expires (UTC)"
                type="datetime-local"
                name="expiresAt"
                defaultValue={k.expiresAt?.slice(0, 16)}
              />
            </div>
            <small>Zero tokens or concurrency means unlimited.</small>
            <Field
              label="Allowed models"
              name="allowedModels"
              placeholder="Canonical names, comma separated. Blank allows all."
              defaultValue={k.allowedModels?.join(', ')}
            />
            <label className="check">
              <input name="semanticCache" type="checkbox" defaultChecked={k.semanticCache} />
              Semantic cache
            </label>
            <small>
              Sends the last user message to the configured embedding provider. Separate costs may
              apply.
            </small>
          </Dialog>
        ))}
    </>
  );
}
export function People() {
  const state = useData('/admin/users'),
    { item, edit, done, close } = useEdit();
  return (
    <>
      <Title name="Users" description="Manage member identities and dashboard access.">
        <button className="primary" onClick={() => edit({})}>
          <Plus />
          Add user
        </button>
      </Title>
      <section>
        <Data state={state}>
          {(rows) => (
            <Table
              heads={['Name', 'Email', 'Dashboard access', 'Created', '']}
              empty="No users yet"
              rows={rows.map((u) => [
                u.name,
                u.email,
                <Badge ok={u.dashboardAccess !== false}>
                  {u.dashboardAccess === false ? 'Disabled' : 'Member'}
                </Badge>,
                u.createdAt?.slice(0, 10),
                <button onClick={() => edit(u)}>Edit</button>,
              ])}
            />
          )}
        </Data>
      </section>
      {item && (
        <Dialog
          title={item._id ? 'Edit user' : 'Add user'}
          close={close}
          onSave={async (f) => {
            const data = { ...f, dashboardAccess: !!f.dashboardAccess };
            if (item._id) await api.patch('/admin/users/' + item._id, data);
            else await api.post('/admin/users', data);
            done('User saved');
          }}
        >
          <Field label="Name" required name="name" defaultValue={item.name} />
          <Field label="Email" type="email" required name="email" defaultValue={item.email} />
          <label className="check">
            <input
              type="checkbox"
              name="dashboardAccess"
              defaultChecked={item.dashboardAccess !== false}
            />
            Allow member dashboard access
          </label>
          <small>
            Members sign in using a virtual key. Disabling dashboard access leaves API keys active.
            Manage individual permissions under Virtual keys. Administrator access requires the
            server secret.
          </small>
        </Dialog>
      )}
    </>
  );
}
export function Preferences() {
  const state = useData('/admin/settings'),
    metrics = useData('/admin/metrics'),
    { item, edit, done, close } = useEdit();
  return (
    <>
      <Title name="Settings" description="Runtime configuration for the connected gateway." />
      <div className="charts">
        <section>
          <header>
            <h2>Gateway configuration</h2>
          </header>
          <Data state={state}>
            {(d) => (
              <div className="fields">
                <div className="line">
                  <span>Response cache lifetime</span>
                  <button onClick={() => edit(d)}>
                    {d.cacheTtlSeconds} s<Settings2 />
                  </button>
                </div>
                {[
                  [d.embedding, 'Embedding service'],
                  [d.encryption, 'Credential encryption'],
                ].map(([enabled, label]) => (
                  <div key={label} className="line">
                    <span>{label}</span>
                    <Badge ok={enabled}>{enabled ? 'Configured' : 'Not configured'}</Badge>
                  </div>
                ))}
                <small>Provider secrets and encryption settings are managed on the server.</small>
              </div>
            )}
          </Data>
        </section>
        <section>
          <header>
            <h2>Process metrics</h2>
          </header>
          <Data state={metrics}>
            {(d) => (
              <div className="fields">
                {['requests', 'active', 'errors', 'cacheHits', 'uptimeSeconds'].map((k) => (
                  <div className="line" key={k}>
                    <span>{k}</span>
                    {Math.round(d[k])}
                  </div>
                ))}
              </div>
            )}
          </Data>
        </section>
      </div>
      {item && (
        <Dialog
          title="Cache lifetime"
          close={close}
          onSave={async (f) => {
            await api.patch('/admin/settings', { cacheTtlSeconds: +f.ttl });
            done('Lifetime updated');
          }}
        >
          <Field
            label="Lifetime (seconds)"
            name="ttl"
            type="number"
            min="1"
            max="604800"
            required
            defaultValue={item.cacheTtlSeconds}
          />
          <p>
            Applies to new entries on this process until restart. Set CACHE_TTL on the server for a
            permanent change.
          </p>
        </Dialog>
      )}
    </>
  );
}
