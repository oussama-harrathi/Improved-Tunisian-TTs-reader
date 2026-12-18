import { playbackStatus, sourceLabel, timings } from './playback.js';

const get = id => document.getElementById(id);
const providers = { openai: 'OpenAI', groq: 'Groq', demo: 'Simulation' };
const local = {
  simulation: 'Simulation', cache: 'Cache hit', Arabic: 'Arabic passthrough', review: 'Private webhook cue', idiom: 'Local Derja phrase',
  edited: 'Edited reading', correction: 'Saved correction', blocked: 'Request blocked', none: 'No conversion'
};
const timestamp = value => new Date(value).toISOString().slice(0, 19).replace('T', ' ') + ' UTC';
const ms = value => value == null ? '—' : value + ' ms';
export function money(value) {
  if (!Number.isFinite(value)) return 'Unavailable';
  const [whole, fraction] = value.toFixed(9).split('.');
  return '$' + whole + '.' + fraction.replace(/0+$/, '').padEnd(2, '0');
}

function node(tag, text, cls) {
  const element = document.createElement(tag);
  if (cls) element.className = cls;
  if (text != null) element.textContent = text;
  return element;
}

function receipt(call) {
  const section = node('section', null, 'receipt');
  const top = node('div', null, 'title');
  const provider = providers[call.provider];
  const confirmed = call.httpStatus || call.confirmed;
  const label = provider + (confirmed ? ' API call' : ' API attempt');
  const result = call.legacy ? 'Historical record' :
    (call.httpStatus ? 'HTTP ' + call.httpStatus : 'No response confirmed') + ' · ' + ms(call.latencyMs);
  top.append(node('span', label, 'badge'), node('small', result));
  section.append(top);
  const fields = node('dl');
  for (const [title, value] of [
    ['Returned model', call.model], ['Input tokens', call.usage?.input], ['Output tokens', call.usage?.output],
    ['Total tokens', call.usage?.total], ['Est. token cost', money(call.costUsd)]
  ]) {
    const field = node('div');
    field.append(node('dt', title), node('dd', value ?? 'Unavailable'));
    fields.append(field);
  }
  section.append(fields);
  if (call.usage?.cached) section.append(node('small', call.usage.cached + ' input tokens served from the provider prompt cache.'));
  if (call.started) section.append(node('small', 'API attempt at ' + timestamp(call.started)));
  for (const [label, value] of [['Response ID', call.responseId], ['Request ID', call.requestId]]) {
    if (!value) continue;
    const line = node('small', label + ' ');
    line.append(node('code', value));
    section.append(line);
  }
  if (call.legacy) section.append(node('small', 'The previous version did not save model, usage or API IDs.'));
  else if (!call.requestId && !call.responseId) section.append(node('small', 'API ID unavailable'));
  return section;
}

function conversion(row) {
  const card = node('article', null, 'conversion');
  const top = node('div', null, 'title');
  top.append(node('small', sourceLabel(row) + ' · ' + timestamp(row.received) + ' · ' +
    (row.speech === 'cue' ? 'Local cue' : row.speech)), node('strong', playbackStatus(row), row.state));
  const message = node('strong', row.original || 'No message', 'message');
  message.dir = 'auto';
  card.append(top, message, node('small', 'Conversion ' + ms(row.latencyMs) + ' · Reserved ' + money(row.reservedUsd)));
  if (row.timings?.overlayWait != null) card.append(node('small', timings(row.timings)));
  for (const attempt of row.attempts) card.append(receipt(attempt));
  if (row.source !== 'api') {
    const line = node('div', null, 'row receipt');
    const provider = providers[row.converter];
    let detail = 'No API call · 0 tokens · $0.00 conversion cost';
    if (row.source === 'cache') {
      detail = (row.cachedModel || provider) + ' · No new call · 0 new tokens · $0.00';
    } else if (row.state === 'pending') detail = provider + ' selected · Waiting for playback';
    else if (row.state === 'working') detail = 'In progress';
    else if (row.source === 'none' && row.state === 'failed') detail = 'Conversion details unavailable';
    else if (row.attempts.length) detail = 'No additional API call';
    line.append(node('strong', local[row.source] || 'Local'), node('small', detail));
    card.append(line);
  }
  return card;
}

// Keep this view private and paged independently of the 200-event playback summary.
export function conversionHistory(api) {
  const cursors = [null];
  let next, version = 0;
  async function load(direction) {
    if (direction === 'latest') cursors.splice(1);
    if (direction === 'older' && next) cursors.push(next);
    if (direction === 'newer' && cursors.length > 1) cursors.pop();
    const before = cursors.at(-1);
    const request = ++version;
    const target = get('conversions');
    try {
      const data = await api('measurements' + (before ? '?before=' + encodeURIComponent(before) : ''));
      if (request !== version) return;
      next = data.next;
      target.replaceChildren(...data.rows.map(conversion));
      if (!data.rows.length) target.append(node('small', 'No conversions yet.'));
      get('paging').hidden = !next && !before;
      get('newer').disabled = !before;
      get('older').disabled = !next;
      if (direction === 'older' || direction === 'newer') target.scrollIntoView();
    } catch (error) {
      if (request === version) target.replaceChildren(node('p', error.message));
    }
  }
  get('older').onclick = () => load('older');
  get('newer').onclick = () => load('newer');
  return load;
}
