import { useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import {
  api,
  Title,
  Table,
  Field,
  Dialog,
  Badge,
  Data,
  useApp,
  useData,
  csv,
  money,
} from './common';
function Editor({ item, close, done }) {
  const [deps, set] = useState(item.deployments || [{ provider: item.provider || 'openai' }]);
  async function save(f) {
    const deployments = deps.map((d, i) => ({
      provider: d.provider,
      model: f['model' + i],
      priority: +f['priority' + i],
      enabled: !!f['enabled' + i],
      inputPerMillion: Math.round(f['in' + i] * 1e6),
      outputPerMillion: Math.round(f['out' + i] * 1e6),
      ...(f['key' + i]
        ? { apiKey: f['key' + i] }
        : d.hasCredential && !f['clear' + i]
          ? { keepCredential: d._id }
          : {}),
    }));
    await api.put('/admin/models/' + encodeURIComponent(f.name), {
      aliases: csv(f.aliases),
      deployments,
    });
    done('Model saved');
  }
  return (
    <Dialog title={item.name ? 'Edit ' + item.name : 'Add model'} close={close} onSave={save}>
      <Field
        label="Model name"
        required
        name="name"
        readOnly={!!item.name}
        defaultValue={item.name}
      />
      <Field
        label="Aliases"
        placeholder="Comma separated"
        name="aliases"
        defaultValue={item.names?.slice(1).join(', ')}
      />
      <small>
        Lower priority numbers run first. Equal priorities rotate. Prices are USD per million
        tokens.
      </small>
      {deps.map((d, i) => (
        <fieldset key={d._id || d.id || 'initial'}>
          <div className="line">
            <b>Deployment {i + 1}</b>
            {deps.length > 1 && (
              <button type="button" onClick={() => set(deps.filter((x) => x !== d))}>
                <Trash2 />
                Remove
              </button>
            )}
          </div>
          <div className="pair">
            <label>
              Provider
              <select
                value={d.provider}
                onChange={(e) =>
                  set(
                    deps.map((x) =>
                      x === d ? { ...x, provider: e.target.value, hasCredential: false } : x,
                    ),
                  )
                }
              >
                {['openai', 'groq', 'gemini'].map((x) => (
                  <option key={x}>{x}</option>
                ))}
              </select>
            </label>
            <Field required name={'model' + i} label="Upstream model" defaultValue={d.model} />
            {['in', 'out'].map((k) => (
              <Field
                key={k}
                label={k === 'in' ? 'Input price' : 'Output price'}
                name={k + i}
                required
                type="number"
                min="0.000001"
                step="0.000001"
                defaultValue={d.model ? d[k + 'putPerMillion'] / 1e6 : ''}
              />
            ))}
            <Field
              required
              name={'priority' + i}
              label="Priority"
              type="number"
              defaultValue={d.priority ?? i}
            />
            <label className="check">
              <input name={'enabled' + i} type="checkbox" defaultChecked={d.enabled !== false} />
              Enabled
            </label>
          </div>
          <Field
            key={d.provider}
            label="Provider API key"
            type="password"
            autoComplete="new-password"
            name={'key' + i}
            placeholder={
              d.hasCredential
                ? 'Leave blank to keep encrypted credential'
                : 'Leave blank to use server credential'
            }
          />
          {d.hasCredential && (
            <label className="check">
              <input type="checkbox" name={'clear' + i} />
              Remove stored credential
            </label>
          )}
        </fieldset>
      ))}
      <button
        type="button"
        disabled={deps.length >= 12}
        onClick={() => set([...deps, { provider: 'openai', id: crypto.randomUUID() }])}
      >
        <Plus />
        Add deployment
      </button>
    </Dialog>
  );
}
export function Registry({ providers = false }) {
  const state = useData('/admin/models'),
    settings = useData('/admin/settings'),
    [item, edit] = useState(null),
    { refresh, notify } = useApp();
  const done = (m) => {
      notify(m);
      edit(null);
      refresh();
    },
    close = () => edit(null);
  return (
    <>
      <Title
        name={providers ? 'Providers' : 'Models'}
        description={
          providers
            ? 'Manage encrypted deployment credentials and circuit status.'
            : 'Define model aliases, pricing and fallback order.'
        }
      >
        <button className="primary" onClick={() => edit({})}>
          <Plus />
          {providers ? 'Add deployment' : 'Add model'}
        </button>
      </Title>
      <Data state={settings}>
        {(cfg) => (
          <Data state={state}>
            {(d) => (
              <div className="stack">
                {providers ? (
                  <>
                    {cfg.providers.map((p) => (
                      <section key={p.name}>
                        <header>
                          <h2 className="capitalize">{p.name}</h2>
                          <Badge ok={p.configured}>
                            {p.configured ? 'Server key configured' : 'No server key'}
                          </Badge>
                          <button onClick={() => edit({ provider: p.name })}>
                            <Plus />
                            Connect
                          </button>
                        </header>
                        <Table
                          heads={['Model', 'Upstream', 'Credential', 'Circuit', 'Failures', '']}
                          empty="No custom deployments"
                          rows={d.models.flatMap((m) =>
                            m.deployments
                              .filter((x) => x.provider === p.name)
                              .map((x) => [
                                m.name,
                                x.model,
                                x.hasCredential ? 'Encrypted' : p.configured ? 'Server' : 'Missing',
                                <Badge ok={x.enabled && x.health.until <= Date.now()}>
                                  {!x.enabled
                                    ? 'Disabled'
                                    : x.health.probe
                                      ? 'Probing'
                                      : x.health.until > Date.now()
                                        ? 'Open'
                                        : 'Closed'}
                                </Badge>,
                                x.health.failures,
                                <button onClick={() => edit(m)}>Configure</button>,
                              ]),
                          )}
                        />
                      </section>
                    ))}
                    <small>
                      Circuits reflect recent requests on this process. Built-in Gemini models use
                      the server or key owner?s credential.
                    </small>
                  </>
                ) : (
                  <>
                    <section>
                      <header>
                        <h2>Model registry</h2>
                      </header>
                      <Table
                        heads={['Model', 'Aliases', 'Providers', 'Deployments', '']}
                        empty="Add a model to configure custom routing."
                        rows={d.models.map((m) => [
                          m.name,
                          m.names.slice(1).join(', ') || '?',
                          m.deployments.map((x) => x.provider).join(', '),
                          m.deployments.length,
                          <div className="actions">
                            <button onClick={() => edit(m)}>Edit</button>
                            <button
                              title="Delete model"
                              onClick={() => edit({ ...m, remove: true })}
                            >
                              <Trash2 />
                            </button>
                          </div>,
                        ])}
                      />
                    </section>
                    <section>
                      <header>
                        <h2>Built-in models</h2>
                        <small>USD per million tokens</small>
                      </header>
                      <Table
                        heads={['Model', 'Provider', 'Input', 'Output']}
                        rows={Object.entries(cfg.pricing).map(([k, v]) => [
                          k,
                          'Gemini',
                          money(v.inputPerMillion / 1e6),
                          money(v.outputPerMillion / 1e6),
                        ])}
                      />
                    </section>
                  </>
                )}
              </div>
            )}
          </Data>
        )}
      </Data>
      {item &&
        (item.remove ? (
          <Dialog
            title="Delete model?"
            close={close}
            label="Delete"
            onSave={async () => {
              await api.delete('/admin/models/' + encodeURIComponent(item.name));
              done('Model deleted');
            }}
          >
            This removes {item.name}, its aliases and all its deployment credentials.
          </Dialog>
        ) : (
          <Editor {...{ item, close, done }} />
        ))}
    </>
  );
}
