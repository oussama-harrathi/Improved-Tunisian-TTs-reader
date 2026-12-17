const stages = {
  pending: 'Queued', working: 'Converting', generating: 'Generating speech',
  playing: 'Playing', played: 'Completed', skipped: 'Skipped', failed: 'Failed'
};

export function audioHelp(audio) {
  if (audio.state === 'blocked') return 'Audio blocked. Right-click the OBS Browser Source → Interact → Enable audio.';
  if (audio.state === 'connecting') return 'Checking browser audio. If prompted, use Interact → Enable audio.';
  if (!audio.ready) return 'Disconnected. Copy the OBS link into a Browser Source or refresh the existing source.';
  if (audio.count > 1) return 'Multiple overlays connected. Close extra browser tabs so only OBS receives audio.';
  return 'One overlay is ready. Check the recording to verify sound.';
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
  if (provider === 'ba9chich-approved') return 'Ba9chich · Payment ' + payment + ' · OBS';
  if (provider === 'ba9chich-cue') return 'Ba9chich · Payment ' + payment + ' · Private cue';
  return provider === 'preview' ? 'Manual test · Private' : 'Manual test · Overlay';
}

export const speechLabels = {
  eleven_v4_turbo: 'v4 Turbo', eleven_multilingual_v2: 'Multilingual v2', eleven_flash_v2_5: 'Flash v2.5'
};
