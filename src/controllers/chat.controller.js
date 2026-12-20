const { relay, write } = require('../utils/sse');
const { providerSignal } = require('../providers/geminiProvider');
const { calculateCost } = require('../utils/cost');
const { trimMessages } = require('../utils/trim');
const { chooseModel } = require('../routes/modelRouter');
const { reserve, settle } = require('../middleware/budget.middleware');
const cache = require('../cache/responseCache');
const { randomUUID } = require('node:crypto');

async function chatCompletions(req, res) {
  const start = Date.now();
  const key = req.virtualKey;
  const controller = new AbortController();
  if (res.destroyed) controller.abort();
  res.on('close', () => {
    if (!res.writableEnded) controller.abort();
  });
  const body = { ...req.body, messages: trimMessages(req.body.messages) };
  const requestedModel = body.model;
  const requested = req.entry;
  const proposed = requested.createdAt ? null : chooseModel(body);
  const entry = req.catalog.find((m) => m.name === proposed?.model) || requested;
  const routed = { downgraded: entry !== requested };
  body.model = entry.name;
  const targets = entry.deployments;
  const rates = {
    inputPerMillion: Math.max(...targets.map((d) => d.inputPerMillion)),
    outputPerMillion: Math.max(...targets.map((d) => d.outputPerMillion)),
  };
  const baseline = requested.deployments[0];
  let selected, json;
  delete body.model_override;
  let semantic;
  const scope = {
    ...body,
    version: targets.map((d) => d.id),
    credential: key.credentialVersion || 0,
  };
  const cacheKey = cache.isCacheable(body) && cache.buildKey(scope, key.id);
  let lease,
    hold,
    hit,
    accepted = false,
    complete = false;
  let usage,
    requestId,
    content = '',
    finish;
  function headers(status) {
    res.set({
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      'X-Cache': status,
      'X-Model-Routed': routed.downgraded ? 'downgraded' : 'as-requested',
    });
    res.flushHeaders();
  }
  try {
    lease = cacheKey && (await cache.acquire(cacheKey, controller.signal));
    hit = lease?.hit;
    if (!hit && lease?.release) {
      semantic = await require('../cache/semantic').lookup(scope, key, controller.signal);
      hit = semantic?.hit;
    }
    if (hit) {
      res.set('X-Cache-Type', semantic ? 'semantic' : 'exact');
      await settle(key._id, null, {
        eventId: randomUUID(),
        virtualKeyId: key._id,
        userId: key.userId,
        requestedModel,
        resolvedModel: body.model,
        costMicros: 0,
        totalTokens: 0,
        baselineCostMicros: calculateCost(requestedModel, hit.usage, baseline).costMicros,
        gatewayRequestId: req.id,
        semanticHit: !!semantic,
        cacheHit: true,
        streamCompleted: true,
        latencyMs: Date.now() - start,
      });
      if (body.stream === false) {
        res.set('X-Model-Routed', routed.downgraded ? 'downgraded' : 'as-requested');
        res.set('X-Cache', 'HIT');
        return res.json(hit.json);
      }
      headers('HIT');
      const chunk = {
        id: 'cached-' + Date.now(),
        object: 'chat.completion.chunk',
        created: Math.floor(Date.now() / 1000),
        model: body.model,
        choices: [
          { index: 0, delta: { role: 'assistant', content: hit.content }, finish_reason: 'stop' },
        ],
      };
      await write(
        res,
        'data: ' + JSON.stringify(chunk) + '\n\ndata: [DONE]\n\n',
        controller.signal,
      );
      complete = true;
    } else {
      hold = await reserve(key, body, rates);
      if (!hold)
        return res.status(429).json({
          error: 'Budget exceeded',
          spent: key.spentMicros / 1e6,
          limit: key.budgetLimitMicros / 1e6,
        });
      controller.signal.throwIfAborted();
      const signal = providerSignal(controller.signal);
      const {
        response: upstream,
        d,
        adapter,
      } = await require('../providers/openaiCompatible').dispatch(
        targets,
        body,
        signal,
        req.providerApiKey,
      );
      selected = d;
      req.provider = d.provider;
      if (!upstream.ok) {
        await upstream.body?.cancel();
        return res.status(upstream.status).json({ error: 'Provider rejected request' });
      }
      accepted = true;
      if (body.stream === false) {
        json = await upstream.json();
        usage = adapter.usage(json);
        if (!json.choices?.[0]?.message) throw Error('Invalid completion');
        if (typeof json.id === 'string') requestId = json.id.slice(0, 256);
        content = json.choices[0].message.content;
        finish = json.choices[0].finish_reason;
        complete = true;
      } else {
        headers('MISS');
        let malformed = false;
        await relay(upstream.body, res, signal, (payload) => {
          if (payload.trim() === '[DONE]') {
            complete = !malformed;
            return;
          }
          let parsed;
          try {
            parsed = JSON.parse(payload);
          } catch {
            malformed = true;
            return;
          }
          if (!parsed || parsed.error) {
            malformed = true;
            return;
          }
          usage = adapter.usage(parsed) || usage;
          if (typeof parsed.id === 'string') requestId = parsed.id.slice(0, 256);
          const choice = parsed.choices?.[0];
          if (cacheKey && typeof choice?.delta?.content === 'string')
            content += choice.delta.content;
          finish = choice?.finish_reason || finish;
        });
      }
    }
  } catch (err) {
    if (!controller.signal.aborted) {
      if (err.name === 'TimeoutError') throw Object.assign(new Error('Timeout'), { status: 504 });
      if (hold && !err.status) throw Object.assign(new Error('Provider failure'), { status: 502 });
      throw err;
    }
  } finally {
    try {
      if (hold) {
        const actual = calculateCost(body.model, usage, selected);
        const estimated = accepted && !actual.totalTokens;
        req.billedTokens = estimated ? req.estimatedTokens : actual.totalTokens;
        const costMicros = estimated ? hold.amount : actual.costMicros;
        const record = accepted
          ? {
              eventId: hold.id,
              virtualKeyId: key._id,
              userId: key.userId,
              requestId,
              provider: selected.provider,
              upstreamModel: selected.model,
              gatewayRequestId: req.id,
              requestedModel,
              resolvedModel: body.model,
              estimated,
              promptTokens: actual.promptTokens,
              completionTokens: actual.completionTokens,
              totalTokens: actual.totalTokens,
              costMicros,
              baselineCostMicros: estimated
                ? costMicros
                : calculateCost(requestedModel, usage, baseline).costMicros,
              cacheHit: false,
              streamCompleted: complete && !estimated,
              latencyMs: Date.now() - start,
            }
          : null;
        await settle(key._id, hold, record);
        if (cacheKey && complete && !estimated && finish === 'stop' && content) {
          await cache.set(cacheKey, { content, usage, model: body.model, json });
          await semantic?.save(cacheKey);
        }
      }
    } finally {
      await lease?.release?.();
    }
  }
  if (json) {
    res.set('X-Model-Routed', routed.downgraded ? 'downgraded' : 'as-requested');
    res.set('X-Cache', 'MISS');
    return res.json(json);
  }
  res.end();
}

module.exports = { chatCompletions };
