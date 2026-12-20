(() => {
  const storageKey = 'pro-quiz-study-audio';
  const tracks = [
    { id: 'rain', name: 'Mưa rơi', file: 'focus-mua-roi-15s', level: 35 },
    { id: 'cafe', name: 'Quán cà phê', file: 'focus-quan-cafe-15s', level: 0 },
    { id: 'brown', name: 'Brown noise', file: 'focus-brown-noise-15s', level: 8 },
    { id: 'lofi', name: 'Lo-fi study pad', file: 'focus-lofi-study-pad-15s', level: 0 },
    { id: 'piano', name: 'Piano chill', file: 'focus-piano-chill-15s', level: 25 }
  ];
  const panel = document.querySelector('#study-audio-panel');
  const toggle = document.querySelector('#study-audio-toggle');
  const playButton = document.querySelector('#study-audio-play');
  const status = document.querySelector('#study-audio-status');
  const masterInput = document.querySelector('#study-audio-master');
  const buffers = new Map();
  const loading = new Map();
  const sources = new Map();
  let context, masterGain, suspendTimer;
  let volume = 45;
  let wanted = false;
  let version = 0;
  let pending = false;

  function validVolume(value) {
    return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 100;
  }
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey));
    if (validVolume(saved?.volume)) volume = saved.volume;
    for (const track of tracks) {
      if (validVolume(saved?.levels?.[track.id])) track.level = saved.levels[track.id];
    }
  } catch {}

  function save() {
    try {
      localStorage.setItem(storageKey, JSON.stringify({
        volume,
        levels: Object.fromEntries(tracks.map(track => [track.id, track.level]))
      }));
    } catch {}
  }

  function renderControls() {
    for (const track of tracks) {
      document.querySelector('#study-track-' + track.id).value = track.level;
      document.querySelector('#study-value-' + track.id).value = track.level + '%';
      document.querySelector('#study-toggle-' + track.id).setAttribute('aria-pressed', String(track.level > 0));
    }
    masterInput.value = volume;
    document.querySelector('#study-audio-master-value').value = volume + '%';
    toggle.setAttribute('aria-pressed', String(wanted));
    playButton.textContent = wanted ? (pending ? '■ Dừng tải' : 'Ⅱ Tạm dừng') : '▶ Phát nhạc';
  }

  function setGain(gain, value) {
    gain.cancelScheduledValues(context.currentTime);
    gain.setTargetAtTime(value, context.currentTime, 0.06);
  }

  function updateVolumes() {
    if (!context) return;
    const total = Math.max(100, tracks.reduce((sum, track) => sum + track.level, 0));
    setGain(masterGain.gain, volume / 100 * 0.8);
    for (const track of tracks) {
      const source = sources.get(track.id);
      if (source) setGain(source.gain.gain, track.level / total);
    }
  }

  function stopTrack(id) {
    const current = sources.get(id);
    if (!current) return;
    sources.delete(id);
    setGain(current.gain.gain, 0);
    current.source.stop(context.currentTime + 0.25);
  }

  function pause() {
    wanted = false;
    pending = false;
    version++;
    for (const id of sources.keys()) stopTrack(id);
    clearTimeout(suspendTimer);
    if (context) suspendTimer = setTimeout(() => {
      if (!wanted && context.state === 'running') context.suspend().catch(() => {});
    }, 300);
    status.textContent = 'Đã tạm dừng. Cấu hình mix của bạn được giữ lại.';
    renderControls();
  }

  // Blend the end into the beginning once, then let Web Audio loop without timers.
  function loopBuffer(original) {
    const fade = Math.min(Math.round(original.sampleRate * 0.2), Math.floor(original.length / 4));
    const length = original.length - fade;
    const result = context.createBuffer(original.numberOfChannels, length, original.sampleRate);
    for (let channel = 0; channel < original.numberOfChannels; channel++) {
      const input = original.getChannelData(channel);
      const output = result.getChannelData(channel);
      output.set(input.subarray(fade));
      for (let i = 0; i < fade; i++) {
        const blend = i / (fade - 1);
        output[length - fade + i] = input[original.length - fade + i] * (1 - blend) + input[i] * blend;
      }
    }
    return result;
  }

  async function loadTrack(track) {
    if (buffers.has(track.id)) return buffers.get(track.id);
    if (loading.has(track.id)) return loading.get(track.id);
    const task = (async () => {
      const response = await fetch('/assets/audio/' + track.file + '.mp3', { signal: AbortSignal.timeout(30000) });
      if (!response.ok) throw new Error('Không tải được ' + track.name);
      const decoded = await context.decodeAudioData(await response.arrayBuffer());
      const buffer = loopBuffer(decoded);
      buffers.set(track.id, buffer);
      return buffer;
    })();
    loading.set(track.id, task);
    try { return await task; }
    finally { loading.delete(track.id); }
  }

  async function applyPlayback() {
    const currentVersion = ++version;
    const selected = tracks.filter(track => track.level > 0);
    for (const track of tracks) if (track.level === 0) stopTrack(track.id);
    if (!selected.length) {
      pause();
      status.textContent = 'Chọn ít nhất một âm thanh hoặc nhấn Mix dễ chịu.';
      return;
    }
    pending = true;
    status.textContent = 'Đang chuẩn bị âm thanh…';
    renderControls();
    updateVolumes();
    try {
      const Audio = window.AudioContext || window.webkitAudioContext;
      if (!Audio) throw new Error('Trình duyệt này chưa hỗ trợ phát nhạc mix.');
      if (!context) {
        context = new Audio();
        masterGain = context.createGain();
        masterGain.gain.value = 0;
        masterGain.connect(context.destination);
      }
      clearTimeout(suspendTimer);
      await context.resume();
      const results = await Promise.allSettled(selected.map(loadTrack));
      if (!wanted || currentVersion !== version) return;
      const errors = [];
      results.forEach((result, index) => {
        const track = selected[index];
        if (result.status === 'rejected') { errors.push(track.name); return; }
        if (sources.has(track.id)) return;
        const source = context.createBufferSource();
        const gain = context.createGain();
        source.buffer = result.value;
        source.loop = true;
        gain.gain.value = 0;
        source.connect(gain);
        gain.connect(masterGain);
        source.onended = () => { source.disconnect(); gain.disconnect(); };
        sources.set(track.id, { source, gain });
        source.start();
      });
      updateVolumes();
      wanted = sources.size > 0;
      pending = false;
      status.textContent = errors.length
        ? 'Chưa tải được ' + errors.join(', ') + '. Nhấn tạm dừng rồi phát lại để thử.'
        : 'Đang phát · ' + sources.size + ' lớp âm thanh';
      renderControls();
    } catch (error) {
      if (currentVersion !== version) return;
      pause();
      status.textContent = error.message || 'Chưa phát được nhạc. Hãy thử lại.';
    }
  }

  function changeLevel(track, level) {
    const wasActive = track.level > 0;
    const startPlayback = level > 0 && !wanted;
    track.level = level;
    save();
    renderControls();
    updateVolumes();
    if (startPlayback) {
      wanted = true;
      applyPlayback();
    } else if (wanted && wasActive !== (level > 0)) {
      applyPlayback();
    }
  }

  document.querySelector('#study-audio-tracks').innerHTML = tracks.map(track => `
    <div class="study-audio-track">
      <div class="study-audio-track-head">
        <button type="button" id="study-toggle-${track.id}" aria-pressed="false" aria-label="Bật hoặc tắt ${track.name}">
          <span class="study-audio-indicator" aria-hidden="true"></span>${track.name}
        </button>
        <output id="study-value-${track.id}" for="study-track-${track.id}"></output>
      </div>
      <input id="study-track-${track.id}" type="range" min="0" max="100" step="1" aria-label="Âm lượng ${track.name}">
    </div>`).join('');
  for (const track of tracks) {
    document.querySelector('#study-track-' + track.id).addEventListener('input', event => changeLevel(track, Number(event.target.value)));
    document.querySelector('#study-toggle-' + track.id).addEventListener('click', () => changeLevel(track, track.level > 0 ? 0 : 30));
  }
  masterInput.addEventListener('input', () => {
    volume = Number(masterInput.value);
    save();
    renderControls();
    updateVolumes();
  });
  playButton.addEventListener('click', () => {
    if (wanted) return pause();
    wanted = true;
    applyPlayback();
  });
  document.querySelector('#study-audio-mix').addEventListener('click', () => {
    const preset = { rain: 35, cafe: 0, brown: 8, lofi: 0, piano: 25 };
    for (const track of tracks) track.level = preset[track.id];
    save();
    wanted = true;
    applyPlayback();
  });

  function setOpen(open, restoreFocus = false) {
    panel.hidden = !open;
    toggle.setAttribute('aria-expanded', String(open));
    if (open) document.querySelector('#study-audio-close').focus();
    else if (restoreFocus) toggle.focus();
  }
  toggle.addEventListener('click', () => setOpen(panel.hidden));
  document.querySelector('#study-audio-close').addEventListener('click', () => setOpen(false, true));
  document.addEventListener('pointerdown', event => {
    if (!panel.hidden && !panel.contains(event.target) && !toggle.contains(event.target)) setOpen(false);
  });
  document.addEventListener('focusin', event => {
    if (!panel.hidden && !panel.contains(event.target) && !toggle.contains(event.target)) setOpen(false);
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !panel.hidden) {
      event.preventDefault();
      event.stopPropagation();
      setOpen(false, true);
    }
  }, true);
  window.addEventListener('pagehide', pause);
  renderControls();
})();
