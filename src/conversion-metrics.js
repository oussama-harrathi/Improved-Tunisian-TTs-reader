// Public text rates in USD per million tokens, checked 2026-12-16.
// https://developers.openai.com/api/docs/models/gpt-5.4-mini
// https://console.groq.com/docs/model/openai/gpt-oss-120b
function rates(provider, model, tier) {
  if (provider === 'openai' && /^gpt-5\.4-mini(?:-\d{4}-\d{2}-\d{2})?$/.test(model) &&
    (!tier || tier === 'default' || tier === 'auto')) return [0.75, 0.075, 4.50];
  if (provider === 'groq' && model === 'openai/gpt-oss-120b') return [0.33, 0.17, 0.71];
  return null;
}

function count(n) {
  return Number.isSafeInteger(n) && n >= 0 ? n : null;
}

// Persist only explicitly selected metadata, never raw bodies, errors, request headers or credentials.
export function safeIdentifier(value, key) {
  return typeof value === 'string' && /^[a-zA-Z0-9._:/-]{1,200}$/.test(value) &&
    !/(?:sk-|gsk_)/i.test(value) && !(key && value.includes(key)) ? value : null;
}

export function recordResponse(attempt, data, key) {
  const ai = attempt.provider === 'openai';
  attempt.responseId = safeIdentifier(data?.id, key);
  attempt.model = safeIdentifier(data?.model, key);
  const u = data?.usage;
  if (!u) return;
  const input = count(ai ? u.input_tokens : u.prompt_tokens);
  const output = count(ai ? u.output_tokens : u.completion_tokens);
  const total = count(u.total_tokens);
  const details = ai ? u.input_tokens_details : u.prompt_tokens_details;
  const cached = count(details?.cached_tokens ?? 0);
  attempt.usage = { input, output, total, cached };
  const rate = rates(attempt.provider, attempt.model, data.service_tier);
  if (!rate || input == null || output == null || cached == null || cached > input) return;
  const [regularPrice, cachedPrice, outputPrice] = rate;
  attempt.costUsd = Number((((input - cached) * regularPrice + cached * cachedPrice +
    output * outputPrice) / 1e6).toFixed(9));
}

// Old jobs retained the requested model and the reservation, but no provider receipt.
export function conversionReport(row) {
  const { original, speech, converter } = JSON.parse(row.payload);
  const m = JSON.parse(row.metrics);
  const attempts = m.attempts || [];
  const provider = ['openai', 'groq'].includes(m.source) ? m.source : null;
  if (!m.attempts && provider && (m.calls || m.reading) && (!m.cached || m.fallback)) {
    attempts.push({ provider: m.fallback ? 'openai' : provider, legacy: true, confirmed: !!m.reading && !m.fallback });
    if (m.fallback && !m.cached && m.reading) attempts.push({ provider, legacy: true, confirmed: true });
  }
  const source = m.cached ? 'cache' : m.source === 'fixture' ? 'simulation' :
    provider ? (attempts.length ? 'api' : 'blocked') : m.source || 'none';
  return {
    id: row.id, received: Number(row.received), state: row.state, reason: row.reason, original, speech,
    provider: row.provider, payment: row.payment,
    timings: { approvalWait: m.approvalWait, overlayWait: m.overlayWait, wait: m.wait, conversion: m.conversion,
      speechFirst: m.speechFirst, synthesis: m.synthesis, buffer: m.buffer, duration: m.duration },
    converter, source, attempts, latencyMs: m.conversion ?? null, reservedUsd: m.reservedUsd ?? m.estimate ?? 0,
    cachedModel: m.cachedModel || null
  };
}
