import { player } from './player.js';
import { conversionHistory, money } from './measurements.js';
import { webhookPanel } from './webhooks.js';
import { audioHelp, playbackStatus, sourceLabel, speechLabels, timings } from './playback.js';
import { offAirTest } from './off-air.js';
const $ = id => document.getElementById(id);
const token = sessionStorage.getItem('dashboard');
let socket, unlock, state, timer, exampleIndex = 0, version = 0;
const labels = {
  demo: 'Simulation', cue: 'Local cue', openai: 'OpenAI', groq: 'Groq',
  ...speechLabels
};

function element(tag, text, cls) {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  if (cls) node.className = cls;
  return node;
}
function wave(node, length = 86) {
  for (let i = 0; i < length; i++) {
    const bar = element('i');
    const x = i / length;
    const amplitude = (.54 + .46 * Math.cos(x * 32)) * (.34 + .66 * Math.cos(x * 109) ** 2);
    bar.style.height = (5 + amplitude * 82) + '%';
    bar.style.background = i % 23 < 4 ? '#cbff84' : (i % 7 < 2 ? '#f0d7ff' : '#9a91ff');
    node.append(bar);
  }
}
document.querySelectorAll('.wave').forEach(node => wave(node));

function toast(message) {
  clearTimeout(timer);
  $('toast').textContent = message;
  $('toast').hidden = false;
  timer = setTimeout(() => { $('toast').hidden = true; }, 4500);
}
function action(node, callback) {
  node.onclick = async () => {
    node.disabled = true;
    try { await callback(); } catch (error) { toast(error.message); }
    finally { node.disabled = false; }
  };
}
function signOut(expired = false) {
  if (expired) sessionStorage.setItem('expired', '1');
  sessionStorage.removeItem('dashboard');
  location.replace('/');
}
async function api(path, body) {
  const response = await fetch('/api/' + path, {
    method: body ? 'POST' : 'GET',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
    body: JSON.stringify(body)
  });
  if (response.status === 404 && !response.headers.get('content-type')?.includes('application/json'))
    throw new Error('Restart Sout to load the updated dashboard.');
  const result = await response.json();
  if (response.status === 401 && token) signOut(true);
  if (!response.ok) throw new Error(result.error);
  return result;
}
async function login(body) {
  const result = await api('session', body);
  sessionStorage.setItem('dashboard', result.token);
  location.reload();
}
function selectExample(next) {
  exampleIndex = (exampleIndex + next) % state.examples.length;
  $('original').value = state.examples[exampleIndex];
  $('reading').value = '';
}
function setOptions(id, choices) {
  $(id).replaceChildren(...choices.map(value => new Option(labels[value], value)));
}
function providerNotice() {
  const free = $('converter').value === 'demo' && $('speech').value === 'cue';
  $('paidLabel').hidden = free;
  $('paid').checked = false;
  $('notice').textContent = free
    ? 'Simulation plays a chime. Use an example, an Arabic message or a custom reading.'
    : 'Selected providers may bill your account. An edited reading bypasses conversion. A local cue plays a chime.';
}
function settingsForm() {
  const fields = $('settings').elements;
  const models = state.donationModels;
  $('donationConverter').replaceChildren(...['openai', 'groq'].map(key =>
    new Option(labels[key] + ' · ' + models[key] + (state.converters.includes(key) ? '' : ' (unavailable)'), key)));
  setOptions('donationSpeech', models.speech);
  for (const [k,v] of Object.entries(state.settings)) {
    if (k === 'enabled') fields[k].checked = v;
    else if (k === 'blocked') fields[k].value = v.join('\n');
    else if (k === 'nicknames') fields[k].value = Object.entries(v).map(([a,b]) => a + ' = ' + b).join('\n');
    else fields[k].value = v;
  }
  $('settings').oninput();
}
$('settings').oninput = () => {
  const fields = $('settings').elements;
  $('volumeOut').value = Math.round(fields.volume.value * 100) + '%';
  $('speedOut').value = fields.speed.value + '×';
};
$('settings').onsubmit = async event => {
  event.preventDefault();
  try {
    const fields = $('settings').elements;
    const lines = name => fields[name].value.split('\n').map(s => s.trim()).filter(Boolean);
    const pairs = lines('nicknames').map(line => line.split('=').map(s => s.trim()));
    if (pairs.some(pair => pair.length !== 2)) throw new Error('Use word = reading for each override.');
    await api('settings', {
      minimum: Number(fields.minimum.value), volume: Number(fields.volume.value), speed: Number(fields.speed.value),
      enabled: fields.enabled.checked, voice: fields.voice.value.trim(),
      donationConverter: fields.donationConverter.value, donationSpeech: fields.donationSpeech.value,
      blocked: lines('blocked'), nicknames: Object.fromEntries(pairs)
    });
    await refresh();
    toast('Settings saved for ' + state.name);
  } catch (error) { toast(error.message); }
};

const loadMeasurements = conversionHistory(api);
function renderHistory() {
  const container = $('history');
  container.replaceChildren();
  if (!state.history.length) {
    const empty = element('div', null, 'empty');
    const bars = element('div', null, 'wave');
    wave(bars, 25);
    empty.append(bars, element('h2', 'Ready for a sound check'),
      element('p', 'Your messages and readings will appear here.'));
    container.append(empty);
  }
  for (const row of state.history) {
    const box = element('article', null, 'entry');
    const title = element('div', null, 'title');
    const m = row.metrics;
    title.append(element('strong', row.provider === 'ba9chich-approved' ? playbackStatus(row) :
      row.reason || playbackStatus(row), row.state),
      element('span', sourceLabel(row) + ' · ' + row.amount + ' ' + row.asset));
    box.append(title);
    for (const text of [row.original, m.reading]) {
      if (!text) continue;
      const p = element('p', text);
      p.dir = 'auto';
      box.append(p);
    }
    const ms = n => n == null ? '—' : n + ' ms';
    if (m.speech) {
      box.append(element('small', (m.source || m.converter) + ' · ' + labels[m.speech] + ' · ' +
        (m.cached ? 'cache hit · ' : '') + 'Reserved ' + money(m.reservedUsd ?? m.estimate ?? 0)));
      box.append(element('small', timings(m)));
      box.append(element('small', 'First audio ' + ms(m.firstAudio) + ' · Browser ' + ms(m.playback)));
    }
    if (row.provider === 'ba9chich-cue') {
      container.append(box);
      continue;
    }
    const edit = element('button', !state.hosted && row.provider === 'ba9chich-approved' ? 'Copy to manual test' : 'Edit reading', 'link');
    edit.onclick = () => {
      $('original').value = row.original;
      $('amount').value = row.amount;
      $('reading').value = m.reading || '';
      $('reading').focus();
    };
    box.append(edit);
    container.append(box);
  }
  $('reports').replaceChildren();
  if (!$('stats').hidden) loadMeasurements();
  if (!state.stats.length) $('reports').append(element('p', 'No completed playbacks yet.'));
  for (const report of state.stats) {
    const section = element('article');
    section.append(element('strong', report.label),
      element('small', report.count + ' attempts · ' + report.failures + ' failures'));
    const names = { conversion: 'Conversion', firstAudio: 'First audio', playback: 'Browser playback', wait: 'Queue wait' };
    for (const [metric, values] of Object.entries(report.timings)) {
      section.append(element('div', names[metric] + '  ' + values.map(value => value ?? '—').join(' / ')));
    }
    $('reports').append(section);
  }
}
async function refresh(initial = false) {
  const request = ++version;
  const before = webhook.before;
  const data = await api('state' + (before ? '?beforeDelivery=' + encodeURIComponent(before) : ''));
  if (request !== version) return;
  state = data;
  if (initial) {
    settingsForm();
    if (state.hosted) {
      $('setup').hidden = false;
      $('editorTitle').textContent = 'Saved pronunciation';
      for (const selector of ['#example', '#studio .fields', '#studio .actions', '#studio .actions + small'])
        document.querySelector(selector).hidden = true;
      $('reading').placeholder = 'Save your preferred reading for this exact phrase';
      $('expiry').textContent = 'Sign in again at ' + new Date(state.expires).toLocaleTimeString() + ' · Your player stays connected';
    } else selectExample(0);
    setOptions('converter', state.converters);
    setOptions('speech', state.voices);
    providerNotice();
    if (state.hosted) $('notice').textContent = 'Save a reading to reuse it privately in your room.';
    $('mode').textContent = state.voices.length + state.converters.length === 2 ? 'Simulation only' : 'Providers enabled';
    if (state.hosted) $('mode').textContent = state.connection.approval.issue ? 'Paid playback unavailable' : 'Manual approval';
    $('workspace').hidden = false;
  }
  $('name').textContent = state.name;
  $('avatar').textContent = state.name[0];
  $('usage').replaceChildren(element('div', state.usage.calls + ' / ' + state.caps.calls + ' calls reserved'),
    element('div', state.usage.characters + ' / ' + state.caps.chars + ' chars'),
    element('div', 'Reserved ' + money(state.usage.reservedUsd ?? state.usage.estimate)));
  $('status').textContent = state.online ? 'Overlay ready' : state.audio.state === 'blocked' ?
    'Audio blocked' : state.audio.state === 'connecting' ? 'Checking audio' : 'Player disconnected';
  $('status').classList.toggle('online', state.online);
  $('help').textContent = audioHelp(state.audio);
  $('minimum').textContent = state.settings.enabled ? 'Minimum ' + state.settings.minimum + ' diamonds' : 'TTS off';
  if (state.hosted) $('setupVoice').textContent = $('minimum').textContent + ' · ' + labels[state.settings.donationSpeech] + ' · Voice ' + state.settings.voice;
  webhook.render(state.connection, state.audio, state.donationModels, !!state.offAir);
  if (state.offAir) guide.render(state);
  $('count').textContent = state.pending + ' waiting';
  renderHistory();
}
for (const button of document.querySelectorAll('[data-page]')) {
  button.onclick = () => {
    for (const tab of document.querySelectorAll('[data-page]')) {
      tab.classList.toggle('selected', button === tab);
      $(tab.dataset.page).hidden = button !== tab;
    }
    $('heading').textContent = button.textContent;
    if (button.dataset.page === 'settings') settingsForm();
    if (button.dataset.page === 'stats') loadMeasurements('latest');
  };
}
async function submit(privateTest) {
  if (!$('paidLabel').hidden && !$('paid').checked) throw new Error('Confirm provider usage first.');
  if (privateTest) await unlock();
  const result = await api('test', {
    privateTest, socket: socket.id, amount: Number($('amount').value), original: $('original').value,
    reading: $('reading').value.trim(), converter: $('converter').value, speech: $('speech').value, paid: $('paid').checked
  });
  $('paid').checked = false;
  toast(result.reason || (privateTest ? 'Private preview queued' :
    state.online ? 'Sent to overlay' : 'Queued. Open your overlay to play.'));
}
$('setupSettings').onclick = () => document.querySelector('[data-page="settings"]').click();
$('setupHook').onclick = () => $('connect').click();
action($('logout'), async () => { await api('logout', {}); signOut(); });
action($('preview'), () => submit(true));
action($('send'), () => submit(false));
action($('save'), async () => {
  if (!$('reading').value.trim()) throw new Error('Enter the reading you want to save.');
  await api('correction', { original: $('original').value, reading: $('reading').value.trim() });
  toast('Private phrase saved. Leave the reading empty to use it.');
});
action($('forget'), async () => {
  await api('correction', { original: $('original').value, reading: '' });
  $('reading').value = '';
  toast('Saved phrase removed');
});
$('original').oninput = () => { $('reading').value = ''; };
$('example').onclick = () => selectExample(1);
$('converter').onchange = $('speech').onchange = providerNotice;
for (const id of ['skip','clear']) action($(id), () => api('control', { action: id }));
const webhook = webhookPanel({ api, refresh, toast, player: async () => {
  if (!socket?.connected) throw new Error('Reconnect the dashboard to play a cue.');
  await unlock();
  return socket.id;
} });
const guide = offAirTest({ api, refresh, action, disconnect: () => socket?.disconnect() });
action($('open'), async () => {
  const page = window.open('about:blank', '_blank');
  if (!page) throw new Error('Allow popups or copy the OBS link.');
  page.opener = null;
  page.sessionStorage.removeItem('dashboard');
  try {
    const url = new URL((await api('link', {})).link);
    url.searchParams.set('browser', '1');
    page.location.replace(url.href);
  }
  catch (error) { page.close(); throw error; }
});
action($('copy'), async () => {
  await navigator.clipboard.writeText((await api('link', {})).link);
  toast('Private OBS link copied. Keep it secret.');
});
action($('rotate'), async () => {
  if (!confirm('Disconnect all overlays and invalidate your old OBS link?')) return;
  await api('link', { rotate: true });
  toast('Link rotated. Reopen the player or copy the replacement link.');
});

async function start() {
  if (!token) {
    const { demo, offAir } = await api('info');
    if (offAir) {
      document.querySelector('#demos p').textContent = 'Select Makki to test one synthetic donation in your browser. Stay off-air. No OBS needed.';
      document.querySelector('[data-demo="Gouba"]').hidden = true;
      document.querySelector('#demos small').textContent = 'No provider call until you explicitly approve charges.';
    }
    $('login').hidden = false;
    $('demos').hidden = !demo;
    $('credentials').hidden = demo;
    if (!demo && sessionStorage.getItem('expired')) {
      sessionStorage.removeItem('expired');
      $('loginHelp').textContent = 'Your session ended. Sign in again to review donations. Your private player has its own link.';
    }
    for (const b of document.querySelectorAll('[data-demo]')) action(b, () => login({ demo: b.dataset.demo }));
    $('credentials').onsubmit = e => {
      e.preventDefault();
      login(Object.fromEntries(new FormData(e.target))).catch(error => toast(error.message));
    };
    return;
  }
  await refresh(true);
  socket = io({ auth: { role: 'dashboard', token } });
  unlock = player(socket, () => {}, () => toast('Audio blocked. Allow sound and preview again.'));
  let debounce;
  const update = () => {
    clearTimeout(debounce);
    debounce = setTimeout(() => refresh().catch(error => toast(error.message)), 60);
  };
  socket.on('connect', update);
  socket.on('update', update);
  socket.on('disconnect', reason => {
    if (reason === 'io client disconnect') return;
    toast('Dashboard disconnected. Checking session…');
    if (reason === 'io server disconnect') update();
  });
  socket.on('connect_error', update);
}
start().catch(error => toast(error.message));
