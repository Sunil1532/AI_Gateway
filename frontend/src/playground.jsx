import { useState, useRef, useEffect } from 'react';
import { Play, Square, Terminal, Copy } from 'lucide-react';
import { api, base, errorText, Title, Field, useApp, useData, Data } from './common';
async function streamText(response, append) {
  let pending = '',
    done = false;
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  function consume(event) {
    const raw = event
      .split(/\r?\n/)
      .filter((l) => l.startsWith('data:'))
      .map((l) => l.slice(5).trim())
      .join('\n');
    if (!raw) return;
    if (raw === '[DONE]') {
      done = true;
      return;
    }
    const data = JSON.parse(raw);
    if (data.error) throw Error('Provider stream failed');
    append(data.choices?.[0]?.delta?.content || '');
  }
  while (true) {
    const chunk = await reader.read();
    if (chunk.done) break;
    const parts = (pending + chunk.value).split(/\r?\n\r?\n/);
    pending = parts.pop();
    parts.forEach(consume);
  }
  if (pending) consume(pending);
  if (!done) throw Error('Stream ended before completion');
}
export default function Playground() {
  const { admin, session, notify } = useApp(),
    keys = useData(admin ? '/admin/keys' : '/me');
  const [token, setToken] = useState(admin ? '' : session.token),
    [models, setModels] = useState([]),
    [error, fail] = useState(''),
    [text, output] = useState(''),
    [busy, wait] = useState(false),
    [info, details] = useState('');
  const active = useRef();
  useEffect(() => () => active.current?.abort(), []);
  useEffect(() => {
    setModels([]);
    if (!token) return;
    const controller = new AbortController();
    api
      .get('/v1/models', {
        headers: { Authorization: 'Bearer ' + token },
        external: admin,
        signal: controller.signal,
      })
      .then((r) => setModels(r.data.data))
      .catch((e) => {
        if (!controller.signal.aborted) fail(errorText(e));
      });
    return () => controller.abort();
  }, [token]);
  async function unlock(e) {
    e.preventDefault();
    fail('');
    setToken('');
    const f = e.currentTarget;
    try {
      const { data } = await api.post('/auth/user', null, {
        external: true,
        headers: { Authorization: 'Bearer ' + f.secret.value.trim() },
      });
      f.secret.value = '';
      const { data: me } = await api.get('/me', {
        external: true,
        headers: { Authorization: 'Bearer ' + data.token },
      });
      if (me.keyId !== f.keyId.value) throw Error('Secret does not match selected key');
      setToken(data.token);
    } catch (e) {
      fail(errorText(e));
    }
  }
  async function run(e) {
    e.preventDefault();
    const f = e.currentTarget,
      stream = f.stream.checked;
    active.current = new AbortController();
    wait(true);
    fail('');
    output('');
    details('');
    const start = performance.now();
    try {
      const res = await fetch(base + '/v1/chat/completions', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          messages: [{ role: 'user', content: f.prompt.value }],
          stream,
          model: f.model.value,
          model_override: false,
          max_tokens: +f.cap.value,
          temperature: +f.temp.value,
        }),
        signal: active.current.signal,
      });
      if (!res.ok) throw Error((await res.json()).error || 'Gateway rejected request');
      if (stream) await streamText(res, (s) => output((v) => v + s));
      else output((await res.json()).choices[0].message.content);
      details(
        Math.round(performance.now() - start) +
          ' ms ? Cache ' +
          res.headers.get('X-Cache') +
          ' ? ' +
          res.headers.get('X-Request-ID'),
      );
    } catch (e) {
      fail(e.name === 'AbortError' ? 'Request stopped' : errorText(e));
    } finally {
      wait(false);
    }
  }
  return (
    <>
      <Title
        name="AI Playground"
        description="Test a model using the selected key?s budget and limits."
      />
      <div className="charts play">
        <section>
          <header>
            <h2>Request</h2>
          </header>
          <Data state={keys}>
            {(d) =>
              admin ? (
                <form className="fields" onSubmit={unlock}>
                  <label>
                    Virtual key
                    <select
                      name="keyId"
                      disabled={busy}
                      onChange={() => {
                        setToken('');
                        output('');
                        details('');
                      }}
                      required
                    >
                      <option value="">Select a key</option>
                      {d
                        .filter(
                          (k) =>
                            k.status === 'active' &&
                            (!k.expiresAt || Date.parse(k.expiresAt) > Date.now()),
                        )
                        .map((k) => (
                          <option value={k.id} key={k.id}>
                            {k.name} ? {k.prefix}????
                          </option>
                        ))}
                    </select>
                  </label>
                  {!token && (
                    <>
                      <Field
                        name="secret"
                        required
                        type="password"
                        autoComplete="off"
                        label="Virtual key secret"
                      />
                      <button disabled={busy}>Verify key</button>
                    </>
                  )}
                </form>
              ) : (
                <div className="fields">Virtual key ? {d.name}</div>
              )
            }
          </Data>
          <form className="fields" onSubmit={run}>
            <label>
              Model
              <select required name="model" disabled={busy}>
                {!models.length && (
                  <option value="">{token ? 'No models available' : 'Verify a key first'}</option>
                )}
                {models.map((m) => (
                  <option key={m.id}>{m.id}</option>
                ))}
              </select>
            </label>
            <label>
              Prompt
              <textarea name="prompt" required rows={6} placeholder="Write a message?" />
            </label>
            <div className="pair">
              <Field
                required
                type="number"
                min="0"
                max="2"
                step=".1"
                label="Temperature"
                name="temp"
                defaultValue="0"
              />
              <Field
                required
                type="number"
                min="1"
                max="65536"
                label="Max tokens"
                name="cap"
                defaultValue="512"
              />
            </div>
            <label className="check">
              <input type="checkbox" name="stream" defaultChecked />
              Stream response
            </label>
            {error && <p role="alert">{error}</p>}
            {busy ? (
              <button type="button" onClick={() => active.current.abort()}>
                <Square />
                Stop
              </button>
            ) : (
              <button disabled={!models.length || !token} className="primary">
                <Play />
                Run prompt
              </button>
            )}
          </form>
        </section>
        <section>
          <header>
            <h2>Response</h2>
            <button
              title="Copy response"
              disabled={!text}
              onClick={() =>
                navigator.clipboard
                  .writeText(text)
                  .then(() => notify('Copied'))
                  .catch(() => notify('Copy unavailable'))
              }
            >
              <Copy />
            </button>
          </header>
          {text ? (
            <pre>{text}</pre>
          ) : (
            <div className="empty">
              <Terminal />
              {busy ? 'Waiting for provider?' : 'Run a prompt to see the response'}
            </div>
          )}
          <small className="p-5">{info}</small>
        </section>
      </div>
    </>
  );
}
