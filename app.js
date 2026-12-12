// 演講小幫手 第一版
{
const $ = id => document.getElementById(id);
const h = (tag, props = {}, ...kids) => {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (v !== undefined && v !== null) el.setAttribute(k, v);
  }
  for (const c of kids.flat()) if (c !== null && c !== undefined) el.append(c instanceof Node ? c : String(c));
  return el;
};
const pad = n => String(n).padStart(2, '0');
const fmtDur = ms => { const s = Math.max(0, Math.floor(ms / 1000)); const hh = Math.floor(s / 3600); return (hh ? hh + ':' : '') + pad(Math.floor(s / 60) % 60) + ':' + pad(s % 60); };
const fmtClock = t => { const d = new Date(t); return pad(d.getHours()) + ':' + pad(d.getMinutes()); };
const fmtDate = t => { const d = new Date(t); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); };
const isoLocal = t => { const d = new Date(t); const o = -d.getTimezoneOffset(); return fmtDate(t) + 'T' + pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds()) + (o >= 0 ? '+' : '-') + pad(Math.floor(Math.abs(o) / 60)) + ':' + pad(Math.abs(o) % 60); };
const MODE = { app: '這支手機錄音', voicememo: '語音備忘錄錄音', plaud: 'Plaud 錄音', file: '錄音檔' };
const safeName = t => t.replace(/[\\/:*?"<>|\n\r]+/g, '-').slice(0, 60).trim() || '課程';
const SC_MAIN = '演講小幫手', SC_VM = '開語音備忘錄';
const folderOf = s => s.folder || (s.folder = `${fmtDate(s.startedAt)} ${pad(new Date(s.startedAt).getHours())}${pad(new Date(s.startedAt).getMinutes())} ${safeName(s.title)}`);
const runShortcut = (name, text, then) => {
  let u = 'shortcuts://x-callback-url/run-shortcut?name=' + encodeURIComponent(name);
  if (text != null) u += '&input=text&text=' + encodeURIComponent(text);
  if (then) u += '&x-success=' + encodeURIComponent('shortcuts://run-shortcut?name=' + encodeURIComponent(then));
  location.href = u;
};
const sessionMeta = s => {
  const off = t => Math.round((t - s.startedAt) / 100) / 10;
  const end = s.endedAt || Date.now();
  return {
    format: 'speech-helper/2', folder: folderOf(s), title: s.title, speaker: s.speaker || null, lang: s.lang, mode: s.mode,
    startedAt: isoLocal(s.startedAt), startedAtMs: s.startedAt, endedAt: s.endedAt ? isoLocal(s.endedAt) : null, endedAtMs: s.endedAt || null,
    photoFrom: isoLocal(s.startedAt - 120000), photoTo: isoLocal(end + 300000),
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone, audio: [], photos: [],
    marks: [...s.marks].sort((a, b) => a.at - b.at).map(m => ({ type: m.type, atMs: m.at, offsetSec: off(m.at), text: m.text || null })),
    backfilled: !!s.backfilled, generate: !!s.generateAt, generateRequestedAt: s.generateAt ? isoLocal(s.generateAt) : null,
    sentAt: isoLocal(Date.now())
  };
};
const toast = (msg, ms = 1600) => { const t = h('div', { class: 'toast', role: 'status' }, msg); document.body.append(t); setTimeout(() => t.remove(), ms); };

// ---------- IndexedDB ----------
let dbp = null;
const db = () => dbp || (dbp = new Promise((ok, no) => {
  const r = indexedDB.open('speech-helper', 1);
  r.onupgradeneeded = () => {
    const d = r.result;
    d.createObjectStore('sessions', { keyPath: 'id' });
    d.createObjectStore('photos', { autoIncrement: true }).createIndex('sid', 'sid');
    d.createObjectStore('chunks', { autoIncrement: true }).createIndex('sid', 'sid');
  };
  r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error);
}));
const req = r => new Promise((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
const store = async (name, mode = 'readonly') => (await db()).transaction(name, mode).objectStore(name);
const put = async (name, v) => req((await store(name, 'readwrite')).put(v));
const get = async (name, k) => req((await store(name)).get(k));
const all = async name => req((await store(name)).getAll());
const bySid = async (name, sid) => req((await store(name)).index('sid').getAll(sid));
const delBySid = async (name, sid) => {
  const s = await store(name, 'readwrite');
  const keys = await req(s.index('sid').getAllKeys(sid));
  await Promise.all(keys.map(k => req(s.delete(k))));
};
const saveSession = s => put('sessions', s);

// ---------- 畫面切換 ----------
const views = ['vHome', 'vNew', 'vBack', 'vRec', 'vDetail'];
const show = v => { views.forEach(x => $(x).hidden = x !== v); window.scrollTo(0, 0); };
document.querySelectorAll('[data-go=home]').forEach(b => b.onclick = () => { show('vHome'); renderHome(); });

// ---------- 對話框 ----------
const ask = ({ title, text = '', input = false, yes = '確定', no = '取消', danger = false }) => new Promise(done => {
  $('shTitle').textContent = title; $('shText').textContent = text;
  $('shInput').hidden = !input; $('shInput').value = '';
  $('shYes').textContent = yes; $('shNo').textContent = no;
  $('shYes').className = 'btn ' + (danger ? 'pri' : 'blue');
  $('sheet').hidden = false;
  if (input) setTimeout(() => $('shInput').focus(), 50);
  const close = v => { $('sheet').hidden = true; $('shYes').onclick = $('shNo').onclick = null; done(v); };
  $('shYes').onclick = () => close(input ? $('shInput').value.trim() : true);
  $('shNo').onclick = () => close(null);
});

// ---------- 首頁 ----------
async function renderHome() {
  const list = (await all('sessions')).sort((a, b) => b.startedAt - a.startedAt);
  const box = $('sessions'); box.replaceChildren();
  if (!list.length) box.append(h('div', { class: 'empty' }, '還沒有課程。按上面的「新的一堂課」開始。'));
  for (const s of list) {
    const dur = (s.endedAt || Date.now()) - s.startedAt;
    const pill = s.status === 'recording' ? h('span', { class: 'pill rec' }, '進行中')
      : s.generateAt ? h('span', { class: 'pill ok' }, '已要求筆記')
      : (s.exportedAt || s.uploadedAt) ? h('span', { class: 'pill ok' }, '已送出') : h('span', { class: 'pill' }, '未送出');
    box.append(h('button', { class: 'item', onclick: () => openDetail(s.id) },
      h('div', { class: 'grow' }, h('div', { class: 't' }, s.title),
        h('div', { class: 'm' }, `${fmtDate(s.startedAt)} ${fmtClock(s.startedAt)} · ${fmtDur(dur)} · ${s.photoCount || 0} 張照片`)), pill));
  }
  const open = list.find(s => s.status === 'recording');
  const ban = $('resume');
  if (open && open.id !== cur?.id) {
    const ext = open.mode !== 'app';
    ban.replaceChildren(
      h('div', {}, h('b', {}, ext ? '有一堂課還在進行中' : '上一次錄音被中斷了'), h('br'),
        `「${open.title}」${ext ? '' : '，已錄下的部分都有保存'}。`),
      h('div', { class: 'row', style: 'margin-top:10px' },
        h('button', { class: 'btn blue', onclick: () => resume(open) }, ext ? '回到課堂' : '繼續錄音'),
        h('button', { class: 'btn', onclick: async () => { open.status = 'ended'; open.endedAt = open.endedAt || lastActivity(open); await saveSession(open); openDetail(open.id); } }, '結束並保存')));
    ban.hidden = false;
  } else ban.hidden = true;
  try {
    const e = await navigator.storage?.estimate?.();
    if (e) $('storage').textContent = `本機已使用 ${(e.usage / 1048576).toFixed(0)} MB。送到 Mac 確認後，可刪除舊課程釋放空間。`;
  } catch {}
  $('installHint').hidden = !!(navigator.standalone || matchMedia('(display-mode: standalone)').matches);
}
const lastActivity = s => Math.max(s.startedAt, ...s.parts.map(p => p.endAt || p.startAt), ...s.marks.map(m => m.at), s.lastPhotoAt || 0);

// ---------- 新課程 ----------
$('goNew').onclick = () => { show('vNew'); setModeHint(); setTimeout(() => $('fTitle').focus(), 50); };
const modeHints = {
  app: '用這支手機錄音。錄音時螢幕要亮著、不要切到別的 App（App 會自動保持螢幕常亮）。資料夾會在下課時建立。',
  voicememo: '按「開始」後會自動建立 iCloud 資料夾，並幫你打開語音備忘錄，到那邊按錄音就好。錄音期間可以鎖屏。',
  plaud: '先讓 Plaud 開始錄音，再按「開始」。App 會自動建立 iCloud 資料夾；整理時會依時間自動找到對應的 Plaud 錄音。'
};
const setModeHint = () => { $('modeHint').textContent = modeHints[document.querySelector('input[name=mode]:checked').value]; };
document.querySelectorAll('input[name=mode]').forEach(r => r.onchange = setModeHint);
// ---------- 補登過去的課 ----------
$('goBack').onclick = () => {
  show('vBack');
  if (!$('bDate').value) $('bDate').value = fmtDate(Date.now());
  setTimeout(() => $('bTitle').focus(), 50);
};
$('backForm').onsubmit = async e => {
  e.preventDefault();
  const at = t => new Date($('bDate').value + 'T' + t).getTime();
  const start = at($('bStart').value);
  let end = at($('bEnd').value);
  if (end <= start) end += 86400000;  // 跨過午夜
  if (start > Date.now()) return toast('開始時間在未來，請確認日期');
  if (end - start > 8 * 3600000) return toast('超過 8 小時，請確認時間');
  const s = {
    id: 's' + Date.now(), title: $('bTitle').value.trim() || '未命名課程', speaker: $('bSpeaker').value.trim(),
    mode: document.querySelector('input[name=bmode]:checked').value, lang: $('bLang').value,
    status: 'ended', startedAt: start, endedAt: end, parts: [], marks: [], photoCount: 0, backfilled: true
  };
  folderOf(s);
  await saveSession(s);
  $('backForm').reset();
  toast('已建立');
  openDetail(s.id);
};

$('newForm').onsubmit = async e => {
  e.preventDefault();
  const s = {
    id: 's' + Date.now(), title: $('fTitle').value.trim() || '未命名課程', speaker: $('fSpeaker').value.trim(),
    mode: document.querySelector('input[name=mode]:checked').value, lang: $('fLang').value,
    status: 'recording', startedAt: Date.now(), endedAt: null, parts: [], marks: [], photoCount: 0
  };
  try { await navigator.storage?.persist?.(); } catch {}
  folderOf(s);
  await saveSession(s);
  $('fTitle').value = ''; $('fSpeaker').value = '';
  beginRec(s);
  if (s.mode !== 'app') runShortcut(SC_MAIN, JSON.stringify(sessionMeta(s)), s.mode === 'voicememo' ? SC_VM : null);
};

// ---------- 錄音 ----------
let cur = null, R = {};
let writes = Promise.resolve();

async function resume(s) {
  if (s.mode === 'app') {
    const chunks = await bySid('chunks', s.id);
    for (const p of s.parts) {
      const last = chunks.filter(c => c.part === p.n).reduce((m, c) => Math.max(m, c.at), 0);
      if (last) p.endAt = last;
    }
    await saveSession(s);
  }
  beginRec(s);
}

function beginRec(s) {
  cur = s; R = { ending: false, strip: [] };
  $('rTitle').textContent = s.title;
  const ext = s.mode !== 'app';
  $('rLamp').className = 'lamp' + (ext ? ' ext' : '');
  $('rLamp').lastElementChild.textContent = ext ? (s.mode === 'plaud' ? 'Plaud 錄音中' : '語音備忘錄錄音中') : '錄音中';
  $('rMeterBox').hidden = ext;
  status(ext ? '錄音由外部進行，可以鎖屏。要標重點時再打開這個 App。照片用 iPhone 內建相機拍。' : '用 iPhone 內建相機拍照會讓這個 App 退到背景，手機錄音可能中斷。上課要拍照，建議改用語音備忘錄或 Plaud 錄音。');
  $('bVm').hidden = s.mode !== 'voicememo';
  updateCounts();
  show('vRec');
  clearInterval(R.tick);
  R.tick = setInterval(() => { const t = fmtDur(Date.now() - cur.startedAt); $('rClock').textContent = t; }, 500);
  if (!ext) startPart().catch(err => status('無法開始錄音：' + (err.message || err.name) + '。請確認已允許使用麥克風。', true));
}

function status(msg, bad = false) { $('rStatus').textContent = msg; $('rStatus').className = 'status' + (bad ? ' bad' : ''); }
function updateCounts() {
  $('rStars').textContent = cur.marks.filter(m => m.type === 'star').length;
  $('rNotes').textContent = cur.marks.filter(m => m.type === 'note').length;
}

async function startPart() {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: true, autoGainControl: true } });
  const mime = ['audio/mp4', 'audio/webm;codecs=opus', 'audio/webm'].find(m => window.MediaRecorder && MediaRecorder.isTypeSupported(m)) || '';
  let rec;
  try { rec = new MediaRecorder(stream, { ...(mime && { mimeType: mime }), audioBitsPerSecond: 64000 }); }
  catch { rec = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined); }
  const part = { n: cur.parts.length + 1, startAt: 0, endAt: null, mime: rec.mimeType || mime || 'audio/mp4' };
  cur.parts.push(part);
  let seq = 0;
  const sid = cur.id;
  rec.ondataavailable = e => {
    if (!e.data || !e.data.size) return;
    const at = Date.now();
    part.endAt = at;
    const rowData = { sid, part: part.n, seq: seq++, at, blob: e.data };
    writes = writes.then(() => put('chunks', rowData)).then(() => saveSession(cur)).catch(err => status('儲存失敗：' + err.message, true));
  };
  rec.onerror = () => breakPart('錄音發生錯誤');
  const track = stream.getAudioTracks()[0];
  track.onended = () => breakPart('麥克風被系統中斷');
  track.onmute = () => status('麥克風暫時被占用（例如來電），恢復後會繼續錄', true);
  track.onunmute = () => status('');
  R.stream = stream; R.rec = rec; R.part = part;
  part.startAt = Date.now();
  rec.start(5000);
  await saveSession(cur);
  startMeter(stream);
  keepAwake();
  status(cur.parts.length > 1 ? `已接續錄音（第 ${part.n} 段）` : '');
}

function stopPart() {
  return new Promise(done => {
    const { rec, stream } = R;
    stopMeter();
    if (!rec || rec.state === 'inactive') { stream?.getTracks().forEach(t => t.stop()); return done(); }
    rec.onstop = () => { stream.getTracks().forEach(t => t.stop()); done(); };
    rec.onerror = null;
    try { rec.stop(); } catch { done(); }
  });
}

async function breakPart(msg) {
  if (R.ending || R.restarting) return;
  R.restarting = true;
  status(msg + '，正在重新開始錄音…', true);
  await stopPart();
  setTimeout(async () => {
    try { await startPart(); } catch (e) { status(msg + '。請按「結束這堂課」保存，或重新整理頁面後繼續。', true); }
    R.restarting = false;
  }, 1500);
}

function startMeter(stream) {
  try {
    const ac = new (window.AudioContext || window.webkitAudioContext)();
    const an = ac.createAnalyser(); an.fftSize = 512;
    ac.createMediaStreamSource(stream).connect(an);
    const buf = new Uint8Array(an.fftSize);
    let quietSince = 0;
    const loop = () => {
      an.getByteTimeDomainData(buf);
      let peak = 0; for (const v of buf) peak = Math.max(peak, Math.abs(v - 128));
      $('rMeter').style.width = Math.min(100, peak / 128 * 320) + '%';
      if (peak < 2) { quietSince = quietSince || Date.now(); if (Date.now() - quietSince > 8000 && !$('rStatus').textContent) status('收音很小聲，確認麥克風沒有被擋住', true); }
      else { if (quietSince && $('rStatus').textContent.startsWith('收音很小聲')) status(''); quietSince = 0; }
      R.raf = requestAnimationFrame(loop);
    };
    R.ac = ac; loop();
  } catch {}
}
function stopMeter() { cancelAnimationFrame(R.raf); try { R.ac?.close(); } catch {} R.ac = null; $('rMeter').style.width = 0; }

async function keepAwake() {
  try { if ('wakeLock' in navigator && (!R.wake || R.wake.released)) R.wake = await navigator.wakeLock.request('screen'); } catch {}
}

document.addEventListener('visibilitychange', () => {
  if (!cur || $('vRec').hidden) return;
  if (document.hidden) return;
  if (cur.mode === 'app') {
    keepAwake();
    const t = R.stream?.getAudioTracks()[0];
    if (!R.restarting && (!R.rec || R.rec.state === 'inactive' || !t || t.readyState === 'ended')) breakPart('錄音在背景時被系統停止');
  }
});

$('bStar').onclick = async () => {
  const at = Date.now();
  cur.marks.push({ type: 'star', at });
  await saveSession(cur); updateCounts();
  navigator.vibrate?.(30);
  toast('已標記重點 ' + fmtDur(at - cur.startedAt));
};
$('bNote').onclick = async () => {
  const at = Date.now();
  const text = await ask({ title: '文字備註', text: '時間點：' + fmtDur(at - cur.startedAt), input: true, yes: '儲存' });
  if (!text) return;
  cur.marks.push({ type: 'note', at, text });
  await saveSession(cur); updateCounts(); toast('已儲存備註');
};
$('bVm').onclick = () => runShortcut(SC_VM);
$('bEnd').onclick = async () => {
  const ok = await ask({ title: '已完成這堂課？', text: cur.mode === 'app' ? '會停止錄音並保存。' : '記得也在語音備忘錄或 Plaud 停止錄音。', yes: '結束', danger: true });
  if (!ok) return;
  R.ending = true;
  if (cur.mode === 'app') await stopPart();
  await writes;
  clearInterval(R.tick);
  try { await R.wake?.release(); } catch {}
  cur.status = 'ended'; cur.endedAt = Date.now();
  await saveSession(cur);
  const id = cur.id; cur = null;
  openDetail(id);
};

// ---------- 詳細頁 ----------
let detailId = null, packed = null;
async function openDetail(id) {
  detailId = id; packed = null;
  const s = await get('sessions', id);
  if (!s) { show('vHome'); return renderHome(); }
  show('vDetail');
  $('dTitle').value = s.title;
  $('dSub').textContent = `${fmtDate(s.startedAt)} ${fmtClock(s.startedAt)} · ${MODE[s.mode]}${s.speaker ? ' · ' + s.speaker : ''}`;
  $('dDur').textContent = fmtDur((s.endedAt || Date.now()) - s.startedAt);
  $('dPh').textContent = s.photoCount || 0;
  $('dMk').textContent = s.marks.length;
  $('dShare').hidden = $('dDl').hidden = $('dProg').hidden = true;
  $('dFolder').textContent = '資料夾：' + folderOf(s);
  $('dUpInfo').textContent = s.uploadedAt ? `已在 ${fmtDate(s.uploadedAt)} ${fmtClock(s.uploadedAt)} 送出過（照片再多拍可以再按一次）。` : '';
  $('dPackCard').hidden = s.mode === 'plaud' || (s.mode === 'voicememo' && !s.parts.length);
  $('dUp').textContent = s.uploadedAt ? '再上傳一次' : '上傳照片到 iCloud';
  $('dGen').textContent = s.generateAt ? '再要求一次' : '生成筆記';
  $('dGenInfo').textContent = s.generateAt ? `已在 ${fmtDate(s.generateAt)} ${fmtClock(s.generateAt)} 送出要求。` : '';
  $('dPackInfo').textContent = s.exportedAt ? `已在 ${fmtDate(s.exportedAt)} ${fmtClock(s.exportedAt)} 送出過。` : '';

  // 錄音
  const box = $('dAudio'); box.replaceChildren();
  const chunks = await bySid('chunks', id);
  for (const p of s.parts) {
    const blob = partBlob(chunks, p);
    if (!blob.size) continue;
    box.append(h('div', { class: 'hint', style: 'margin:0' }, `第 ${p.n} 段 · ${fmtClock(p.startAt)} 開始 · ${(blob.size / 1048576).toFixed(1)} MB${p.source ? ' · ' + p.source : ''}`),
      h('audio', { controls: '', preload: 'none', src: URL.createObjectURL(blob) }));
  }
  if (s.mode === 'file') {
    box.append(h('p', { class: 'hint' }, '從「檔案」選這堂課的錄音，再到上面「② 錄音檔打包」存到收件匣。'),
      h('label', { class: 'btn ghost', style: 'margin-top:8px' }, s.parts.length ? '換一個錄音檔' : '選擇錄音檔',
        h('input', { type: 'file', accept: 'audio/*,.m4a,.mp3', hidden: '', onchange: e => addAudio(s, e.target.files[0]) })));
  } else if (s.mode === 'voicememo') {
    box.append(h('p', { class: 'hint' }, '不用手動處理：Mac 會從語音備忘錄依時間自動找到這堂課的錄音（iPhone 和 Mac 的 iCloud 都要開啟「語音備忘錄」）。想在手機上聽，也可以把錄音加進來。'),
      h('label', { class: 'btn ghost', style: 'margin-top:8px' }, s.parts.length ? '換一個錄音檔' : '加入錄音檔',
        h('input', { type: 'file', accept: 'audio/*,.m4a', hidden: '', onchange: e => addAudio(s, e.target.files[0]) })));
  } else if (s.mode === 'plaud') {
    box.append(h('p', { class: 'hint', style: 'margin:0' }, '錄音在 Plaud。整理時 Claude 會依這堂課的時間（' + fmtClock(s.startedAt) + ' 起）自動找到對應的 Plaud 錄音和逐字稿。'));
  } else if (!s.parts.length) box.append(h('p', { class: 'hint', style: 'margin:0' }, '沒有錄到聲音。'));

  // 照片
  const photos = (await bySid('photos', id)).sort((a, b) => a.at - b.at);
  $('dPhotosCard').hidden = !photos.length;
  $('dPhotos').replaceChildren(...photos.map(p => h('figure', {}, h('img', { src: URL.createObjectURL(p.blob), alt: '', loading: 'lazy' }), h('figcaption', {}, fmtDur(p.at - s.startedAt)))));

  // 重點
  const ms = [...s.marks].sort((a, b) => a.at - b.at);
  $('dMarks').replaceChildren(...ms.map(m => h('li', {}, h('time', {}, fmtDur(m.at - s.startedAt)), h('span', {}, m.type === 'star' ? '★ 重點' : m.text))));
  if (!ms.length) $('dMarks').append(h('li', { class: 'hint' }, '沒有標記。'));
}
const partBlob = (chunks, p) => p.blob || new Blob(chunks.filter(c => c.part === p.n).sort((a, b) => a.seq - b.seq).map(c => c.blob), { type: p.mime });

$('dUp').onclick = async () => {
  const s = await get('sessions', detailId);
  s.uploadedAt = Date.now(); await saveSession(s);
  runShortcut(SC_MAIN, JSON.stringify(sessionMeta(s)));
};
$('dGen').onclick = async () => {
  const s = await get('sessions', detailId);
  if (s.status === 'recording') return toast('請先按「已完成」結束這堂課');
  const warn = (s.mode === 'app' || s.mode === 'file') && !s.exportedAt ? (s.mode === 'file' && !s.parts.length ? '這堂課還沒選錄音檔。請先在下面「錄音」選檔案，再按「② 錄音檔打包」存到收件匣。\n\n' : '這堂課的錄音在這支手機裡，請先在下面「② 錄音檔打包」存到收件匣，Mac 才有聲音可以轉錄。\n\n') : '';
  const ok = await ask({ title: '請 Mac 生成筆記？', text: warn + '會透過「演講小幫手」捷徑送出要求（照片也會一起再存一次）。Mac 收到後會匯入、轉錄，整理成 Notion 筆記。', yes: '送出' });
  if (!ok) return;
  s.generateAt = Date.now(); s.uploadedAt = s.uploadedAt || s.generateAt;
  await saveSession(s);
  await openDetail(s.id);
  runShortcut(SC_MAIN, JSON.stringify(sessionMeta(s)));
};
$('dTitle').onchange = async () => { const s = await get('sessions', detailId); s.title = $('dTitle').value.trim() || s.title; await saveSession(s); packed = null; };

async function addAudio(s, file) {
  if (!file) return;
  s.parts = [{ n: 1, startAt: s.startedAt, endAt: s.endedAt, mime: file.type || 'audio/mp4', blob: file, source: file.name }];
  await saveSession(s);
  toast('已加入錄音檔');
  openDetail(s.id);
}

const extOf = mime => /webm/.test(mime) ? 'webm' : /mpeg|mp3/.test(mime) ? 'mp3' : /wav/.test(mime) ? 'wav' : 'm4a';
const hms = sec => { sec = Math.max(0, Math.round(sec)); return pad(Math.floor(sec / 3600)) + '-' + pad(Math.floor(sec / 60) % 60) + '-' + pad(sec % 60); };

$('dPack').onclick = async () => {
  const s = await get('sessions', detailId);
  $('dPack').disabled = true; $('dProg').hidden = false; $('dPackInfo').textContent = '打包中…';
  const bar = $('dProg').firstElementChild; bar.style.width = '0';
  try {
    const chunks = await bySid('chunks', s.id);
    const photos = (await bySid('photos', s.id)).sort((a, b) => a.at - b.at);
    const off = t => Math.round((t - s.startedAt) / 100) / 10;
    const files = [];
    const audio = [];
    for (const p of s.parts) {
      const blob = partBlob(chunks, p);
      if (!blob.size) continue;
      const name = `audio/part${p.n}.${p.blob?.name?.split('.').pop() || extOf(p.mime)}`;
      files.push({ name, blob });
      audio.push({ file: name, startedAtMs: p.startAt, endedAtMs: p.endAt, offsetSec: off(p.startAt), mime: p.mime, source: p.source || (s.mode === 'app' ? 'app' : s.mode) });
    }
    const pj = photos.map((p, i) => {
      const name = `photos/${String(i + 1).padStart(3, '0')}_${hms((p.at - s.startedAt) / 1000)}.jpg`;
      files.push({ name, blob: p.blob });
      return { file: name, atMs: p.at, offsetSec: off(p.at), width: p.w, height: p.h, added: !!p.added };
    });
    const meta = {
      format: 'speech-helper/2', folder: folderOf(s), title: s.title, speaker: s.speaker || null, lang: s.lang, mode: s.mode,
      startedAt: isoLocal(s.startedAt), startedAtMs: s.startedAt, endedAtMs: s.endedAt, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      audio, photos: pj,
      marks: [...s.marks].sort((a, b) => a.at - b.at).map(m => ({ type: m.type, atMs: m.at, offsetSec: off(m.at), text: m.text || null })),
      exportedAt: isoLocal(Date.now())
    };
    files.unshift({ name: 'session.json', blob: new Blob([JSON.stringify(meta, null, 2)], { type: 'application/json' }) });
    const zip = await makeZip(files, p => bar.style.width = Math.round(p * 100) + '%');
    const d = new Date(s.startedAt);
    const fname = `${folderOf(s)}.zip`;
    packed = new File([zip], fname, { type: 'application/zip' });
    $('dPackInfo').textContent = `已打包：${fname}（${(zip.size / 1048576).toFixed(1)} MB）。按「存到檔案」，選 iCloud 雲碟 → 文件 → 錄音逐字稿 → 演講小幫手收件匣。`;
    const canShare = navigator.canShare && navigator.canShare({ files: [packed] });
    $('dShare').hidden = !canShare;
    const a = $('dDl'); a.href = URL.createObjectURL(packed); a.download = fname; a.hidden = false; a.textContent = canShare ? '或直接下載' : '下載';
  } catch (e) { $('dPackInfo').textContent = '打包失敗：' + e.message; }
  $('dPack').disabled = false;
};
const markExported = async () => { const s = await get('sessions', detailId); s.exportedAt = Date.now(); await saveSession(s); };
$('dShare').onclick = async () => {
  try { await navigator.share({ files: [packed], title: packed.name }); await markExported(); toast('已送出'); }
  catch (e) { if (e.name !== 'AbortError') toast('分享失敗：' + e.name); }
};
$('dDl').addEventListener('click', () => setTimeout(markExported, 500));

$('dDel').onclick = async () => {
  const s = await get('sessions', detailId);
  const ok = await ask({ title: '刪除「' + s.title + '」？', text: '手機上的錄音、照片和標記都會刪除，無法復原。已經送到 Mac 的檔案不受影響。', yes: '刪除', danger: true });
  if (!ok) return;
  await delBySid('chunks', s.id); await delBySid('photos', s.id);
  await req((await store('sessions', 'readwrite')).delete(s.id));
  toast('已刪除'); show('vHome'); renderHome();
};

// ---------- 啟動 ----------
if ('serviceWorker' in navigator && isSecureContext) navigator.serviceWorker.register('sw.js').catch(() => {});
renderHome().catch(e => { $('sessions').textContent = '無法讀取本機資料：' + e.message; });
}
