import { audioHelp, playbackStatus, speechLabels } from './playback.js';

const get = id => document.getElementById(id);
function text(tag, value, cls) {
  const node = document.createElement(tag);
  node.textContent = value;
  if (cls) node.className = cls;
  return node;
}
const timestamp = date => new Date(date).toISOString().replace('T', ' ').replace('Z', ' UTC');

export function webhookPanel({ api, refresh, toast, player }) {
  let link, before = null, watching = null, guided = false;
  const dialog = get('connection');
  const notice = message => {
    if (!dialog.open) return toast(message);
    get('hookNotice').textContent = message;
  };
  function button(node, task) {
    node.onclick = async () => {
      node.disabled = true;
      try { await task(); }
      catch (error) { notice(error.message); }
      finally { node.disabled = false; }
    };
  }
  async function change(action, message) {
    watching = null;
    if (action === 'disconnect') await api('disconnect', {});
    else await api('ba9chich/link', { action });
    await refresh();
    notice(message);
  }

  get('connect').onclick = () => {
    before = null;
    dialog.showModal();
    dialog.scrollTop = 0;
    refresh().catch(() => notice('Cannot refresh the inbox.'));
  };
  get('dismiss').onclick = () => dialog.close();
  dialog.onclose = () => { before = null; };
  button(get('createHook'), () => change('create', 'URL created. Waiting for the first delivery.'));
  button(get('copyHook'), async () => {
    const { url } = await api('ba9chich/link', { action: 'copy' });
    try { await navigator.clipboard.writeText(url); }
    catch { return notice('Allow clipboard access, then try copying again.'); }
    notice(link.local ? 'Local-only URL copied for PowerShell. Ba9chich cannot reach it.' :
      'Private URL copied. Paste it into Ba9chich and save.');
  });
  button(get('toggleHook'), () => link.enabled ?
    change('disable', 'Disabled in Sout. Deliveries to this URL are rejected.') :
    change('enable', 'Enabled in Sout. Check your saved Ba9chich settings.'));
  button(get('rotateHook'), () => {
    if (confirm('Immediately revoke this URL and enable a new one?')) {
      return change('rotate', 'URL replaced. Copy the new URL and save it in Ba9chich.');
    }
  });
  button(get('disconnect'), () => {
    if (confirm('Revoke the webhook URL? Past receipts will remain in your inbox.')) {
      return change('disconnect', 'Disconnected. Disable your webhook in Ba9chich and save.');
    }
  });
  button(get('checkHook'), () => refresh());
  async function page(cursor) {
    before = cursor;
    await refresh();
    get('inboxHeading').scrollIntoView();
  }
  button(get('olderDeliveries'), () => page(link.next));
  button(get('newestDeliveries'), () => page(null));
  button(get('watchHook'), async () => {
    before = null;
    await refresh();
    if (!link.enabled) return;
    watching = link.events[0]?.id || '';
    notice('Waiting for the next delivery. Run the simulation now.');
  });

  function approvalControls(event, audio, models) {
    const { issue, version, converter, speech, voice } = link.approval;
    const selected = models[converter] + ' → ElevenLabs ' + speechLabels[speech];
    const blocked = issue || ((!audio.ready || (guided && audio.count !== 1)) && audioHelp(audio));
    const row = text('div', '', 'row obs-actions');
    const approve = text('button', 'Approve & play');
    approve.disabled = !!blocked;
    const detail = text('small', blocked || 'Paid · ' + selected);
    button(approve, async () => {
      const instruction = guided ? 'Local synthetic payment ' + event.paymentID +
        '. Enable live providers for this sample only? Your existing API accounts may be charged.' :
        'Check the ID, amount and message against Ba9chich first. The sender is unverified.\nPayment ' +
        event.paymentID + ' · ' + event.amount + ' ' + event.asset + '\n“' + event.message + '”';
      if (!confirm(instruction + '\n\n' + selected + '\nVoice ' + voice +
        '\n\nAllow provider charges and play once on your active player?')) return;
      try {
        const result = await api('ba9chich/approve', { receipt: event.receipt, version, paid: true,
          ...(guided ? { offAirConsent: true } : {}) });
        notice(result.duplicate ? 'Already approved. No second playback.' : 'Approved for your player.');
      } catch (error) {
        detail.textContent = error.message;
        throw error;
      }
      await refresh();
    });
    row.append(approve, detail);
    return row;
  }

  function delivery(event, latest, online, models) {
    const box = document.createElement('article');
    box.className = 'delivery';
    const title = document.createElement('div');
    title.className = 'title';
    const status = event.status + (event.reason ? ' · ' + event.reason : '');
    const original = event.status === 'Accepted for review';
    const stage = event.playback ? playbackStatus(event.playback) :
      event.currentReason ? 'Skipped · ' + event.currentReason :
      !event.current ? 'Previous URL' : !link.enabled ? 'Webhook disabled' : 'Pending approval';
    title.append(text('strong', original ? stage : status, event.playback?.state || 'skipped'),
      text('small', (latest ? 'Last received · ' : '') + timestamp(event.received)));
    const message = text('span', event.message.trim() ? event.message : 'No message', 'message');
    message.dir = 'auto';
    const details = text('strong', 'Payment ' + event.paymentID + ' · Amount ' + event.amount + ' · Asset ');
    details.append(text('bdi', event.asset || '(empty asset)', 'asset-name'), ' · ', text('bdi', event.donor));
    box.append(title, details, message,
    text('small', 'Delivery received — unverified · Sender authentication not verified' +
      (event.current ? '' : ' · Previous URL')));
    if (event.status === 'Duplicated') box.append(text('small', 'Duplicate ignored. Showing the first receipt for this payment.'));
    if (!original && event.playback) box.append(text('strong', 'Player · ' + stage, 'obs-status ' + event.playback.state));
    if (event.canApprove) box.append(approvalControls(event, online, models));
    if (!latest) {
      const diagnostics = document.createElement('details');
      diagnostics.append(text('summary', 'Header diagnostics'));
      if (event.diagnostics) {
        const { signatures, timestamp } = event.diagnostics;
        for (const header of signatures) {
          diagnostics.append(text('small', header.name + ' · Apparent encoding ' + header.encoding));
        }
        if (!signatures.length) diagnostics.append(text('small', 'No signature-like header detected.'));
        diagnostics.append(text('small', 'Timestamp header ' + (timestamp ? 'present' : 'absent')));
      } else {
        diagnostics.append(text('small', (event.signatureHint ? 'Signature-like header present. ' : '') +
          'Detailed header diagnostics unavailable for this older delivery.'));
      }
      box.append(diagnostics);
      if (event.cue) box.append(text('small', 'Private cue · ' + event.cue));
      else if (event.eligible) {
        const play = text('button', 'Confirm & play private cue', 'secondary');
        button(play, async () => {
          if (!confirm('Have you checked payment ' + event.paymentID + ' in Ba9chich? Play one chime in this tab?')) return;
          const socket = await player();
          const result = await api('ba9chich/review', { receipt: event.receipt, socket });
          notice(result.duplicate ? 'This cue has already been requested.' : 'Private cue queued.');
          await refresh();
        });
        box.append(play);
      }
    }
    return box;
  }

  function render(data, online, models, offAir = false) {
    guided = offAir;
    if (!data || typeof data !== 'object') {
      get('linkHelp').textContent = 'Restart the Sout server to enable the new receiver.';
      return;
    }
    link = data;
    const { enabled, created, local, events } = link;
    const latest = link.latest || events[0];
    get('olderDeliveries').hidden = !link.next;
    get('newestDeliveries').hidden = !before;
    const delivered = latest?.current;
    const status = !created ? 'Disabled · Disconnected' : !enabled ? 'Disabled in Sout' :
      delivered ? 'Enabled · Delivery received — unverified' : 'Enabled · URL created';
    get('webhookState').textContent = 'Ba9chich · ' + status;
    get('webhookState').classList.toggle('online', enabled);
    get('linkState').textContent = status;
    get('linkType').textContent = local ? 'Local only' : 'Public HTTPS URL';
    get('linkHelp').textContent = local ?
      'Ba9chich cannot reach this local URL. Test it in PowerShell or configure the dedicated HTTPS receiver first.' :
      'The receiver has an HTTPS address. Creating a URL alone does not confirm delivery.';
    get('createHook').hidden = created;
    for (const id of ['copyHook', 'toggleHook', 'rotateHook', 'disconnect']) get(id).hidden = !created;
    get('toggleHook').textContent = enabled ? 'Disable in Sout' : 'Enable in Sout';
    get('watchHook').disabled = !enabled;
    if (!enabled) watching = null;
    if (watching !== null && delivered && latest.id !== watching) {
      watching = null;
      notice('New delivery received · Payment ' + latest.paymentID + ' · ' + latest.status +
        '. Compare it with Ba9chich to confirm your simulation. The sender is unverified.');
    }
    get('lastDelivery').hidden = !latest;
    get('lastDelivery').replaceChildren(...(latest ? [delivery(latest, true, online, models)] : []));
    get('webhookInbox').replaceChildren(...(events.length ? events.map(event => delivery(event, false, online, models)) :
      [text('small', 'No deliveries received yet.')]));
  }
  return { render, get before() { return before; } };
}
