import { playbackStatus, speechLabels, timings } from './playback.js';
import { money } from './measurements.js';

const get = id => document.getElementById(id);
const write = (id, value) => { get(id).textContent = value; };

function providerResult(metrics) {
  const call = metrics.attempts?.at(-1);
  const conversion = call ? [call.model || call.provider, call.httpStatus ? 'HTTP ' + call.httpStatus : 'No response',
    (call.usage?.total ?? 'Unknown') + ' tokens', 'Est. token cost ' + money(call.costUsd)].join(' · ') :
    metrics.cached ? 'Conversion cache hit' : 'Conversion · ' + (metrics.source || 'Waiting');
  const speech = metrics.firstAudio != null ? 'audio received' :
    metrics.synthesis != null ? 'no audio received' : 'waiting for audio';
  return conversion + ' · ElevenLabs ' + (speechLabels[metrics.speech] || '') + ' · ' + speech +
    ' · Budget reserved ' + money(metrics.reservedUsd || 0);
}

export function offAirTest({ api, refresh, action, disconnect }) {
  let payment;
  const checked = sessionStorage.getItem('checkReplay');
  get('generateSample').onclick = async () => {
    get('generateSample').disabled = true;
    try {
      await api('off-air/delivery', {});
      await refresh();
      get('lastDelivery').scrollIntoView({ block: 'nearest' });
    } catch (error) {
      write('guideHint', error.message);
      get('generateSample').disabled = false;
    }
  };
  action(get('endTest'), async () => {
    if (!confirm('End provider testing and close this temporary Sout server?')) return;
    await api('off-air/end', {});
    sessionStorage.removeItem('dashboard');
    sessionStorage.removeItem('checkReplay');
    disconnect();
    get('workspace').hidden = true;
    const end = document.createElement('p');
    end.className = 'card';
    end.textContent = 'Off-air test ended. Remove the temporary OBS source and close this tab.';
    document.body.append(end);
  });
  get('guideReload').onclick = () => {
    sessionStorage.setItem('checkReplay', payment);
    location.reload();
  };
  get('heardOnce').onclick = () => {
    write('guideVerdict', 'You confirmed one spoken sentence in the recording. Choose End test & exit.');
  };
  get('heardIssue').onclick = () => {
    write('guideVerdict', 'Check the OBS mixer, track selection, source volume and extra overlays. Use a fresh sample for another attempt. Approval can incur new charges.');
  };
  function render(state) {
    const { settings, offAir, connection, donationModels } = state;
    if (payment !== offAir.payment) write('guideVerdict', '');
    payment = offAir.payment;
    get('guide').hidden = get('guideSample').hidden = false;
    for (const selector of ['#studio .columns', '#studio .connection', '#open', '#rotate']) {
      document.querySelector(selector).hidden = true;
    }
    write('mode', 'Off-air · Approval required');
    write('guideVoice', 'Voice ' + settings.voice + ' · Minimum ' + settings.minimum + ' · ' +
      donationModels[settings.donationConverter] + ' → ' + speechLabels[settings.donationSpeech]);
    write('guideSettings', (offAir.saved ? 'Copied saved settings. ' : 'Using local defaults. ') +
      'Check Voice & filters for GPT-5.4 mini, v4 Turbo and your voice. Save changes, then return to Studio.');
    const row = state.history.find(r => r.provider === 'ba9chich-approved' && r.payment === payment);
    const event = connection.events.find(e => e.paymentID === payment);
    const pending = payment && !event?.reason && (!row || ['pending', 'working', 'generating', 'playing'].includes(row.state));
    const issue = !settings.enabled ? 'Enable TTS in Voice & filters.' :
      settings.minimum > 10 ? 'Set the temporary minimum to 10 or less.' :
      !settings.volume ? 'Raise the playback volume in Voice & filters.' : '';
    get('generateSample').disabled = !!(pending || issue);
    write('guideState', payment ? 'Payment ' + payment + ' · ' + (row ? playbackStatus(row) :
      event?.reason ? 'Skipped · ' + event.reason : 'Pending approval') : 'No delivery yet');
    write('guideHint', issue || connection.approval.issue || (pending ?
      'This test uses the real local webhook receiver. No payment is made.' :
      'A new ID and a different number keep this sample distinct. No tunnel is needed.'));
    get('guideResult').hidden = !row;
    if (!row) return;
    write('guideReading', row.metrics.reading || '');
    write('guideProviders', providerResult(row.metrics));
    write('guideTimings', timings(row.metrics));
    const complete = row.state === 'played';
    const once = offAir.jobs === 1 && offAir.sends === 1 && offAir.isolated;
    const reloaded = checked === payment;
    write('guideAudit', 'Approval jobs ' + offAir.jobs + ' · Overlay sends ' + offAir.sends +
      (offAir.isolated ? ' · No delivery to Gouba' : ' · Unexpected room detected') +
      (complete && reloaded && once ? ' · No replay after refresh' : ''));
    get('guideReload').hidden = !complete || reloaded;
    get('guideConfirm').hidden = !complete || !reloaded || !once;
  }
  return { render };
}
