import { EventEmitter } from 'node:events';
import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultVoice, speechModels } from '../src/config.js';
import { database } from '../src/db.js';
import { account } from '../src/jobs.js';
import { mp3, synthesizer } from '../src/speech.js';
import { usage } from '../src/usage.js';

const frame = Buffer.alloc(417);
frame.set([255, 251, 144, 0]);
const cfg = { live: true, eleven: 'fake', voice: defaultVoice, speechTimeout: 200,
  calls: 3, chars: 100, globalCalls: 5, dollars: 1, speechRate: 1, file: ':memory:' };
const voice = () => Response.json({ voice_id: cfg.voice });
const signal = new AbortController().signal;

test('audio is forwarded before stream completion, invalid and truncated frames rejected', () => {
  const chunks = [];
  const audio = mp3(b => chunks.push(b));
  audio.push(frame.subarray(0, 12));
  assert.equal(chunks.length, 0);
  audio.push(frame.subarray(12));
  assert.deepEqual(chunks, [frame]);
  audio.finish();
  assert.throws(() => audio.push(Buffer.from('not audio')), /Malformed/);
  assert.throws(() => mp3(() => {}).finish(), /truncated/);
});

test('one v4 Turbo connection with flush, two streaming HTTP comparisons, durable cap', async t => {
  const db = await database(cfg);
  t.after(() => db.close());
  const { id } = await account(db, cfg, 'a', 'Gouba');
  const frames = [], models = [], audio = [];
  class Socket extends EventEmitter {
    constructor(url, options) {
      super();
      assert.match(url, /text-to-dialogue\/stream-input\?model_id=eleven_v4_turbo/);
      assert.equal(options.headers['xi-api-key'], 'fake');
      queueMicrotask(() => this.emit('open'));
    }
    send(data) {
      frames.push(JSON.parse(data));
      if (frames.at(-1).close_socket) {
        this.emit('message', JSON.stringify({ audio: frame.toString('base64') }));
        this.emit('message', '{"is_final":true}');
      }
    }
    close() {}
  }
  const request = async (url, init) => {
    if (url.includes('/voices/')) return voice();
    models.push(JSON.parse(init.body).model_id);
    return new Response(frame, { headers: { 'Content-Type': 'audio/mpeg' } });
  };
  const speak = synthesizer(db, cfg, request, Socket);
  const run = model => speak(id, model, cfg, 'هلا', {}, signal, b => audio.push(b));
  for (const model of speechModels) await run(model);
  assert.equal(audio.length, 3);
  assert.deepEqual(frames, [{ voices: [cfg.voice] }, { inputs: [{ voice_id: cfg.voice, text: 'هلا' }] },
    { flush: true }, { close_socket: true }]);
  assert.deepEqual(models, speechModels.slice(1));
  await assert.rejects(run(speechModels[1]), /budget/);
  assert.equal((await usage(db, id)).calls, 3);
});

test('voice access, 429, timeouts and malformed audio fail closed', async t => {
  const db = await database(cfg);
  t.after(() => db.close());
  const { id } = await account(db, cfg, 'a', 'Gouba');
  const run = request => synthesizer(db, { ...cfg, speechTimeout: 25 }, request)(
    id, speechModels[1], cfg, 'هلا', {}, signal, () => assert.fail());
  await assert.rejects(run(async () => Response.json({})), /Voice unavailable/);
  await assert.rejects(run(async url => url.includes('/voices/') ? voice() : new Response(null, { status: 429 })), /rate limited/);
  await assert.rejects(run(async url => url.includes('/voices/') ? voice() :
    new Response('broken', { headers: { 'Content-Type': 'audio/mpeg' } })), /Malformed/);
  const stall = (_, { signal }) => new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, 500);
    signal.addEventListener('abort', () => { clearTimeout(timer); reject(signal.reason); });
  });
  await assert.rejects(run(stall), /timeout/);
});
