// A single element stays unlocked. Stream complete MP3 frames with MSE where supported.
export function player(socket, display = () => {}, blocked = () => {}) {
  const audio = new Audio();
  let current, url;
  function reset() {
    current = null;
    audio.onplaying = audio.onended = audio.onerror = null;
    audio.pause();
    audio.removeAttribute('src');
    audio.load();
    if (url) URL.revokeObjectURL(url);
    url = null;
  }
  async function unlock() {
    if (current) return;
    // 10 ms of silence for the browser's user gesture gate.
    const wav = new Uint8Array(124);
    const view = new DataView(wav.buffer);
    for (const [at, text] of [[0,'RIFF'],[8,'WAVEfmt '],[36,'data']]) wav.set(new TextEncoder().encode(text), at);
    for (const [at, val] of [[4,116],[16,16],[20,65537],[24,8000],[28,8000],[32,524289],[40,80]]) view.setUint32(at,val,true);
    wav.fill(128, 44);
    reset();
    audio.src = url = URL.createObjectURL(new Blob([wav], { type: 'audio/wav' }));
    await audio.play();
  }
  function finish(state) {
    if (!current) return;
    socket.emit('progress', current.id, state);
    reset();
  }
  function start(clip) {
    if (current !== clip || clip.started) return;
    clip.started = true;
    audio.play().catch(error => {
      if (current !== clip) return;
      if (error.name === 'NotAllowedError') blocked();
      finish('error');
    });
  }
  function pump(clip) {
    if (current !== clip || !clip.buffer || clip.buffer.updating) return;
    try {
      if (clip.chunks.length) {
        clip.buffer.appendBuffer(clip.chunks.shift());
        start(clip);
      } else if (clip.ended && clip.media.readyState === 'open') clip.media.endOfStream();
    } catch { finish('error'); }
  }
  socket.on('begin', data => {
    reset();
    const clip = current = { ...data, chunks: [] };
    display(data);
    audio.volume = data.volume;
    audio.playbackRate = audio.defaultPlaybackRate = data.speed;
    audio.onplaying = () => socket.emit('progress', data.id, 'playing');
    audio.onended = () => finish('ended');
    audio.onerror = () => finish('error');
    if (!data.cue && window.MediaSource?.isTypeSupported('audio/mpeg')) {
      const media = clip.media = new MediaSource();
      media.addEventListener('sourceopen', () => {
        if (clip !== current) return;
        try {
          clip.buffer = media.addSourceBuffer('audio/mpeg');
          clip.buffer.addEventListener('updateend', () => pump(clip));
          pump(clip);
        } catch { finish('error'); }
      }, { once: true });
      audio.src = url = URL.createObjectURL(media);
    }
  });
  socket.on('chunk', (id, bytes) => {
    if (current?.id !== id) return;
    current.chunks.push(bytes);
    if (current.media) pump(current);
  });
  socket.on('end', id => {
    if (current?.id !== id) return;
    current.ended = true;
    if (current.media) return pump(current);
    const blob = new Blob(current.chunks, { type: current.cue ? 'audio/wav' : 'audio/mpeg' });
    audio.src = url = URL.createObjectURL(blob);
    start(current);
  });
  socket.on('stop', id => { if (current?.id === id) reset(); });
  socket.on('disconnect', reset);
  return unlock;
}
