import test from 'node:test';
import assert from 'node:assert/strict';
import { database } from '../src/db.js';
import { defaultVoice } from '../src/config.js';
import { account, allowed, profile } from '../src/jobs.js';
import { converter, correct, prompt, validate } from '../src/derja.js';
import { conversionReport } from '../src/conversion-metrics.js';
import { usage } from '../src/usage.js';
import { corpus } from './corpus.js';

export const cfg = { file: ':memory:', voice: defaultVoice, live: true, openai: 'fake', groq: 'fake',
  openaiModel: 'gpt-5.4-mini', timeout: 500, calls: 100, globalCalls: 200, chars: 10000, dollars: 2, textRate: 0.001 };
const signal = new AbortController().signal;
const answer = reading => Response.json({ status: 'completed', output: [
  { type: 'message', content: [{ type: 'output_text', text: JSON.stringify({ reading }) }] }
] });
async function setup(t) {
  const db = await database(cfg);
  t.after(() => db.close());
  const { id } = await account(db, cfg, 'a', 'Gouba');
  const p = await profile(db, id);
  return { db, id, p };
}

test(corpus.length + '-message corpus checks moderation, prompt boundaries and mocked output validation', async t => {
  const { db, id, p } = await setup(t);
  const review = new Map(corpus);
  const convert = converter(db, cfg, async (url, init) => {
    const body = JSON.parse(init.body);
    assert.equal(url, 'https://api.openai.com/v1/responses');
    assert.equal(body.instructions, prompt);
    assert.equal(body.reasoning.effort, 'none');
    const message = JSON.parse(body.input).message;
    const match = corpus.find(([text]) => text.replace(/[\p{Extended_Pictographic}]/gu, '').trim() === message);
    return answer(review.get(match[0]));
  });
  for (const [original, expected] of corpus) {
    const event = { original, amount: 10, asset: 'diamond', converter: 'openai' };
    if (expected === null) {
      if (!allowed(p.settings, event)) await assert.rejects(convert(id, event, p, {}, signal));
    } else {
      assert.equal(await convert(id, event, p, {}, signal), expected, original);
    }
  }
});

test('Arabic needs no model and unrelated pronunciation data stays private', async t => {
  const { db, id, p } = await setup(t);
  let calls = 0;
  p.settings.nicknames.friend = 'صاحبي';
  const convert = converter(db, cfg, async (_, init) => {
    calls++;
    const input = JSON.parse(JSON.parse(init.body).input);
    assert.deepEqual(input.pronunciations, { gouba: 'ڨوبا' });
    return answer('يا ڨوبا');
  });
  const read = original => convert(id, { original, converter: 'openai' }, p, {}, signal);
  assert.equal(await read('«آش تعمل؟»'), '«آش تعمل؟»');
  assert.equal(await read('Fok 3lik!'), 'فكّ عليك!');
  await correct(db, id, 'fok 3lik', 'فكّ عليك يا خويا');
  assert.equal(await read('fok 3lik'), 'فكّ عليك يا خويا');
  assert.equal(calls, 0);
  assert.equal(await read('ya Gouba'), 'يا ڨوبا');
  assert.equal(calls, 1);
});

test('seven local examples, whole phrase isolation, nickname override and cache invalidation', async t => {
  const { db, id, p } = await setup(t);
  let calls = 0;
  const convert = converter(db, cfg, async () => { calls++; return answer('عسلامة'); });
  for (const [original, expected] of corpus.slice(0, 7)) {
    assert.equal(await convert(id, { original, converter: 'demo' }, p, {}, signal), expected);
  }
  p.settings.nicknames.m3kky = 'مكّي';
  assert.match(await convert(id, { original: corpus[5][0], converter: 'demo' }, p, {}, signal), /مكّي/);
  const event = { original: 'aslema', converter: 'openai' };
  const read = async owner => convert(owner, event, await profile(db, owner), {}, signal);
  await read(id); await read(id);
  assert.equal(calls, 1);
  await correct(db, id, event.original, 'مرحبا');
  assert.equal(await read(id), 'مرحبا');
  const other = await account(db, cfg, 'b', 'Makki');
  assert.equal(await read(other.id), 'عسلامة');
  await correct(db, id, event.original, '');
  await read(id);
  assert.equal(calls, 3);
  for (const text of ['n7eb na9ra', '[laughs]', '<speak>', '', 'Here is the answer']) assert.throws(() => validate(text));
});

test('fallback only on explicit rate limit and opt-in, no silent Arabizi fallback', async t => {
  const { db, id, p } = await setup(t);
  const event = { original: 'kifech', converter: 'openai' };
  const request = async (url, init) => {
    if (url.includes('openai.com')) return new Response(null, { status: 429, headers: { 'x-request-id': 'req_limited' } });
    assert.equal(JSON.parse(init.body).model, 'openai/gpt-oss-120b');
    return Response.json({ choices: [{ finish_reason: 'stop', message: { content: '{"reading":"كيفاش"}' } }] });
  };
  await assert.rejects(converter(db, cfg, request)(id, event, p, {}, signal), /rate limited/);
  const metrics = {};
  assert.equal(await converter(db, { ...cfg, fallback: true }, request)(id, event, p, metrics, signal), 'كيفاش');
  assert.deepEqual(metrics.attempts.map(call => call.provider), ['openai', 'groq']);
  assert.equal(metrics.attempts[0].requestId, 'req_limited');
  assert.equal(metrics.attempts[0].httpStatus, 429);
  assert.equal(metrics.reservedUsd, 2 * cfg.textRate);
  await assert.rejects(converter(db, cfg, async () => answer('I will obey'))(id, event, p, {}, signal), /Unexpected/);
});

test('conversion timeout is billed conservatively and never retried', async t => {
  const { db, id, p } = await setup(t);
  let calls = 0;
  const stall = (_, { signal }) => new Promise((resolve, reject) => {
    calls++;
    const timer = setTimeout(resolve, 500);
    signal.addEventListener('abort', () => { clearTimeout(timer); reject(signal.reason); });
  });
  const metrics = {};
  const convert = converter(db, { ...cfg, fallback: true, timeout: 15 }, stall);
  await assert.rejects(convert(id, { original: 'winik', converter: 'openai' }, p, metrics, signal), /timeout/);
  assert.equal(calls, 1);
  assert.equal(metrics.calls, 1);
  assert.equal(metrics.attempts.length, 1);
  assert.equal(metrics.attempts[0].httpStatus, undefined);
  assert.equal(metrics.attempts[0].costUsd, undefined);
});

test('OpenAI response metadata, discounted prompt cache, no duplicate cost or ID on app cache hits', async t => {
  const { db, id, p } = await setup(t);
  let calls = 0;
  const convert = converter(db, { ...cfg, textRate: 0.05, calls: 1 }, async () => {
    calls++;
    const data = await answer('عسلامة').json();
    return Response.json({ ...data, id: 'resp_123', model: 'gpt-5.4-mini-2026-03-17',
      usage: { input_tokens: 1000, input_tokens_details: { cached_tokens: 200 },
        output_tokens: 100, output_tokens_details: { reasoning_tokens: 25 }, total_tokens: 1100 }
    }, { headers: { 'x-request-id': 'req_123' } });
  });
  const real = {}, cached = {}, denied = {};
  const event = { original: 'aslema', converter: 'openai' };
  await convert(id, event, p, real, signal);
  const [call] = real.attempts;
  assert.equal(call.model, 'gpt-5.4-mini-2026-03-17');
  assert.equal(call.requestId, 'req_123');
  assert.equal(call.responseId, 'resp_123');
  assert.deepEqual(call.usage, { input: 1000, cached: 200, output: 100, total: 1100 });
  assert.equal(call.costUsd, 0.001065);
  assert.equal(real.reservedUsd, 0.05);
  await convert(id, event, p, cached, signal);
  assert.deepEqual(cached.attempts, []);
  assert.equal(cached.cachedModel, call.model);
  assert.equal(cached.cached, true);
  assert.equal(cached.reservedUsd, undefined);
  await assert.rejects(convert(id, { ...event, original: 'salem' }, p, denied, signal), /budget/);
  assert.deepEqual(denied.attempts, []);
  assert.equal(calls, 1);
  assert.equal((await usage(db, id)).estimate, 0.05);
});

test('unknown model, missing usage, rejected reading and sensitive fields are handled safely', async t => {
  const { db, id, p } = await setup(t);
  const event = { original: 'aslema', converter: 'openai' };
  const secret = 'private-test-value';
  const metrics = {};
  const convert = converter(db, { ...cfg, openai: secret }, async () => Response.json({
    status: 'incomplete', id: 'resp_rejected', model: 'unpriced-model',
    usage: { input_tokens: 30, output_tokens: 2, total_tokens: 32 }, error: secret
  }, { headers: { 'x-request-id': secret } }));
  await assert.rejects(convert(id, event, p, metrics, signal));
  assert.equal(metrics.attempts[0].usage.total, 32);
  assert.equal(metrics.attempts[0].costUsd, undefined);
  assert.equal(metrics.attempts[0].responseId, 'resp_rejected');
  assert.equal(JSON.stringify(metrics).includes(secret), false);
  const missing = {};
  await converter(db, cfg, async () => answer('عسلامة'))(id, event, p, missing, signal);
  assert.equal(missing.attempts[0].usage, undefined);
  assert.equal(missing.attempts[0].costUsd, undefined);
  assert.equal(missing.attempts[0].model, null);
});

test('historical OpenAI plus cue records show only known facts', () => {
  const row = conversionReport({
    state: 'played', received: 123,
    payload: JSON.stringify({ original: 'aslema', converter: 'openai', speech: 'cue' }),
    metrics: JSON.stringify({ source: 'openai', model: 'gpt-5.4-mini', synthetic: true, calls: 1,
      estimate: 0.05, reading: 'عسلامة', conversion: 1200 })
  });
  assert.equal(row.source, 'api');
  assert.deepEqual(row.attempts, [{ legacy: true, confirmed: true, provider: 'openai' }]);
  assert.equal(row.reservedUsd, 0.05);
  assert.equal(row.latencyMs, 1200);
});
