import { player } from './player.js';
const status = document.querySelector('#overlayStatus');
const button = document.querySelector('#unlock');
const alert = document.querySelector('#alert');
const browser = new URLSearchParams(location.search).get('browser') === '1';
document.body.classList.toggle('browser-player', browser);
const token = location.hash.slice(1) || sessionStorage.getItem('obs');
history.replaceState(null, '', browser ? '/overlay?browser=1' : '/overlay');
if (token) sessionStorage.setItem('obs', token);
const socket = io({ auth: { role: 'overlay', token } });
let timer, statusTimer, attempt = 0;
function feedback(message) {
  clearTimeout(statusTimer);
  status.textContent = message;
}
function show(title, text) {
  alert.hidden = false;
  alert.querySelector('strong').textContent = title;
  alert.querySelector('p').textContent = text;
  clearTimeout(timer);
  timer = setTimeout(() => { alert.hidden = true; }, 5500);
}
function blocked() {
  feedback(browser ? 'Audio blocked. Enable audio below, then return to Studio.' : 'Audio blocked. In OBS, choose Interact → Enable audio.');
  button.hidden = false;
  button.disabled = false;
  if (socket.connected) socket.emit('blocked');
}
const unlock = player(socket, clip => show((clip.approved ? 'Ba9chich' : clip.cue ? 'Simulation' : 'Test') + ' · ' + clip.amount + ' diamonds',
  clip.original), blocked);
async function ready() {
  const current = ++attempt;
  feedback('Enabling audio…');
  button.disabled = true;
  try {
    await unlock();
    if (attempt !== current || !socket.connected) return;
    button.hidden = true;
    feedback('Audio enabled · Connecting to Sout…');
    socket.emit('ready');
  } catch { if (attempt === current) blocked(); }
}
button.onclick = ready;
socket.on('connect', ready);
socket.on('active', active => {
  feedback(active ? (browser ? 'Audio ready · Keep this tab open and unmuted. Return to Studio to approve donations.' : 'Audio ready') :
    'Standby · Another player is active');
  if (active && !browser) statusTimer = setTimeout(() => feedback(''), 1800);
});
socket.on('alert', data => show(data.reason, data.text));
socket.on('connect_error', () => feedback(socket.active ? 'Reconnecting to Sout…' :
  'Link expired or invalid. Open a new player from Sout.'));
socket.on('disconnect', reason => {
  attempt++;
  button.hidden = true;
  alert.hidden = true;
  feedback(reason === 'io server disconnect' ? 'Access revoked. Reopen the player from Sout.' : 'Reconnecting…');
});
