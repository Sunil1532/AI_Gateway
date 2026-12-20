import { chromium } from 'playwright';
import { preview } from 'vite';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
const log = console.log;
console.log = (...args) => {
  if (!String(args[0]).includes('requestId')) log(...args);
};
const require = createRequire(import.meta.url);
const secret = () => randomBytes(32).toString('hex');
const credential = secret();
let calls = 0;
const mock = createServer(async (req, res) => {
  let raw = '';
  for await (const c of req) raw += c;
  if (req.headers.authorization !== 'Bearer ' + credential) return res.writeHead(401).end();
  calls++;
  const usage = { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 };
  const answer = JSON.parse(raw).stream ? 'Streaming verified' : 'JSON verified';
  if (!JSON.parse(raw).stream)
    return res.end(
      JSON.stringify({ choices: [{ message: { content: answer }, finish_reason: 'stop' }], usage }),
    );
  res.writeHead(200, { 'Content-Type': 'text/event-stream' });
  res.write(
    'data: ' + JSON.stringify({ choices: [{ delta: { content: 'Streaming ' } }] }) + '\r\n\r\n',
  );
  res.end(
    'data: ' +
      JSON.stringify({
        choices: [{ delta: { content: 'verified' }, finish_reason: 'stop' }],
        usage,
      }) +
      '\n\ndata: [DONE]\n\n',
  );
}).listen(0, '127.0.0.1');
await once(mock, 'listening');
Object.assign(process.env, {
  REDIS_URL: 'redis://127.0.0.1:6398/4',
  ADMIN_SECRET: secret(),
  JWT_SECRET: secret(),
  ENCRYPTION_KEY: secret(),
  GEMINI_API_KEY: '',
  OPENAI_BASE_URL: 'http://127.0.0.1:' + mock.address().port + '/v1',
});
let gateway, web, browser, page;
try {
  gateway = await require('../src/server').start(
    'mongodb://127.0.0.1:27981/ui_' + randomUUID() + '?directConnection=true',
    0,
  );
  process.env.GATEWAY_URL = 'http://127.0.0.1:' + gateway.server.address().port;
  const combined = process.env.SERVE_DASHBOARD === 'true';
  if (!combined) web = await preview({ preview: { host: '127.0.0.1', port: 5187, strictPort: true } });
  browser = await chromium.launch({
    channel: process.env.BROWSER_CHANNEL || 'msedge',
    headless: true,
  });
  page = await browser.newPage({ viewport: { width: 1440, height: 950 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.name));
  page.setDefaultTimeout(5500);
  const button = (name) => page.getByRole('button', { name, exact: true }).last().click();
  const nav = (name) => page.getByRole('link', { name, exact: true }).click();
  const fill = (label, value) => page.getByLabel(label, { exact: true }).fill(value);
  const see = (text) => page.getByText(text, { exact: true }).first().waitFor();
  const origin = combined ? process.env.GATEWAY_URL : 'http://127.0.0.1:5187';
  if (combined) {
    for (const path of ['/health', '/api/health', '/models', '/logs']) {
      assert.equal((await fetch(origin + path)).status, 200);
    }
    assert.equal((await fetch(origin + '/api/missing')).status, 404);
  }
  await page.goto(origin + '/login');
  await see('Admin secret');
  if (process.env.UI_CAPTURE) await page.screenshot({ path: 'dist/login.png' });
  await fill('Admin secret', process.env.ADMIN_SECRET);
  await button('Sign in');
  await nav('Users');
  await button('Add user');
  await fill('Name', 'Browser test');
  await fill('Email', 'browser@example.test');
  await button('Save changes');
  await see('Browser test');
  await button('Edit');
  await fill('Name', 'Team member');
  await button('Save changes');
  await see('Team member');
  await nav('Models');
  await button('Add model');
  await fill('Model name', 'support');
  await fill('Aliases', 'quick');
  await fill('Upstream model', 'test-model');
  await fill('Input price', '1');
  await fill('Output price', '2');
  await fill('Provider API key', credential);
  await button('Save changes');
  await see('support');
  await button('Edit');
  await fill('Aliases', 'short');
  await button('Save changes');
  await see('short');
  await nav('Providers');
  await see('Encrypted');
  assert.ok(!(await page.content()).includes(credential));
  await nav('Virtual keys');
  await button('Create key');
  await fill('Key name', 'Browser');
  await fill('Owner email', 'browser@example.test');
  await fill('Budget (USD)', '3');
  await fill('Allowed models', 'support');
  await button('Create key');
  const key = await page.locator('.secret').innerText();
  await button('Done');
  await button('Configure');
  await fill('Tokens / min', '5000');
  await button('Save changes');
  await see('Key updated');
  await nav('Settings');
  await page.locator('section button').first().click();
  await fill('Lifetime (seconds)', '120');
  await button('Save changes');
  await see('120 s');
  await nav('AI Playground');
  await page.locator('select[name=keyId]').selectOption({ index: 1 });
  await fill('Virtual key secret', key);
  await button('Verify key');
  await fill('Prompt', 'Hello');
  await button('Run prompt');
  await see('Streaming verified');
  await page.getByLabel('Stream response').uncheck();
  await button('Run prompt');
  await see('JSON verified');
  assert.equal(calls, 2);
  await page.waitForTimeout(1500);
  await nav('Request logs');
  await page.getByPlaceholder(/Search model/).fill('support');
  await see('2 requests ? Page 1');
  await nav('Analytics');
  await see('openai');
  await nav('Overview');
  await see('Recent requests');
  if (process.env.UI_CAPTURE) await page.screenshot({ path: 'dist/overview.png' });
  await button('Switch theme');
  await button('Sign out');
  await button('Member');
  await fill('Virtual key', key);
  await button('Sign in');
  await see('Recent requests');
  assert.equal(await page.getByRole('link', { name: 'Users' }).count(), 0);
  const code = await page.evaluate(
    async () =>
      (
        await fetch('/api/admin/users', {
          headers: { Authorization: 'Bearer ' + JSON.parse(sessionStorage.relay).token },
        })
      ).status,
  );
  assert.equal(code, 403);
  await page.setViewportSize({ width: 390, height: 844 });
  await button('Menu');
  await nav('AI Playground');
  await see('Virtual key ? Browser');
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await button('Menu');
  await button('Sign out');
  await page.setViewportSize({ width: 1366, height: 850 });
  await fill('Admin secret', process.env.ADMIN_SECRET);
  await button('Sign in');
  await nav('Virtual keys');
  await page.getByTitle('Rotate').click();
  await button('Rotate');
  await see('Save your virtual key');
  assert.ok(key !== (await page.locator('.secret').innerText()));
  await button('Done');
  await page.getByTitle('Revoke').click();
  await button('Revoke');
  await see('revoked');
  await nav('Users');
  await button('Edit');
  await page.getByLabel('Allow member dashboard access').uncheck();
  await button('Save changes');
  await see('Disabled');
  await nav('Models');
  await page.getByTitle('Delete model').click();
  await button('Delete');
  await see('Model deleted');
  assert.deepEqual(errors, []);
  console.log('Browser checks passed');
} catch (e) {
  console.error(
    'Browser failure',
    page?.url(),
    e.name,
    e.message.split('\n')[0],
    e.stack?.split('\n').find((s) => s.includes('e2e.mjs')),
  );
  if (page) console.error('Alerts:', await page.getByRole('alert').allTextContents());
  process.exitCode = 1;
} finally {
  await browser?.close();
  web?.httpServer.close();
  await gateway?.stop();
  mock.close();
}
