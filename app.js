/* ============================================
   灵感记录 - 核心逻辑
   灵感名字与想法：localStorage
   音乐文件（二进制）：IndexedDB
   不上传任何服务器
   ============================================ */

const NOTES_KEY = 'moment_notes';
const DB_NAME = 'moment_db';
const STORE_NAME = 'music';

// ---------- 1. IndexedDB：存音乐文件 ----------
let db = null;

function openDB() {
  return new Promise((resolve, reject) => {
    if (db) return resolve(db);
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = (e) => {
      const database = e.target.result;
      if (!database.objectStoreNames.contains(STORE_NAME)) {
        database.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = (e) => {
      db = e.target.result;
      resolve(db);
    };
    req.onerror = (e) => reject(e.target.error);
  });
}

async function saveMusic(id, blob) {
  const database = await openDB();
  return new Promise((resolve, reject) => {
    const tx = database.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).put(blob, id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function getMusic(id) {
  if (!id) return null;
  const database = await openDB();
  return new Promise((resolve, reject) => {
    const req = database.transaction(STORE_NAME).objectStore(STORE_NAME).get(id);
    req.onsuccess = () => resolve(req.result || null);
    req.onerror = () => reject(req.error);
  });
}

async function deleteMusic(id) {
  if (!id) return;
  try {
    const database = await openDB();
    const tx = database.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).delete(id);
  } catch (e) {
    console.warn('删除音乐失败', e);
  }
}

// ---------- 2. localStorage：存灵感文字 ----------
function loadNotes() {
  try {
    const data = localStorage.getItem(NOTES_KEY);
    return data ? JSON.parse(data) : [];
  } catch (e) {
    return [];
  }
}

function saveNotes(notes) {
  localStorage.setItem(NOTES_KEY, JSON.stringify(notes));
}

function escapeHtml(str) {
  return String(str).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]));
}

function formatDate(ts) {
  const d = new Date(ts);
  return `${d.getFullYear()}.${String(d.getMonth() + 1).padStart(2, '0')}.${String(d.getDate()).padStart(2, '0')}`;
}

// ---------- 3. 音频解锁（突破浏览器自动播放限制） ----------
let audioUnlocked = false;

function unlockAudio() {
  if (audioUnlocked) return;
  audioUnlocked = true;

  // 方式一：Web Audio 静音振荡器
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (Ctx) {
      const ctx = new Ctx();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      gain.gain.value = 0;
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.03);
      if (ctx.state === 'suspended') ctx.resume();
      setTimeout(() => { try { ctx.close(); } catch (e) {} }, 500);
    }
  } catch (e) {}

  // 方式二：播放一段静音 WAV（iOS Safari 上更稳）
  try {
    const sampleRate = 8000;
    const samples = 400;
    const buffer = new ArrayBuffer(44 + samples * 2);
    const view = new DataView(buffer);
    const writeStr = (offset, str) => {
      for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i));
    };
    writeStr(0, 'RIFF');
    view.setUint32(4, 36 + samples * 2, true);
    writeStr(8, 'WAVE');
    writeStr(12, 'fmt ');
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, 1, true);
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate * 2, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    writeStr(36, 'data');
    view.setUint32(40, samples * 2, true);
    const url = URL.createObjectURL(new Blob([buffer], { type: 'audio/wav' }));
    const silent = new Audio(url);
    silent.play().catch(() => {});
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  } catch (e) {}

  document.removeEventListener('touchstart', unlockAudio);
  document.removeEventListener('click', unlockAudio);
}

document.addEventListener('touchstart', unlockAudio, { passive: true });
document.addEventListener('click', unlockAudio);

// ---------- 4. 播放器 ----------
const audio = new Audio();
audio.loop = true;
audio.preload = 'auto';

let currentObjectUrl = null;
let activeNote = null;

const musicBar = document.getElementById('musicBar');
const musicNameEl = document.getElementById('musicName');
const playBtn = document.getElementById('playBtn');
const playHint = document.getElementById('playHint');

function updatePlayBtn(playing) {
  playBtn.textContent = playing ? '❚❚' : '▶';
  playBtn.setAttribute('aria-label', playing ? '暂停音乐' : '播放音乐');
}

audio.addEventListener('play', () => updatePlayBtn(true));
audio.addEventListener('pause', () => updatePlayBtn(false));

async function playNoteMusic(note) {
  activeNote = note;

  // 清空上一段音乐（先停播再释放 URL，避免中断报错）
  audio.pause();
  audio.removeAttribute('src');
  audio.load();
  if (currentObjectUrl) {
    URL.revokeObjectURL(currentObjectUrl);
    currentObjectUrl = null;
  }

  if (!note.musicId) {
    musicBar.classList.add('hidden');
    playHint.classList.add('hidden');
    return;
  }

  musicBar.classList.remove('hidden');
  musicNameEl.textContent = note.musicName || '背景音乐';

  const blob = await getMusic(note.musicId);
  if (!blob) {
    playHint.textContent = '音乐文件已丢失，请重新添加';
    playHint.classList.remove('hidden');
    return;
  }

  currentObjectUrl = URL.createObjectURL(blob);
  audio.src = currentObjectUrl;

  try {
    await audio.play();
    updatePlayBtn(true);
    playHint.classList.add('hidden');
  } catch (e) {
    // 浏览器拦了自动播放，提示用户点一下
    updatePlayBtn(false);
    playHint.textContent = '点一下上面的 ▶ 播放音乐（之后会自动播放）';
    playHint.classList.remove('hidden');
  }
}

playBtn.addEventListener('click', async () => {
  unlockAudio();
  if (!audio.src) return;
  if (audio.paused) {
    try { await audio.play(); } catch (e) {}
  } else {
    audio.pause();
  }
  playHint.classList.add('hidden');
});

// ---------- 5. 页面切换 ----------
const listPage = document.getElementById('listPage');
const detailPage = document.getElementById('detailPage');
const noteList = document.getElementById('noteList');
const emptyHint = document.getElementById('emptyHint');
const noteCount = document.getElementById('noteCount');
const detailTitle = document.getElementById('detailTitle');
const contentInput = document.getElementById('contentInput');
const saveStatus = document.getElementById('saveStatus');

function showPage(id) {
  listPage.classList.toggle('active', id === 'listPage');
  detailPage.classList.toggle('active', id === 'detailPage');
  window.scrollTo(0, 0);
}

// ---------- 6. 列表渲染 ----------
function renderList() {
  const notes = loadNotes().sort((a, b) => b.createdAt - a.createdAt);
  noteCount.textContent = notes.length
    ? `共 ${notes.length} 个灵感`
    : '还没有灵感，点右上角的 ＋ 记下第一个';
  emptyHint.classList.toggle('show', notes.length === 0);

  noteList.innerHTML = notes.map((n) => `
    <div class="note-card" data-id="${n.id}">
      <div class="note-title">${escapeHtml(n.title)}</div>
      <div class="note-preview">${escapeHtml(n.content ? n.content.trim() : '点开写点什么……')}</div>
      <div class="note-meta">
        ${n.musicName
          ? `<span class="tag-music">♫ ${escapeHtml(n.musicName)}</span>`
          : '<span></span>'}
        <span class="tag-time">${formatDate(n.createdAt)}</span>
      </div>
    </div>
  `).join('');
}

noteList.addEventListener('click', (e) => {
  const card = e.target.closest('.note-card');
  if (card) openDetail(card.dataset.id);
});

// ---------- 7. 想法自动保存 ----------
let saveTimer = null;

function flushSave() {
  if (!activeNote) return;
  clearTimeout(saveTimer);
  activeNote.content = contentInput.value;
  activeNote.updatedAt = Date.now();
  saveNotes(loadNotes().map((n) => (n.id === activeNote.id ? activeNote : n)));
  saveStatus.textContent = '已自动保存';
}

contentInput.addEventListener('input', () => {
  if (!activeNote) return;
  saveStatus.textContent = '保存中…';
  clearTimeout(saveTimer);
  saveTimer = setTimeout(flushSave, 350);
});

// ---------- 8. 打开 / 返回 / 删除 ----------
async function openDetail(id) {
  const note = loadNotes().find((n) => n.id === id);
  if (!note) return;

  // 点进灵感本身就是一次用户交互，顺便解锁音频，让音乐能立即自动播放
  unlockAudio();

  activeNote = note;
  detailTitle.textContent = note.title;
  contentInput.value = note.content || '';
  saveStatus.textContent = '已自动保存';
  showPage('detailPage');

  await playNoteMusic(note);
}

document.getElementById('backBtn').addEventListener('click', () => {
  flushSave();
  audio.pause();
  activeNote = null;
  showPage('listPage');
  renderList();
});

document.getElementById('deleteBtn').addEventListener('click', () => {
  if (!activeNote) return;
  if (!confirm('确定删除这个灵感？音乐和想法都会一起删掉。')) return;

  audio.pause();
  if (currentObjectUrl) {
    URL.revokeObjectURL(currentObjectUrl);
    currentObjectUrl = null;
  }
  audio.removeAttribute('src');
  audio.load();

  const id = activeNote.id;
  const musicId = activeNote.musicId;
  deleteMusic(musicId);
  saveNotes(loadNotes().filter((n) => n.id !== id));

  activeNote = null;
  showPage('listPage');
  renderList();
});

// ---------- 9. 新增弹窗 ----------
const addModal = document.getElementById('addModal');
const titleInput = document.getElementById('titleInput');
const musicInput = document.getElementById('musicInput');
const uploadText = document.getElementById('uploadText');
const saveBtn = document.getElementById('saveBtn');

function openModal() {
  titleInput.value = '';
  musicInput.value = '';
  uploadText.textContent = '点这里选择音乐文件';
  titleInput.placeholder = '给它起个名字';
  addModal.classList.remove('hidden');
  setTimeout(() => titleInput.focus(), 100);
}

function closeModal() {
  addModal.classList.add('hidden');
}

document.getElementById('addBtn').addEventListener('click', openModal);
document.querySelectorAll('[data-close]').forEach((el) => {
  el.addEventListener('click', closeModal);
});

musicInput.addEventListener('change', () => {
  const file = musicInput.files && musicInput.files[0];
  uploadText.textContent = file ? file.name : '点这里选择音乐文件';
});

saveBtn.addEventListener('click', async () => {
  const title = titleInput.value.trim();
  if (!title) {
    titleInput.placeholder = '先给它起个名字吧';
    titleInput.focus();
    return;
  }

  const file = musicInput.files && musicInput.files[0];
  const id = 'n' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const note = {
    id,
    title,
    content: '',
    musicId: file ? ('m' + id) : null,
    musicName: file ? file.name : '',
    createdAt: Date.now(),
    updatedAt: Date.now()
  };

  if (file) {
    try {
      await saveMusic(note.musicId, file);
    } catch (e) {
      alert('音乐保存失败，换个文件试试');
      return;
    }
  }

  const all = loadNotes();
  all.push(note);
  saveNotes(all);

  closeModal();
  renderList();
});

// ---------- 10. 启动 ----------
window.addEventListener('pagehide', flushSave);
renderList();
