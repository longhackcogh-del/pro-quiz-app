const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { openBrowser, browserPath } = require('./smart-browser-driver');

test('Study music mixes real audio, persists controls, handles failures and never restarts after pause', {
  skip: !browserPath, timeout: 60000
}, async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'quiz-study-audio-'));
  process.env.DATABASE_FILE = path.join(directory, 'test.sqlite');
  const { loadAuthenticatedApp } = require('./auth-client');
  const app = loadAuthenticatedApp();
  const db = require('../server/database');
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const browser = await openBrowser(directory);
  const { command, evaluate, until } = browser;
  t.after(async () => {
    await browser.close();
    app.locals.quizAIImports.dispose();
    await new Promise(resolve => server.close(resolve));
    db.close();
    const resolved = path.resolve(directory);
    assert.equal(path.dirname(resolved), path.resolve(os.tmpdir()));
    await fs.promises.rm(resolved, { recursive: true, force: true, maxRetries: 30, retryDelay: 100 });
  });
  await command('Page.enable');
  await command('Page.addScriptToEvaluateOnNewDocument', { source: `
    window.audioRequests = [];
    window.audioSources = [];
    window.decodedAudioBuffers = [];
    const nativeFetch = window.fetch;
    window.fetch = async function(url, options) {
      if (String(url).startsWith('/assets/audio/')) {
        audioRequests.push(url);
        if (window.audioDelay) await new Promise(resolve => setTimeout(resolve, window.audioDelay));
        if (window.failWind && String(url).includes('gio-dong-co')) return new Response('', {status:503});
      }
      return nativeFetch(url, options);
    };
    const NativeAudio = window.AudioContext;
    window.AudioContext = class extends NativeAudio {
      async decodeAudioData(...args) {
        const buffer = await super.decodeAudioData(...args);
        decodedAudioBuffers.push(buffer);
        return buffer;
      }
      createBufferSource() {
        const source = super.createBufferSource();
        audioSources.push(source);
        const connect = source.connect.bind(source);
        source.connect = node => { source.testGain = node; return connect(node); };
        source.addEventListener('ended', () => source.testEnded = true);
        return source;
      }
    };
  ` });
  await command('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
  await command('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  await command('Page.navigate', { url: 'http://127.0.0.1:' + server.address().port });
  await until("document.readyState==='complete' && typeof authState!=='undefined' && authState!==null");
  await evaluate('closeLogin()');
  const click = id => command('Runtime.evaluate', {
    expression: `document.getElementById(${JSON.stringify(id)}).click()`, userGesture: true
  });
  async function slide(id, value) {
    await command('Runtime.evaluate', {
      expression: `(() => {const input=document.getElementById(${JSON.stringify(id)});input.value=${value};input.dispatchEvent(new Event('input',{bubbles:true}));})()`,
      userGesture: true
    });
  }
  assert.equal(await evaluate('audioRequests.length'), 0);
  await click('study-audio-toggle');
  assert.equal(await evaluate("document.querySelector('#study-audio-panel').hidden"), false);
  assert.equal(await evaluate("document.querySelectorAll('#study-audio-tracks input').length"), 5);
  assert.equal(await evaluate("document.querySelector('#study-audio-toggle').getAttribute('aria-label')"), 'Mở nhạc tập trung');
  await slide('study-track-rain', 36);
  await until("audioSources.length===3 && document.querySelector('#study-audio-status').textContent.includes('3')");
  assert.equal(await evaluate('audioSources.every(source=>source.loop && source.buffer.duration>12.5)'), true);
  assert.equal(await evaluate('audioSources[0].buffer.duration>57 && audioSources[0].buffer.duration<59'), true);
  const rainLoop = await evaluate(`(async () => {
    const buffer = audioSources[0].buffer;
    const sampleRate = buffer.sampleRate;
    const offline = new OfflineAudioContext(2, Math.ceil(buffer.duration * 2.2 * sampleRate), sampleRate);
    const source = offline.createBufferSource();
    source.buffer = buffer;
    source.loop = true;
    source.connect(offline.destination);
    source.start();
    const rendered = (await offline.startRendering()).getChannelData(0);
    function rms(samples, start, duration) {
      const first = Math.round(start * sampleRate);
      const end = first + Math.round(duration * sampleRate);
      let energy = 0;
      for (let i = first; i < end; i++) energy += samples[i] ** 2;
      return Math.sqrt(energy / (end - first));
    }
    const original = decodedAudioBuffers.find(buffer => buffer.duration > 59);
    const samples = original.getChannelData(0);
    // Compare with the matching source regions, preserving natural changes in rain intensity.
    const overlapLevel = Math.sqrt((rms(samples, original.duration - 1.1, 0.2) ** 2 + rms(samples, 0.9, 0.2) ** 2) / 2);
    const seamLevel = rms(samples, 1.9, 0.2);
    return {
      overlap: rms(rendered, buffer.duration - 1.1, 0.2) / overlapLevel,
      seams: [1, 2].map(turn => rms(rendered, buffer.duration * turn - 0.1, 0.2) / seamLevel)
    };
  })()`);
  assert.ok(rainLoop.overlap > 0.88 && rainLoop.overlap < 1.2, JSON.stringify(rainLoop));
  assert.ok(rainLoop.seams.every(ratio => ratio > 0.88 && ratio < 1.2), JSON.stringify(rainLoop));
  assert.equal(await evaluate('audioRequests.length'), 3);
  const desktopSize = await evaluate("(() => {const r=document.querySelector('#study-audio-panel').getBoundingClientRect();return {width:r.width,height:r.height};})()");
  assert.ok(desktopSize.width <= 320 && desktopSize.height < 650);
  await click('study-audio-close');
  assert.equal(await evaluate("document.querySelector('#study-audio-toggle').getAttribute('aria-pressed')"), 'true');
  await click('study-audio-toggle');
  assert.equal(await evaluate("document.querySelector('#study-audio-master')"), null);
  await slide('study-track-rain', 48);
  assert.equal(await evaluate("document.querySelector('#study-value-rain').value"), '48%');
  await slide('study-track-brown', 18);
  await new Promise(resolve => setTimeout(resolve, 500));
  const rainGain = await evaluate('audioSources[0].testGain.gain.value');
  assert.ok(Math.abs(rainGain - 0.48 * 0.36) < 0.001);
  await browser.screenshot('study-audio-focus');
  await click('study-audio-play');
  await until('audioSources.every(source=>source.testEnded)');
  await command('Page.reload');
  await until("document.readyState==='complete' && document.querySelector('#study-audio-tracks input')");
  assert.equal(await evaluate('audioRequests.length'), 0);
  assert.equal(await evaluate("document.querySelector('#study-audio-master')"), null);
  assert.equal(await evaluate("document.querySelector('#study-track-rain').value"), '48');
  await evaluate('closeLogin();window.audioDelay=400');
  await click('study-audio-toggle');
  await click('study-audio-play');
  await until('audioRequests.length===3');
  await click('study-audio-play');
  await new Promise(resolve => setTimeout(resolve, 800));
  assert.equal(await evaluate('audioSources.length'), 0);
  assert.equal(await evaluate("document.querySelector('#study-audio-toggle').getAttribute('aria-pressed')"), 'false');
  await evaluate('window.audioDelay=0;window.failWind=true');
  await slide('study-track-wind', 30);
  await until("document.querySelector('#study-audio-status').textContent.includes('Gió đồng cỏ')");
  assert.equal(await evaluate('audioSources.filter(source=>!source.testEnded).length'), 3);
  await click('study-audio-play');
  await evaluate('window.failWind=false');
  await click('study-audio-play');
  await until("document.querySelector('#study-audio-status').textContent.includes('4 lớp')");
  await slide('study-track-lofi', 30);
  await until("document.querySelector('#study-audio-status').textContent.includes('5 lớp')");
  for (const id of ['rain', 'wind', 'brown', 'lofi', 'piano']) await slide('study-track-' + id, 100);
  await new Promise(resolve => setTimeout(resolve, 500));
  assert.equal(await evaluate('audioSources.filter(source=>!source.testEnded).length'), 5);
  assert.equal(await evaluate('audioSources.filter(source=>!source.testEnded).every(source=>Math.abs(source.testGain.gain.value-0.36)<0.001)'), true);
  const mixPeak = await evaluate(`(async () => {
    const offline = new OfflineAudioContext(2, 44100 * 3, 44100);
    for (const current of audioSources.filter(source=>!source.testEnded)) {
      const source = offline.createBufferSource();
      const gain = offline.createGain();
      source.buffer = current.buffer;
      gain.gain.value = current.testGain.gain.value;
      source.connect(gain);gain.connect(offline.destination);source.start();
    }
    const rendered = await offline.startRendering();
    let peak = 0;
    for (let channel = 0; channel < rendered.numberOfChannels; channel++) {
      for (const value of rendered.getChannelData(channel)) peak = Math.max(peak, Math.abs(value));
    }
    return peak;
  })()`);
  assert.ok(mixPeak > 0 && mixPeak < 1);
  const sourcesBefore = await evaluate('audioSources.length');
  await click('study-audio-mix');
  await until('audioSources.filter(source=>!source.testEnded).length===3');
  assert.equal(await evaluate('audioSources.length'), sourcesBefore);
  await evaluate("setStudyTheme('pastel')");
  await browser.screenshot('study-audio-pastel');
  await command('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  const bounds = await evaluate("(() => {const r=document.querySelector('#study-audio-panel').getBoundingClientRect();return {left:r.left,right:r.right,top:r.top,bottom:r.bottom};})()");
  assert.ok(bounds.left >= 0 && bounds.right <= 390 && bounds.top >= 0 && bounds.bottom <= 844);
  await browser.screenshot('study-audio-mobile');
  await evaluate("document.querySelector('#study-track-rain').focus()");
  await command('Input.dispatchKeyEvent', { type: 'keyDown', key: 'ArrowRight', code: 'ArrowRight', windowsVirtualKeyCode: 39 });
  await command('Input.dispatchKeyEvent', { type: 'keyUp', key: 'ArrowRight', code: 'ArrowRight', windowsVirtualKeyCode: 39 });
  assert.equal(await evaluate("document.querySelector('#study-track-rain').value"), '36');
  await command('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  assert.equal(await evaluate("document.querySelector('#study-audio-panel').hidden"), true);
  await click('study-audio-toggle');
  await click('study-audio-play');
  for (const id of ['rain', 'wind', 'brown', 'lofi', 'piano']) await slide('study-track-' + id, 0);
  await click('study-audio-play');
  assert.equal(await evaluate("document.querySelector('#study-audio-toggle').getAttribute('aria-pressed')"), 'false');
  await evaluate(`(() => {
    const saved=JSON.parse(localStorage.getItem('pro-quiz-study-audio'));
    saved.volume=0;
    delete saved.levels.wind;
    saved.levels.cafe=26;
    localStorage.setItem('pro-quiz-study-audio',JSON.stringify(saved));
  })()`);
  await command('Page.reload');
  await until("document.readyState==='complete' && document.querySelector('#study-track-wind')");
  assert.equal(await evaluate("document.querySelector('#study-track-wind').value"), '26');
  assert.equal(await evaluate("document.querySelector('#study-track-cafe')"), null);
  assert.equal(await evaluate('audioRequests.length'), 0);
  assert.deepEqual(browser.exceptions, []);
});
