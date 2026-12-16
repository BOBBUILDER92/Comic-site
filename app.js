const SUPABASE_URL = 'https://gylrkzmikhyvqlpfnkux.supabase.co';
const SUPABASE_KEY = 'sb_publishable_hTpxjUKxVgglof5aWocZZQ_xZxuVFPR';
const db = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY);

let currentUser = null, currentPenName = '', isAdminUser = false, isBannedUser = false;
let allSeries = [], currentFilter = 'all', activeSeries = null, activeChapters = [], activeChapter = null;
let readerFontSize = 18, readerLight = false;
let readMode = 'vertical', currentPdf = null, currentPage = 1, totalPages = 0, currentImages = [];

const BANNED_WORDS = ['fuck','shit','bitch','asshole','bastard','slut','whore','porn','xxx','nude','rape','kafir','jihadi','terrorist','chutiya','madarchod','bhenchod','harami','randi'];
const esc = s => String(s || '').replace(/[&<>"']/g, m => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[m]));
const getBookmarks = () => JSON.parse(localStorage.getItem('sv_bookmarks') || '[]');
const getLastRead = () => JSON.parse(localStorage.getItem('sv_last_read') || '{}');

function containsProhibitedText(text) {
  return BANNED_WORDS.some(w => new RegExp(`\\b${w}\\b`, 'i').test(text.toLowerCase()));
}

async function init() {
  const { data: { session } } = await db.auth.getSession();
  await handleUserChange(session?.user || null);
  db.auth.onAuthStateChange((_e, session) => handleUserChange(session?.user || null));
  await loadSeries();
}

async function handleUserChange(user) {
  currentUser = user; isAdminUser = false; isBannedUser = false; currentPenName = '';
  if (user) {
    document.getElementById('btn-login').classList.add('hidden');
    document.getElementById('user-badge').classList.remove('hidden');
    document.getElementById('tab-mine').classList.remove('hidden');

    const [{ data: adm }, { data: ban }, { data: prof }] = await Promise.all([
      db.from('admins').select('email').eq('email', user.email).maybeSingle(),
      db.from('banned_users').select('email').eq('email', user.email).maybeSingle(),
      db.from('profiles').select('pen_name').eq('email', user.email).maybeSingle()
    ]);

    isAdminUser = !!adm; isBannedUser = !!ban;
    if (prof?.pen_name) {
      currentPenName = prof.pen_name;
      document.getElementById('user-name').textContent = currentPenName;
    } else {
      document.getElementById('user-name').textContent = 'Set Pen Name';
      openPenModal(true);
    }

    document.getElementById('btn-admin').classList.toggle('hidden', !isAdminUser);
    document.getElementById('btn-submit').classList.toggle('hidden', isBannedUser);
    document.getElementById('banned-banner').classList.toggle('hidden', !isBannedUser);
    document.getElementById('comment-login-prompt').classList.add('hidden');
    document.getElementById('comment-form').classList.toggle('hidden', isBannedUser);
  } else {
    ['user-badge','btn-admin','btn-submit','banned-banner','comment-form','tab-mine'].forEach(id => document.getElementById(id).classList.add('hidden'));
    ['btn-login','comment-login-prompt'].forEach(id => document.getElementById(id).classList.remove('hidden'));
  }
  renderSeriesGrid();
}

function openPenModal(forced = false) {
  document.getElementById('pen-name-input').value = currentPenName;
  document.getElementById('pen-cancel-btn').classList.toggle('hidden', forced);
  document.getElementById('pen-modal').classList.remove('hidden');
}
function closePenModal() { document.getElementById('pen-modal').classList.add('hidden'); }

async function savePenName(e) {
  e.preventDefault();
  const name = document.getElementById('pen-name-input').value.trim();
  if (!name || containsProhibitedText(name)) return alert('Please pick an appropriate Pen Name.');
  const { error } = await db.from('profiles').upsert({ email: currentUser.email, pen_name: name });
  if (error) return alert('Error saving Pen Name: ' + error.message);
  currentPenName = name;
  document.getElementById('user-name').textContent = currentPenName;
  closePenModal();
}

async function signInGoogle() {
  const { error } = await db.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: window.location.origin } });
  if (error) alert('Login error: ' + error.message);
}
function signOut() { db.auth.signOut(); }
function showView(name) {
  ['home','series','reader','submit','add-chapter','admin'].forEach(v => document.getElementById('view-' + v).classList.add('hidden'));
  document.getElementById('view-' + name).classList.remove('hidden');
  window.scrollTo(0, 0);
  if (name === 'admin') loadAdminDashboard();
}

async function compressImage(file) {
  return new Promise(resolve => {
    const img = new Image();
    img.onload = () => {
      const c = document.createElement('canvas');
      const s = img.width > 1000 ? 1000 / img.width : 1;
      c.width = img.width * s; c.height = img.height * s;
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      c.toBlob(b => resolve(b), 'image/webp', 0.8);
    };
    img.src = URL.createObjectURL(file);
  });
}

async function uploadImage(file, folder) {
  const blob = await compressImage(file);
  const path = `${folder}/${Date.now()}-${Math.random().toString(36).slice(2)}.webp`;
  const { error } = await db.storage.from('uploads').upload(path, blob, { contentType: 'image/webp' });
  if (error) throw error;
  return db.storage.from('uploads').getPublicUrl(path).data.publicUrl;
}

async function uploadPDF(file) {
  const path = `pdfs/${Date.now()}-${Math.random().toString(36).slice(2)}.pdf`;
  const { error } = await db.storage.from('uploads').upload(path, file, { contentType: 'application/pdf' });
  if (error) throw error;
  return db.storage.from('uploads').getPublicUrl(path).data.publicUrl;
}

async function loadSeries() {
  const { data } = await db.from('series').select('*').order('created_at', { ascending: false });
  allSeries = data || [];
  renderSeriesGrid();
}

function filterHome(type) {
  currentFilter = type;
  ['all','comic','novel','saved','mine'].forEach(t => {
    const el = document.getElementById('tab-' + t);
    if (!el) return;
    el.className = (t === type ? 'px-3 py-1.5 rounded-lg text-xs font-semibold bg-indigo-600 text-white' : 'px-3 py-1.5 rounded-lg text-xs font-semibold bg-slate-800 text-slate-300') + (t === 'mine' && !currentUser ? ' hidden' : '');
  });
  renderSeriesGrid();
}

function renderSeriesGrid() {
  const q = (document.getElementById('search-input')?.value || '').toLowerCase();
  const sort = document.getElementById('sort-select')?.value || 'newest';
  const saved = getBookmarks(), lastRead = getLastRead();

  let list = allSeries.filter(s => {
    if (!s.is_approved && !isAdminUser && s.author_email !== currentUser?.email) return false;
    if (currentFilter === 'comic' && s.type !== 'comic') return false;
    if (currentFilter === 'novel' && s.type !== 'novel') return false;
    if (currentFilter === 'saved' && !saved.includes(s.id)) return false;
    if (currentFilter === 'mine' && s.author_email !== currentUser?.email) return false;
    if (q && !`${s.title} ${s.genre} ${s.author_name}`.toLowerCase().includes(q)) return false;
    return true;
  });

  if (sort === 'az') list.sort((a, b) => a.title.localeCompare(b.title));

  const grid = document.getElementById('series-grid');
  if (!list.length) {
    grid.innerHTML = `<p class="text-slate-400 col-span-full text-center py-12 text-sm">No stories found here yet.</p>`;
    return;
  }

  grid.innerHTML = list.map(s => `
    <div onclick="openSeries('${s.id}')" class="glass rounded-xl overflow-hidden cursor-pointer hover:border-indigo-500 transition flex flex-col">
      <div class="aspect-[3/4] bg-slate-900 relative">
        <img src="${esc(s.cover_url || 'https://placehold.co/300x400/1e293b/94a3b8?text=No+Cover')}" class="w-full h-full object-cover" />
        <span class="absolute top-2 left-2 text-[10px] font-bold uppercase px-2 py-0.5 rounded ${s.type === 'comic' ? 'bg-indigo-600' : 'bg-emerald-600'}">${esc(s.type)}</span>
        ${!s.is_approved ? `<span class="absolute top-2 right-2 text-[10px] font-bold bg-amber-600 px-2 py-0.5 rounded">Pending</span>` : `<span class="absolute top-2 right-2 text-[10px] bg-black/70 px-2 py-0.5 rounded">${esc(s.status || 'Ongoing')}</span>`}
        ${lastRead[s.id] ? `<span class="absolute bottom-2 left-2 text-[10px] bg-indigo-600/90 px-2 py-0.5 rounded">Read Ch. ${esc(lastRead[s.id])}</span>` : ''}
      </div>
      <div class="p-3 flex-1 flex flex-col justify-between">
        <div>
          <h3 class="font-bold text-sm line-clamp-1">${esc(s.title)}</h3>
          <p class="text-xs text-slate-400 mt-0.5">${esc(s.genre || 'General')}</p>
        </div>
        <p class="text-[11px] text-slate-500 mt-2">By ${esc(s.author_name || 'Creator')}</p>
      </div>
    </div>
  `).join('');
}
async function openSeries(id) {
  activeSeries = allSeries.find(s => s.id === id);
  if (!activeSeries) { await loadSeries(); activeSeries = allSeries.find(s => s.id === id); }
  if (!activeSeries) return;
  showView('series');

  const canManage = currentUser && !isBannedUser && (isAdminUser || activeSeries.author_email === currentUser.email);
  document.getElementById('btn-add-chapter').classList.toggle('hidden', !canManage);
  const isSaved = getBookmarks().includes(activeSeries.id);

  document.getElementById('series-header').innerHTML = `
    <img src="${esc(activeSeries.cover_url)}" class="w-32 sm:w-40 aspect-[3/4] object-cover rounded-xl mx-auto sm:mx-0" />
    <div class="flex-1">
      <div class="flex flex-wrap items-center gap-2 mb-2">
        <span class="text-xs font-bold uppercase px-2 py-0.5 rounded bg-indigo-600">${esc(activeSeries.type)}</span>
        <span class="text-xs bg-slate-800 px-2 py-0.5 rounded">${esc(activeSeries.status || 'Ongoing')}</span>
        <span class="text-xs text-slate-400">${esc(activeSeries.genre)}</span>
      </div>
      <h1 class="text-2xl font-extrabold mb-2">${esc(activeSeries.title)}</h1>
      <p class="text-sm text-slate-300 mb-3">${esc(activeSeries.description)}</p>
      <p class="text-xs text-slate-400 mb-3">Creator: <strong>${esc(activeSeries.author_name || 'Admin')}</strong></p>
      <div class="flex flex-wrap gap-2">
        <button onclick="toggleBookmark('${activeSeries.id}')" class="px-3 py-1.5 rounded-lg text-xs font-semibold ${isSaved ? 'bg-indigo-600 text-white' : 'bg-slate-800 text-slate-200'}">${isSaved ? '🔖 Saved' : '🔖 Bookmark'}</button>
        <button onclick="shareCurrent()" class="px-3 py-1.5 rounded-lg text-xs font-semibold bg-slate-800 text-slate-200">🔗 Share</button>
        ${canManage ? `<button onclick="openSeriesForm('${activeSeries.id}')" class="px-3 py-1.5 rounded-lg text-xs font-semibold bg-amber-600 text-white">✏️ Edit</button>` : ''}
        ${canManage ? `<button onclick="deleteSeries('${activeSeries.id}')" class="px-3 py-1.5 rounded-lg text-xs font-semibold bg-rose-600 text-white">🗑️ Delete</button>` : ''}
        ${currentUser ? `<button onclick="reportTarget('series','${activeSeries.id}')" class="px-3 py-1.5 rounded-lg text-xs text-rose-400 hover:underline">🚩 Report</button>` : ''}
      </div>
    </div>
  `;

  const { data } = await db.from('chapters').select('*').eq('series_id', id).order('chapter_number', { ascending: true });
  activeChapters = (data || []).filter(c => c.is_approved || isAdminUser || c.author_email === currentUser?.email);

  const list = document.getElementById('chapters-list');
  if (!activeChapters.length) return list.innerHTML = `<p class="text-sm text-slate-400 glass p-4 rounded-xl">No chapters published yet.</p>`;

  list.innerHTML = activeChapters.map((c, idx) => {
    const canEditCh = currentUser && !isBannedUser && (isAdminUser || c.author_email === currentUser.email);
    return `
      <div class="glass p-3.5 rounded-xl flex items-center justify-between gap-2 hover:border-indigo-500">
        <div onclick="openChapter(${idx})" class="flex-1 cursor-pointer">
          <span class="font-semibold text-sm">Ch. ${c.chapter_number}: ${esc(c.title)}</span>
          ${!c.is_approved ? `<span class="ml-2 text-[10px] bg-amber-600 px-2 py-0.5 rounded">Pending</span>` : ''}
          <div class="text-[11px] text-slate-400 mt-0.5">👁️ ${c.views || 0} &nbsp;•&nbsp; ❤️ ${c.likes || 0}</div>
        </div>
        ${canEditCh ? `<div class="flex gap-1.5"><button onclick="openChapterForm('${c.id}')" class="bg-slate-800 hover:bg-amber-600 px-2.5 py-1 rounded text-xs">✏️</button><button onclick="deleteChapter('${c.id}')" class="bg-slate-800 hover:bg-rose-600 px-2.5 py-1 rounded text-xs">🗑️</button></div>` : ''}
      </div>`;
  }).join('');
}

function toggleBookmark(id) {
  let b = getBookmarks();
  b = b.includes(id) ? b.filter(x => x !== id) : [...b, id];
  localStorage.setItem('sv_bookmarks', JSON.stringify(b));
  openSeries(id);
}

function shareCurrent() {
  const url = window.location.href;
  if (navigator.share) navigator.share({ title: activeSeries?.title || 'StoryVerse', url });
  else { navigator.clipboard.writeText(url); alert('Link copied! Share it with your friends.'); }
}

async function openChapter(index) {
  activeChapter = activeChapters[index];
  if (!activeChapter) return;
  showView('reader');

  const lr = getLastRead(); lr[activeSeries.id] = activeChapter.chapter_number;
  localStorage.setItem('sv_last_read', JSON.stringify(lr));
  const viewedKey = 'sv_viewed_' + activeChapter.id;
if (!sessionStorage.getItem(viewedKey)) {
  sessionStorage.setItem(viewedKey, '1');
  db.rpc('increment_views', { ch_id: activeChapter.id }).then(({ data }) => {
    if (typeof data === 'number') activeChapter.views = data;
  });
}


  document.getElementById('reader-back-btn').onclick = () => openSeries(activeSeries.id);
  document.getElementById('reader-title').textContent = `Ch. ${activeChapter.chapter_number} — ${activeChapter.title || ''}`;
  document.getElementById('reader-meta').textContent = `${activeSeries.title} • 👁️ ${(activeChapter.views || 0) + 1} views`;
  document.getElementById('reader-likes').textContent = activeChapter.likes || 0;

  const prevBtn = document.getElementById('btn-prev-ch'), nextBtn = document.getElementById('btn-next-ch');
  prevBtn.disabled = index <= 0; nextBtn.disabled = index >= activeChapters.length - 1;
  prevBtn.onclick = () => openChapter(index - 1); nextBtn.onclick = () => openChapter(index + 1);

  const comicBox = document.getElementById('comic-pages'), novelBox = document.getElementById('novel-text'), novelCtrls = document.getElementById('novel-controls');
  const pdfUrl = (activeChapter.page_urls || []).find(u => u.toLowerCase().endsWith('.pdf'));

  currentPdf = null; currentImages = []; currentPage = 1;

  if (pdfUrl) {
    comicBox.classList.remove('hidden'); novelBox.classList.add('hidden'); novelCtrls.classList.add('hidden');
    comicBox.innerHTML = `<p class="text-center text-slate-400 py-10 text-sm">Loading PDF pages...</p>`;
    try {
      pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
      currentPdf = await pdfjsLib.getDocument(pdfUrl).promise;
      totalPages = currentPdf.numPages;
      renderPagesView();
    } catch (err) {
      comicBox.innerHTML = `<div class="p-6 text-center"><p class="text-rose-400 text-sm mb-3">Could not load PDF in viewer.</p><a href="${esc(pdfUrl)}" target="_blank" class="bg-indigo-600 text-white px-4 py-2 rounded-lg text-xs">Open PDF Directly</a></div>`;
    }
  } else if (activeSeries.type === 'comic') {
    comicBox.classList.remove('hidden'); novelBox.classList.add('hidden'); novelCtrls.classList.add('hidden');
    currentImages = activeChapter.page_urls || [];
    totalPages = currentImages.length;
    renderPagesView();
  } else {
    comicBox.classList.add('hidden'); novelBox.classList.remove('hidden'); novelCtrls.classList.remove('hidden');
    novelBox.textContent = activeChapter.content_text || '';
  }
  loadComments();
}

function toggleReadMode() {
  readMode = readMode === 'vertical' ? 'slide' : 'vertical';
  renderPagesView();
}

function changeSlidePage(delta) {
  const next = currentPage + delta;
  if (next < 1 || next > totalPages) return;
  currentPage = next;
  renderPagesView();
  document.getElementById('comic-pages').scrollIntoView({ behavior: 'smooth' });
}

async function renderPagesView() {
  const box = document.getElementById('comic-pages');
  const toolbar = `
    <div class="flex items-center justify-between bg-slate-900 p-2.5 border-b border-slate-800">
      <button onclick="toggleReadMode()" class="bg-indigo-600 text-white text-xs font-semibold px-3 py-1.5 rounded-lg">
        ${readMode === 'vertical' ? '📱 Switch to Slide Mode' : '📜 Switch to Vertical Scroll'}
      </button>
      <span class="text-xs text-slate-400">${readMode === 'slide' ? `Page ${currentPage} / ${totalPages}` : `${totalPages} Pages`}</span>
    </div>`;

  if (readMode === 'slide') {
    box.innerHTML = toolbar + `
      <div id="slide-stage" class="min-h-[60vh] flex items-center justify-center bg-black"></div>
      <div class="flex items-center justify-between bg-slate-900 p-3 border-t border-slate-800">
        <button onclick="changeSlidePage(-1)" ${currentPage <= 1 ? 'disabled' : ''} class="bg-slate-800 px-4 py-2 rounded-lg text-xs font-semibold disabled:opacity-40">← Prev Page</button>
        <span class="text-xs text-slate-300 font-bold">${currentPage} / ${totalPages}</span>
        <button onclick="changeSlidePage(1)" ${currentPage >= totalPages ? 'disabled' : ''} class="bg-indigo-600 px-4 py-2 rounded-lg text-xs font-semibold disabled:opacity-40">Next Page →</button>
      </div>`;

    const stage = document.getElementById('slide-stage');
    let touchX = 0;
    stage.ontouchstart = e => touchX = e.touches[0].clientX;
    stage.ontouchend = e => {
      const diff = touchX - e.changedTouches[0].clientX;
      if (diff > 50) changeSlidePage(1);
      else if (diff < -50) changeSlidePage(-1);
    };

    if (currentPdf) await renderPdfPageTo(currentPage, stage);
    else stage.innerHTML = `<img src="${esc(currentImages[currentPage - 1])}" class="w-full block" />`;
  } else {
    box.innerHTML = toolbar + `<div id="vertical-stage" class="space-y-1 bg-black"></div>`;
    const stage = document.getElementById('vertical-stage');
    if (currentPdf) {
      for (let i = 1; i <= totalPages; i++) {
        if (readMode !== 'vertical') break;
        await renderPdfPageTo(i, stage);
      }
    } else {
      stage.innerHTML = currentImages.map(u => `<img src="${esc(u)}" class="w-full block" loading="lazy" />`).join('');
    }
  }
}

async function renderPdfPageTo(num, container) {
  const page = await currentPdf.getPage(num);
  const viewport = page.getViewport({ scale: 1.5 });
  const canvas = document.createElement('canvas');
  canvas.width = viewport.width;
  canvas.height = viewport.height;
  canvas.className = 'w-full h-auto block';
  container.appendChild(canvas);
  await page.render({ canvasContext: canvas.getContext('2d'), viewport }).promise;
}
function changeFontSize(d) { readerFontSize = Math.min(28, Math.max(14, readerFontSize + d)); document.getElementById('novel-text').style.fontSize = readerFontSize + 'px'; }
function toggleReaderTheme() {
  readerLight = !readerLight;
  document.getElementById('novel-text').className = readerLight ? 'rounded-xl p-6 leading-relaxed whitespace-pre-wrap bg-amber-50 text-slate-900' : 'rounded-xl p-6 leading-relaxed whitespace-pre-wrap bg-slate-900 text-slate-200';
}

async function likeCurrentChapter() {
  const liked = JSON.parse(localStorage.getItem('sv_liked') || '[]');
  const alreadyLiked = liked.includes(activeChapter.id);
  const delta = alreadyLiked ? -1 : 1;

  const { data, error } = await db.rpc('increment_likes', { ch_id: activeChapter.id, delta });
  if (error) return alert('Could not update like: ' + error.message);

  const updated = alreadyLiked ? liked.filter(id => id !== activeChapter.id) : [...liked, activeChapter.id];
  localStorage.setItem('sv_liked', JSON.stringify(updated));
  if (typeof data === 'number') {
    activeChapter.likes = data;
    document.getElementById('reader-likes').textContent = data;
  }
}


async function loadComments() {
  const { data } = await db.from('comments').select('*').eq('chapter_id', activeChapter.id).order('created_at', { ascending: false });
  const list = document.getElementById('comments-list');
  if (!data?.length) return list.innerHTML = `<p class="text-xs text-slate-400">No comments yet. Be the first!</p>`;
  list.innerHTML = data.map(c => `
    <div class="bg-slate-900/80 border border-slate-800 rounded-xl p-3">
      <div class="flex items-center justify-between mb-1">
        <span class="text-xs font-bold text-indigo-300">${esc(c.user_name || 'Reader')}</span>
        <div class="flex items-center gap-2 text-[11px]">
          ${currentUser ? `<button onclick="reportTarget('comment','${c.id}')" class="text-slate-400 hover:text-amber-400">Report</button>` : ''}
          ${(isAdminUser || c.user_email === currentUser?.email) ? `<button onclick="deleteComment('${c.id}')" class="text-rose-400 hover:underline">Delete</button>` : ''}
          ${isAdminUser ? `<button onclick="banUser('${esc(c.user_email)}')" class="text-rose-500 font-bold hover:underline">Block</button>` : ''}
        </div>
      </div>
      <p class="text-sm text-slate-200">${esc(c.content)}</p>
    </div>`).join('');
}

async function postComment(e) {
  e.preventDefault();
  if (!currentUser || isBannedUser) return;
  if (!currentPenName) return openPenModal(true);
  const input = document.getElementById('comment-input'), text = input.value.trim();
  if (!text || containsProhibitedText(text)) return alert('Blocked by community policy filter. Keep discussions respectful.');
  await db.from('comments').insert({ chapter_id: activeChapter.id, user_email: currentUser.email, user_name: currentPenName, content: text });
  input.value = ''; loadComments();
}
async function deleteComment(id) { await db.from('comments').delete().eq('id', id); loadComments(); }

function openSeriesForm(editId = '') {
  if (!currentPenName) return openPenModal(true);
  const s = editId ? allSeries.find(x => x.id === editId) : null;
  document.getElementById('edit-series-id').value = editId;
  document.getElementById('submit-heading').textContent = s ? 'Edit Series' : 'Publish New Comic or Novel';
  document.getElementById('new-type').value = s ? s.type : 'comic';
  document.getElementById('new-status').value = s ? (s.status || 'Ongoing') : 'Ongoing';
  document.getElementById('new-title').value = s ? s.title : '';
  document.getElementById('new-genre').value = s ? (s.genre || '') : '';
  document.getElementById('new-desc').value = s ? (s.description || '') : '';
  document.getElementById('new-cover').value = '';
  document.getElementById('new-cover').required = !s;
  document.getElementById('cover-opt-note').textContent = s ? '(optional — leave empty to keep current)' : '(required)';
  document.getElementById('series-policy-check').checked = !!s;
  showView('submit');
}

async function saveSeries(e) {
  e.preventDefault();
  const btn = document.getElementById('btn-save-series'), editId = document.getElementById('edit-series-id').value;
  btn.disabled = true; btn.textContent = 'Saving...';
  try {
    const file = document.getElementById('new-cover').files[0];
    const payload = {
      type: document.getElementById('new-type').value,
      status: document.getElementById('new-status').value,
      title: document.getElementById('new-title').value.trim(),
      genre: document.getElementById('new-genre').value.trim(),
      description: document.getElementById('new-desc').value.trim()
    };
    if (file) payload.cover_url = await uploadImage(file, 'covers');

    if (editId) {
      const { error } = await db.from('series').update(payload).eq('id', editId);
      if (error) throw error;
      alert('Series updated!');
    } else {
      const { error } = await db.from('series').insert({ ...payload, author_email: currentUser.email, author_name: currentPenName, is_approved: isAdminUser });
      if (error) throw error;
      alert(isAdminUser ? 'Series published!' : 'Submitted for Admin approval!');
    }
    await loadSeries(); showView('home');
  } catch (err) { alert('Error: ' + err.message); }
  finally { btn.disabled = false; btn.textContent = 'Save Series'; }
}

async function deleteSeries(id) {
  if (!confirm('Delete this entire series and all its chapters permanently?')) return;
  const { error } = await db.from('series').delete().eq('id', id);
  if (error) return alert('Delete error: ' + error.message);
  await loadSeries(); showView('home');
}
function openChapterForm(editId = '') {
  const c = editId ? activeChapters.find(x => x.id === editId) : null;
  document.getElementById('edit-ch-id').value = editId;
  document.getElementById('ch-form-heading').innerHTML = `${c ? 'Edit' : 'Upload'} Chapter — <span class="text-indigo-400">${esc(activeSeries.title)}</span>`;
  document.getElementById('ch-num').value = c ? c.chapter_number : (activeChapters.length + 1);
  document.getElementById('ch-title').value = c ? (c.title || '') : '';
  document.getElementById('ch-text').value = c ? (c.content_text || '') : '';
  document.getElementById('ch-files').value = ''; document.getElementById('ch-pdf').value = '';
  document.getElementById('ch-comic-input').classList.toggle('hidden', activeSeries.type !== 'comic');
  document.getElementById('ch-novel-input').classList.toggle('hidden', activeSeries.type !== 'novel');
  document.getElementById('ch-policy-check').checked = !!c;
  showView('add-chapter');
}

async function saveChapter(e) {
  e.preventDefault();
  const btn = document.getElementById('btn-save-ch'), editId = document.getElementById('edit-ch-id').value;
  btn.disabled = true; btn.textContent = 'Saving...';
  try {
    const pdfFile = document.getElementById('ch-pdf').files[0];
    const imgFiles = Array.from(document.getElementById('ch-files').files);
    const textVal = document.getElementById('ch-text').value.trim();

    const payload = { chapter_number: parseFloat(document.getElementById('ch-num').value), title: document.getElementById('ch-title').value.trim() };

    if (pdfFile) { payload.page_urls = [await uploadPDF(pdfFile)]; payload.content_text = ''; }
    else if (imgFiles.length) { payload.page_urls = []; for (const f of imgFiles) payload.page_urls.push(await uploadImage(f, 'pages')); }
    else if (activeSeries.type === 'novel') {
      if (!textVal && !editId) throw new Error('Write chapter text or upload a PDF.');
      if (textVal) payload.content_text = textVal;
    } else if (!editId) throw new Error('Select comic pages or upload a PDF.');

    if (editId) {
      const { error } = await db.from('chapters').update(payload).eq('id', editId);
      if (error) throw error;
      alert('Chapter updated!');
    } else {
      const { error } = await db.from('chapters').insert({ ...payload, series_id: activeSeries.id, author_email: currentUser.email, is_approved: isAdminUser });
      if (error) throw error;
      alert(isAdminUser ? 'Chapter published!' : 'Chapter submitted for Admin approval!');
    }
    openSeries(activeSeries.id);
  } catch (err) { alert('Error: ' + err.message); }
  finally { btn.disabled = false; btn.textContent = 'Save Chapter'; }
}

async function deleteChapter(id) {
  if (!confirm('Delete this chapter permanently?')) return;
  const { error } = await db.from('chapters').delete().eq('id', id);
  if (error) return alert('Delete error: ' + error.message);
  openSeries(activeSeries.id);
}

async function reportTarget(type, id) {
  const reason = prompt('Reason for reporting (Religious/Political hate, Vulgarity, Copyright, 18+):');
  if (!reason) return;
  await db.from('reports').insert({ reporter_email: currentUser.email, target_type: type, target_id: id, reason });
  alert('Report sent to Admins.');
}

async function loadAdminDashboard() {
  const [{ data: pS }, { data: pC }, { data: reps }, { data: adms }, { data: bans }] = await Promise.all([
    db.from('series').select('*').eq('is_approved', false),
    db.from('chapters').select('*, series(title)').eq('is_approved', false),
    db.from('reports').select('*').eq('status', 'pending'),
    db.from('admins').select('*'),
    db.from('banned_users').select('*')
  ]);

  const items = [
    ...(pS || []).map(s => `<div class="bg-slate-900 p-3 rounded-xl flex flex-wrap items-center justify-between gap-2"><div><span class="text-amber-400 font-bold">[NEW ${esc(s.type).toUpperCase()}]</span> ${esc(s.title)} <span class="text-xs text-slate-400">by ${esc(s.author_name)}</span></div><div class="flex gap-1.5"><button onclick="openSeries('${s.id}')" class="bg-slate-700 px-2 py-1 rounded text-xs">Preview</button><button onclick="approveItem('series','${s.id}',true)" class="bg-emerald-600 px-2 py-1 rounded text-xs">Approve</button><button onclick="approveItem('series','${s.id}',false)" class="bg-rose-600 px-2 py-1 rounded text-xs">Reject</button></div></div>`),
    ...(pC || []).map(c => `<div class="bg-slate-900 p-3 rounded-xl flex flex-wrap items-center justify-between gap-2"><div><span class="text-indigo-400 font-bold">[CH ${c.chapter_number}]</span> ${esc(c.series?.title)} <span class="text-xs text-slate-400">by ${esc(c.author_email)}</span></div><div class="flex gap-1.5"><button onclick="openSeries('${c.series_id}')" class="bg-slate-700 px-2 py-1 rounded text-xs">Inspect</button><button onclick="approveItem('chapters','${c.id}',true)" class="bg-emerald-600 px-2 py-1 rounded text-xs">Approve</button><button onclick="approveItem('chapters','${c.id}',false)" class="bg-rose-600 px-2 py-1 rounded text-xs">Reject</button></div></div>`)
  ];
  document.getElementById('admin-pending-list').innerHTML = items.length ? items.join('') : `<p class="text-slate-400 text-xs">No pending approvals.</p>`;

  document.getElementById('admin-reports-list').innerHTML = reps?.length ? reps.map(r => `<div class="bg-slate-900 p-3 rounded-xl flex items-center justify-between gap-2"><div><span class="text-rose-400 font-bold">[${esc(r.target_type).toUpperCase()}]</span> ${esc(r.reason)} <span class="text-xs text-slate-400">(by ${esc(r.reporter_email)})</span></div><button onclick="dismissReport('${r.id}')" class="bg-slate-700 px-2.5 py-1 rounded text-xs">Resolve</button></div>`).join('') : `<p class="text-slate-400 text-xs">No open reports.</p>`;

  document.getElementById('admin-all-series').innerHTML = allSeries.map(s => `<div class="bg-slate-900 p-2.5 rounded-xl flex items-center justify-between gap-2"><span class="truncate font-medium">${esc(s.title)} <span class="text-xs text-slate-400">(${esc(s.author_name)})</span></span><div class="flex gap-1.5 shrink-0"><button onclick="openSeriesForm('${s.id}')" class="bg-amber-600 px-2 py-1 rounded text-xs">Edit</button><button onclick="deleteSeries('${s.id}')" class="bg-rose-600 px-2 py-1 rounded text-xs">Delete</button></div></div>`).join('') || `<p class="text-slate-400 text-xs">No series yet.</p>`;

  document.getElementById('admin-team-list').innerHTML = (adms || []).map(a => `<div class="bg-slate-900 px-3 py-2 rounded">${esc(a.email)}</div>`).join('');
  document.getElementById('admin-banned-list').innerHTML = (bans || []).map(b => `<div class="bg-slate-900 px-3 py-2 rounded flex justify-between"><span>${esc(b.email)}</span><button onclick="unbanUser('${esc(b.email)}')" class="text-emerald-400 hover:underline">Unblock</button></div>`).join('');
}

async function approveItem(table, id, ok) {
  if (ok) await db.from(table).update({ is_approved: true }).eq('id', id);
  else await db.from(table).delete().eq('id', id);
  await loadSeries(); loadAdminDashboard();
}
async function dismissReport(id) { await db.from('reports').update({ status: 'resolved' }).eq('id', id); loadAdminDashboard(); }
async function addAdmin(e) { e.preventDefault(); await db.from('admins').insert({ email: document.getElementById('new-admin-email').value.trim().toLowerCase() }); document.getElementById('new-admin-email').value = ''; loadAdminDashboard(); }
async function banUser(email) { if (!confirm(`Block ${email}?`)) return; await db.from('banned_users').upsert({ email, reason: 'Policy violation' }); alert(`${email} blocked.`); }
async function banUserManual(e) { e.preventDefault(); await db.from('banned_users').upsert({ email: document.getElementById('ban-email-input').value.trim().toLowerCase(), reason: 'Admin block' }); document.getElementById('ban-email-input').value = ''; loadAdminDashboard(); }
async function unbanUser(email) { await db.from('banned_users').delete().eq('email', email); loadAdminDashboard(); }

init();
