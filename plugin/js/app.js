'use strict';
/* The plugin window. Eagle runs it with Node, so the modules are loaded with require. */
const path = require('path');
// In a plugin window __dirname is the folder of index.html.
const lib = (name) => require(path.join(__dirname, 'js', name));
const { SupaBirdClient, describeError } = lib('api.js');
const { describeItem, mb } = lib('files.js');
const { NETWORKS, postableSocials, formProblem, send } = lib('send.js');

const KEY_STORE = 'supabird.apiKey';
const $ = (id) => document.getElementById(id);
const state = { client: null, sets: [], files: [], busy: false, connected: false };

function setStatus(message, kind = '') {
  const box = $('status');
  box.hidden = !message;
  box.className = kind;
  box.textContent = message;
}

function el(tag, attrs = {}, ...children) {
  const node = Object.assign(document.createElement(tag), attrs);
  node.append(...children);
  return node;
}

function newClient(apiKey) {
  return new SupaBirdClient({
    apiKey,
    onWait: (s) => setStatus(`SupaBird asked to slow down. Waiting ${s} seconds.`),
  });
}

function applyTheme() {
  let dark = false;
  if (window.eagle && eagle.app) {
    dark = typeof eagle.app.isDarkColors === 'function'
      ? eagle.app.isDarkColors()
      : ['GRAY', 'DARK', 'BLUE', 'PURPLE'].includes(eagle.app.theme);
  }
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
}

// ---- Connection ----

function showSetup(message = '') {
  state.connected = false;
  $('setup').hidden = false;
  $('compose').hidden = true;
  $('account').hidden = true;
  $('disconnect').hidden = true;
  setStatus(message, message ? 'error' : '');
}

async function connect(apiKey) {
  const client = newClient(apiKey);
  const me = await client.me();
  const sets = await client.socialSets();
  state.client = client;
  state.sets = sets;
  state.connected = true;
  const name = me.name || (me.x_username ? `@${me.x_username}` : 'your account');
  $('account').textContent = `Connected as ${name}${me.plan ? ` (${me.plan === 'pro' ? 'Pro' : me.plan})` : ''}`;
  $('account').hidden = false;
  $('disconnect').hidden = false;
  $('setup').hidden = true;
  $('compose').hidden = false;
  renderSets();
  await loadSelection();
  setStatus('');
}

async function onConnect() {
  const key = $('key').value.trim();
  if (!key) return setStatus('Paste your SupaBird API key first.', 'error');
  $('connect').disabled = true;
  setStatus('Testing the connection');
  try {
    await connect(key);
    localStorage.setItem(KEY_STORE, key);
    $('key').value = '';
  } catch (e) {
    showSetup(describeError(e));
  } finally {
    $('connect').disabled = false;
  }
}

function disconnect() {
  localStorage.removeItem(KEY_STORE);
  Object.assign(state, { client: null, sets: [], files: [] });
  $('caption').value = '';
  showSetup();
  setStatus('Disconnected. The API key was removed from this computer.', 'ok');
}

// ---- Selected files ----

function probeDuration(file) {
  return new Promise((resolve) => {
    const video = document.createElement('video');
    const done = (n) => {
      clearTimeout(timer);
      video.removeAttribute('src');
      resolve(n);
    };
    const timer = setTimeout(() => done(0), 5000);
    video.preload = 'metadata';
    video.onloadedmetadata = () => done(Number.isFinite(video.duration) ? video.duration : 0);
    video.onerror = () => done(0);
    video.src = file.fileURL;
  });
}

async function loadSelection() {
  if (!state.connected || state.busy) return;
  try {
    const items = await eagle.item.getSelected();
    state.files = items.map(describeItem);
    for (const f of state.files) {
      if (!f.isVideo || f.problem) continue;
      f.durationSec = await probeDuration(f);
      if (!f.durationSec) f.problem = "The video's length can't be read. Export it as an H.264 MP4 and try again.";
    }
    renderFiles();
  } catch (e) {
    setStatus(`Could not read the selection from Eagle: ${e.message || e}`, 'error');
  }
}

function renderFiles() {
  const n = state.files.length;
  $('count').textContent = n ? `${n} selected ${n === 1 ? 'file' : 'files'}` : 'Selected files';
  const rows = state.files.map((f, index) => {
    const thumb = f.preview ? el('img', { src: f.preview, alt: '' }) : el('span', { className: 'thumb' });
    const info = el('div', { className: 'info' },
      el('div', { className: 'name', textContent: f.name, title: f.name }),
      el('div', { className: 'meta', textContent: `${f.isVideo ? 'Video' : 'Image'}, ${mb(f.size)}` }),
    );
    if (f.problem) info.append(el('div', { className: 'bad', textContent: f.problem }));
    const remove = el('button', { type: 'button', className: 'link', textContent: 'Remove', disabled: state.busy });
    remove.onclick = () => {
      state.files.splice(index, 1);
      renderFiles();
    };
    return el('li', {}, thumb, info, remove);
  });
  if (!rows.length) rows.push(el('li', { className: 'empty', textContent: 'Nothing selected. Select images or videos in Eagle, then press Reload.' }));
  $('files').replaceChildren(...rows);
  update();
}

// ---- Form ----

function currentSet() {
  return state.sets.find((s) => s.id === $('set').value);
}

function renderSets() {
  $('set').replaceChildren(...state.sets.map((s) =>
    el('option', { value: s.id, textContent: s.can_post === false ? `${s.name} (paused)` : s.name })));
  const preferred = state.sets.find((s) => s.is_default) || state.sets[0];
  if (preferred) $('set').value = preferred.id;
  renderNetworks();
}

function renderNetworks() {
  const socials = postableSocials(currentSet());
  const boxes = socials.map((s) => {
    const input = el('input', { type: 'checkbox', value: s.network, checked: !!s.on_for_new_posts && !s.needs_reconnect, disabled: !!s.needs_reconnect });
    const handle = s.username ? ` @${s.username}` : s.name ? ` ${s.name}` : '';
    const note = s.needs_reconnect ? ' (reconnect it in SupaBird)' : '';
    return el('label', { className: 'choice' }, input, `${NETWORKS[s.network]}${handle}${note}`);
  });
  if (!boxes.length) boxes.push(el('p', { className: 'muted', textContent: 'No accounts connected in this set. Connect one in SupaBird.' }));
  $('networks').replaceChildren(...boxes);
  update();
}

function readForm() {
  return {
    files: state.files,
    caption: $('caption').value,
    socialSetId: $('set').value,
    networks: [...$('networks').querySelectorAll('input:checked')].map((i) => i.value),
    mode: document.querySelector('input[name="mode"]:checked').value,
    time: $('time').value,
    tiktokPrivacy: $('privacy').value,
    tiktokConsent: $('consent').checked,
  };
}

function update() {
  const form = readForm();
  $('time').hidden = form.mode !== 'time';
  $('tiktok').hidden = !(form.mode !== 'draft' && form.networks.includes('tiktok'));
  $('length').textContent = `${form.caption.length}`;
  const problem = formProblem(form);
  $('problem').textContent = problem;
  $('send').disabled = state.busy || !!problem;
  $('send').textContent = { draft: 'Save draft', next: 'Add to next free slot', time: 'Schedule' }[form.mode];
}

function lock(busy) {
  state.busy = busy;
  for (const node of $('compose').querySelectorAll('button, input, select, textarea')) node.disabled = busy;
  $('disconnect').disabled = busy;
  // Accounts that need reconnecting stay disabled.
  if (!busy) renderNetworksDisabledState();
  update();
}

function renderNetworksDisabledState() {
  const stale = new Set(postableSocials(currentSet()).filter((s) => s.needs_reconnect).map((s) => s.network));
  for (const input of $('networks').querySelectorAll('input')) input.disabled = stale.has(input.value);
}

async function onSend() {
  const form = readForm();
  if (state.busy || formProblem(form)) return;
  lock(true);
  let sending = false;
  try {
    const result = await send(state.client, { ...form, files: [...form.files] }, (step) => {
      sending = step === 'Saving the draft' || step === 'Scheduling';
      setStatus(step);
    });
    const done = result.draft
      ? 'Draft saved in SupaBird.'
      : `Scheduled${result.scheduledAt ? ` for ${new Date(result.scheduledAt).toLocaleString()}` : ''}.`;
    setStatus([done, ...result.notes].join('\n'), 'ok');
    $('caption').value = '';
    document.querySelector('input[value="draft"]').checked = true;
  } catch (e) {
    // If the last request got no answer, it may still have gone through.
    const unsure = sending && !(e && e.name === 'SupaBirdError' && e.status < 500);
    setStatus(describeError(e) + (unsure ? '\nCheck SupaBird before sending again, so you don\u2019t get it twice.' : ''), 'error');
  } finally {
    lock(false);
  }
}

// ---- Start ----

async function start() {
  applyTheme();
  const saved = localStorage.getItem(KEY_STORE);
  if (!saved) return showSetup();
  setStatus('Connecting');
  try {
    await connect(saved);
  } catch (e) {
    showSetup(describeError(e));
  }
}

$('connect').onclick = onConnect;
$('key').onkeydown = (e) => { if (e.key === 'Enter') onConnect(); };
$('disconnect').onclick = disconnect;
$('reload').onclick = () => { setStatus(''); loadSelection(); };
$('send').onclick = onSend;
$('set').onchange = renderNetworks;
$('compose').addEventListener('input', update);
$('compose').addEventListener('change', update);
for (const link of document.querySelectorAll('a[data-url]')) {
  link.onclick = (e) => {
    e.preventDefault();
    eagle.shell.openExternal(link.dataset.url);
  };
}

if (window.eagle) {
  eagle.onPluginCreate(() => start());
  eagle.onPluginShow(() => {
    applyTheme();
    loadSelection();
  });
  eagle.onThemeChanged(() => applyTheme());
  eagle.onLibraryChanged(() => loadSelection());
}
