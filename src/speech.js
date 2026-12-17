import WebSocket from 'ws';
import { check, Problem, speechModels, voicePattern } from './config.js';
import { validate } from './derja.js';
import { cue } from './simulation.js';
import { reserve } from './usage.js';

const base = 'https://api.elevenlabs.io/v1/';
const format = 'mp3_44100_128';
const headers = cfg => ({ 'xi-api-key': cfg.eleven });

export async function voiceAccess(cfg, voice, model, signal, request = fetch) {
  check(cfg.live && cfg.eleven && voicePattern.test(voice) && speechModels.includes(model),
    'Speech is disabled or misconfigured', 403);
  const response = await request(base + 'voices/' + voice, { headers: headers(cfg), signal, redirect: 'error' });
  check(response.status !== 429, 'Voice check rate limited', 429);
  check(response.ok, 'Cannot access this voice');
  const data = await response.json();
  check(data.voice_id === voice && !data.voice_verification?.requires_verification &&
    data.fine_tuning?.state?.[model] !== 'failed', 'Voice unavailable for this model');
  // The generation response is authoritative for model compatibility.
}

function dialogue(cfg, voice, text, signal, push, Socket) {
  return new Promise((resolve, reject) => {
    const url = 'wss://api.elevenlabs.io/v1/text-to-dialogue/stream-input?model_id=eleven_v4_turbo&output_format=' + format;
    const ws = new Socket(url, { headers: headers(cfg), maxPayload: 2 ** 22, handshakeTimeout: cfg.timeout });
    let done = false;
    function finish(error) {
      if (done) return;
      done = true;
      signal.removeEventListener('abort', abort);
      if (error) { reject(error); ws.terminate(); }
      else { resolve(); ws.close(); }
    }
    const fail = () => finish(new Problem('Dialogue failed. Check voice and model access.'));
    const abort = () => finish(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
    ws.on('error', fail);
    ws.on('unexpected-response', (_, response) => {
      response.resume();
      finish(new Problem(response.statusCode === 429 ? 'Speech rate limited' : 'Dialogue unavailable'));
    });
    ws.on('close', fail);
    ws.on('open', () => {
      for (const frame of [{ voices: [voice] }, { inputs: [{ voice_id: voice, text }] },
        { flush: true }, { close_socket: true }]) ws.send(JSON.stringify(frame));
    });
    ws.on('message', raw => {
      if (done) return;
      try {
        const msg = JSON.parse(raw.toString());
        if (msg.error || msg.text_to_dialogue_websocket_error || msg.detail) return fail();
        if (msg.audio) push(Buffer.from(msg.audio, 'base64'));
        if (msg.is_final === true) finish();
      } catch { fail(); }
    });
  });
}

async function stream(cfg, voice, text, model, signal, push, request) {
  const response = await request(base + 'text-to-speech/' + voice + '/stream?output_format=' + format, {
    method: 'POST', headers: { ...headers(cfg), 'Content-Type': 'application/json' }, signal, redirect: 'error',
    body: JSON.stringify({ text, model_id: model, voice_settings: {
      stability: 0.5, similarity_boost: 0.8, ...(model === 'eleven_multilingual_v2' ?
        { style: 0.5, use_speaker_boost: true } : {})
    } })
  });
  check(response.status !== 429, 'Speech rate limited', 429);
  check(response.ok && response.body && /^audio\/(mpeg|mp3)/i.test(response.headers.get('content-type')),
    'Speech unavailable. Check voice and model access.');
  for await (const chunk of response.body) push(Buffer.from(chunk));
}

// Verify MPEG-1 Layer III framing before forwarding. Browsers also report decoder errors.
export function mp3(emit) {
  let buffer = Buffer.alloc(0), size = 0, frames = 0, offset = 0;
  return {
    push(chunk) {
      size += chunk.length;
      check(size <= 3 * 1024 * 1024, 'Audio too large');
      buffer = Buffer.concat([buffer, chunk]);
      if (frames === 0 && !offset && buffer.length >= 10 && buffer.toString('ascii', 0, 3) === 'ID3') {
        offset = 10 + buffer.subarray(6, 10).reduce((n, byte) => n * 128 + (byte & 127), 0);
        check(offset < 65536, 'Malformed audio');
      }
      let pos = offset;
      while (buffer.length >= pos + 4) {
        const bitrate = [0,32,40,48,56,64,80,96,112,128,160,192,224,256,320][buffer[pos + 2] >> 4];
        check(buffer[pos] === 255 && (buffer[pos + 1] & 254) === 250 && bitrate &&
          (buffer[pos + 2] & 12) === 0, 'Malformed audio');
        const length = Math.floor(144000 * bitrate / 44100) + ((buffer[pos + 2] >> 1) & 1);
        if (pos + length > buffer.length) break;
        pos += length;
        frames++;
      }
      if (pos > offset) {
        emit(buffer.subarray(offset, pos));
        buffer = buffer.subarray(pos);
        offset = 0;
      }
    },
    finish() { check(frames && !buffer.length, 'Empty or truncated audio'); }
  };
}

export function synthesizer(db, cfg, request = fetch, Socket = WebSocket) {
  const checked = new Map();
  return async function speak(owner, model, settings, reading, metrics, cancel, emit) {
    validate(reading);
    if (model === 'cue') return emit(cue());
    const { voice } = settings;
    const timeout = AbortSignal.timeout(cfg.speechTimeout);
    const signal = AbortSignal.any([cancel, timeout]);
    const key = JSON.stringify([owner, voice, model]);
    try {
      if (!(checked.get(key) > Date.now())) {
        await voiceAccess(cfg, voice, model, signal, request);
        if (checked.size >= 128) checked.delete(checked.keys().next().value);
        checked.set(key, Date.now() + 60000);
      }
      signal.throwIfAborted();
      await reserve(db, cfg, owner, metrics, reading.length);
      signal.throwIfAborted();
      const audio = mp3(emit);
      if (model === 'eleven_v4_turbo') await dialogue(cfg, voice, reading, signal, audio.push, Socket);
      else await stream(cfg, voice, reading, model, signal, audio.push, request);
      audio.finish();
    } catch (error) {
      if (timeout.aborted) throw new Problem('Speech timeout');
      throw error;
    }
  };
}
