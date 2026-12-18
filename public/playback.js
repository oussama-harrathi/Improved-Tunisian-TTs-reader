const stages = {
  pending: 'Queued', working: 'Converting', generating: 'Generating speech',
  playing: 'Playing', played: 'Completed', skipped: 'Skipped', failed: 'Failed'
};

export function audioHelp(audio) {
  if (audio.state === 'blocked') return 'Click Enable audio in the player tab. In OBS, use Interact → Enable audio.';
  if (audio.state === 'connecting') return 'Checking audio. Look for an Enable audio button in the player.';
  if (!audio.ready) return 'Open your player in a browser tab or copy the private link into OBS.';
  if (audio.count > 1) return 'Multiple players connected. First ready plays. Close any extras.';
  return 'One player is ready. Keep it open and unmuted.';
}

export function timings(m) {
  const fields = [['Approval', m.approvalWait], ['Overlay wait', m.overlayWait], ['Queue', m.wait],
    ['Convert', m.conversion], ['Speech to first audio', m.speechFirst], ['Speech total', m.synthesis],
    ['Player startup', m.buffer], ['Playback', m.duration]];
  return fields.filter(([, n]) => Number.isFinite(n)).map(([label, n]) => label + ' ' + n + ' ms').join(' · ');
}

export function playbackStatus({ state, reason }) {
  return (stages[state] || state) + (reason ? ' · ' + reason : '');
}

export function sourceLabel({ provider, payment }) {
  if (provider === 'ba9chich-approved') return 'Ba9chich · Payment ' + payment + ' · Player';
  if (provider === 'ba9chich-cue') return 'Ba9chich · Payment ' + payment + ' · Private cue';
  return provider === 'preview' ? 'Manual test · Private' : 'Manual test · Overlay';
}

export const speechLabels = {
  eleven_v4_turbo: 'v4 Turbo', eleven_multilingual_v2: 'Multilingual v2', eleven_flash_v2_5: 'Flash v2.5'
};
