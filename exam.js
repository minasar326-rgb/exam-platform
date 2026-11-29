import { PostgrestClient } from './vendor/supabase-rpc.js';

const sb = new PostgrestClient(window.SUPABASE_URL + '/rest/v1', {
  headers: { apikey: window.SUPABASE_ANON_KEY, Authorization: 'Bearer ' + window.SUPABASE_ANON_KEY }
});

const appEl = document.getElementById('app');
const overlayEl = document.getElementById('overlay');
const token = (new URLSearchParams(location.search).get('t') || '').trim();

const state = {
  exam: null, questions: [], index: 0, answers: {}, flags: new Set(),
  attemptId: null, device: null, deadline: 0, skew: 0, name: '',
  timerId: null, hbId: null, armed: false, finished: false, screen: 'loading'
};

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const TYPE = { mcq: 'اختيار من متعدد', tf: 'صح وغلط', fill: 'أكمل', essay: 'مقالي' };
const fmt = (s) => `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;

/* ---------- helpers ---------- */
function fatal(title, msg) {
  state.screen = 'fatal';
  appEl.innerHTML = `<div class="card center" style="margin-top:12vh">
    <div class="big-emoji">⚠️</div>
    <h1>${esc(title)}</h1><p class="muted">${esc(msg)}</p></div>`;
}

function overlay(html) {
  overlayEl.querySelector('.box').innerHTML = html;
  overlayEl.classList.remove('hidden');
}

function canvasSig() {
  try {
    const c = document.createElement('canvas'); c.width = 240; c.height = 60;
    const x = c.getContext('2d');
    x.textBaseline = 'top'; x.font = '16px Arial';
    x.fillStyle = '#0f766e'; x.fillRect(0, 0, 240, 60);
    x.fillStyle = '#fff'; x.fillText('exam-fp-0123456789', 4, 8);
    x.fillStyle = 'rgba(255,255,255,.5)'; x.fillText('بصمة الجهاز', 4, 30);
    return c.toDataURL().slice(-160);
  } catch (e) { return 'n/a'; }
}
function webglSig() {
  try {
    const c = document.createElement('canvas');
    const gl = c.getContext('webgl') || c.getContext('experimental-webgl');
    if (!gl) return 'none';
    const d = gl.getExtension('WEBGL_debug_renderer_info');
    return String(d ? gl.getParameter(d.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER)).slice(0, 80);
  } catch (e) { return 'n/a'; }
}
async function deviceId() {
  const parts = [
    navigator.userAgent, navigator.language, (navigator.languages || []).join(','),
    screen.width + 'x' + screen.height, screen.colorDepth, window.devicePixelRatio,
    Intl.DateTimeFormat().resolvedOptions().timeZone, navigator.hardwareConcurrency || '',
    navigator.maxTouchPoints || '', navigator.deviceMemory || '', canvasSig(), webglSig()
  ].join('|');
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(parts));
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('').slice(0, 40);
}

/* ---------- boot ---------- */
async function boot() {
  if (!token) return fatal('لينك غير صالح', 'اللينك اللي فتحته ناقص. اطلب من مدرسك يبعتلك اللينك كامل.');
  const { data, error } = await sb.rpc('exam_info', { p_token: token });
  if (error) { console.error(error); return fatal('مشكلة في الاتصال', 'مش قادرين نحمّل الامتحان. اتأكد من النت وجرب تاني.'); }
  if (!data || !data.ok) return fatal('الامتحان غير موجود', 'ممكن اللينك قديم أو اتشال. كلم مدرسك.');
  state.exam = data;
  state.device = await deviceId();
  renderIntro();
}

/* ---------- intro ---------- */
function renderIntro() {
  const e = state.exam;
  if (!e.is_open) return fatal('الامتحان مقفول', 'الامتحان ده مش مفتوح حاليًا. كلم مدرسك.');
  state.screen = 'intro';
  appEl.innerHTML = `
  <div class="exam-hero">
    <div class="hero-badge">منصة الامتحانات</div>
    <h1>${esc(e.title)}</h1>
    ${e.description ? `<p class="hero-desc">${esc(e.description)}</p>` : ''}
    <div class="hero-stats">
      <div class="stat"><b>${esc(e.duration_minutes)}</b><span>دقيقة</span></div>
      <div class="stat"><b>${esc(e.question_count)}</b><span>سؤال</span></div>
      <div class="stat"><b>1</b><span>محاولة</span></div>
    </div>
  </div>
  <div class="card">
    <h2>قبل ما تبدأ</h2>
    <ul class="rules">
      <li><b>محاولة واحدة بس</b> على الجهاز ده. لو خرجت مش هتقدر ترجع.</li>
      <li>الامتحان <b>بيتقفل تلقائيًا</b> لو خرجت من الصفحة أو قفلت المتصفح أو فتحت تطبيق تاني.</li>
      <li>الوقت بيبدأ أول ما تدوس «ابدأ» ومش بيتوقف.</li>
      <li>إجاباتك بتتحفظ أول بأول، وتقدر تعلّم أي سؤال للمراجعة قبل التسليم.</li>
    </ul>
    <label for="name">اسمك <span class="req">*</span></label>
    <input id="name" type="text" autocomplete="name" placeholder="اكتب اسمك بالكامل" enterkeyhint="done" maxlength="80" required>
    <p id="nameErr" class="notice err" style="display:none;margin:8px 0 0">لازم تكتب اسمك قبل ما تبدأ الامتحان.</p>
    <button id="start" class="btn block big-btn">ابدأ الامتحان</button>
    <p class="fineprint">بالضغط على «ابدأ» أنت موافق على إن الامتحان بيتقفل لو خرجت من الصفحة.</p>
  </div>`;
  document.getElementById('start').onclick = start;
  const nameEl = document.getElementById('name');
  nameEl.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') start(); });
  nameEl.addEventListener('input', () => {
    document.getElementById('nameErr').style.display = 'none';
    nameEl.style.borderColor = '';
  });
}

function nameError(msg) {
  const el = document.getElementById('name');
  const err = document.getElementById('nameErr');
  if (err) { if (msg) err.textContent = msg; err.style.display = 'block'; }
  if (el) { el.style.borderColor = '#f04438'; el.focus(); }
}

async function start() {
  const nameEl = document.getElementById('name');
  const name = (nameEl ? nameEl.value : '').replace(/\s+/g, ' ').trim();
  if (name.length < 2) return nameError();
  const btn = document.getElementById('start');
  if (btn) { btn.disabled = true; btn.textContent = 'بيبدأ…'; }
  const { data, error } = await sb.rpc('start_attempt', {
    p_token: token, p_device: state.device, p_name: name,
    p_ua: (navigator.userAgent || '').slice(0, 300)
  });
  if (error) { console.error(error); return fatal('مش قادر تبدأ', 'حصلت مشكلة وقت بدء الامتحان. جرب تحدّث الصفحة.'); }
  if (!data.ok) {
    if (data.error === 'name_required') {
      if (btn) { btn.disabled = false; btn.textContent = 'ابدأ الامتحان'; }
      return nameError('لازم تكتب اسمك قبل ما تبدأ الامتحان.');
    }
    if (data.error === 'already_taken') return blocked(data.attempt);
    if (data.error === 'closed') return fatal('الامتحان مقفول', 'الامتحان ده مش مفتوح حاليًا.');
    return fatal('مش قادر تبدأ', 'حاول تاني بعد شوية.');
  }
  state.name = name;
  state.attemptId = data.attempt_id;
  state.questions = data.questions || [];
  state.skew = new Date(data.server_now).getTime() - Date.now();
  state.deadline = new Date(data.expires_at).getTime() - state.skew - 25000; // server adds 25s grace
  state.index = 0;
  state.screen = 'exam';
  renderExam();
  startTimer();
  armAntiCheat();
  state.hbId = setInterval(heartbeat, 60000);
}

/* ---------- exam screen ---------- */
function renderExam() {
  const q = state.questions[state.index];
  const total = state.questions.length;
  appEl.innerHTML = `
  <header class="exam-top">
    <div class="top-line">
      <span class="exam-title">${esc(state.exam.title)}</span>
      <span class="timer" id="timer"><span class="dot"></span><b id="clock">--:--</b></span>
    </div>
    <div class="bar"><i id="bar"></i></div>
    <div class="palette" id="palette"></div>
  </header>
  <main class="q-area" id="qarea"></main>
  <footer class="exam-foot">
    <button class="btn ghost" id="prev">السابق</button>
    <span class="foot-count" id="footcount"></span>
    <button class="btn" id="next">التالي</button>
  </footer>`;
  renderPalette();
  renderQuestion();
  document.getElementById('prev').onclick = () => { if (state.index > 0) { flushAnswers(); state.index--; renderQuestion(); updatePalette(); } };
  document.getElementById('next').onclick = () => {
    flushAnswers();
    if (state.index < total - 1) { state.index++; renderQuestion(); updatePalette(); }
    else renderReview();
  };
}

function renderPalette() {
  const pal = document.getElementById('palette');
  if (!pal) return;
  pal.innerHTML = state.questions.map((q, i) => `<button class="pchip" data-i="${i}">${i + 1}</button>`).join('');
  pal.querySelectorAll('[data-i]').forEach(b => b.onclick = () => {
    flushAnswers();
    state.index = Number(b.dataset.i); renderQuestion(); updatePalette();
  });
  updatePalette();
}

function updatePalette() {
  const pal = document.getElementById('palette');
  if (!pal) return;
  const chips = pal.children;
  for (let i = 0; i < chips.length && i < state.questions.length; i++) {
    const q = state.questions[i];
    chips[i].classList.toggle('cur', i === state.index);
    chips[i].classList.toggle('done', isAnswered(q.id));
    chips[i].classList.toggle('flag', state.flags.has(q.id));
  }
  const bar = document.getElementById('bar');
  if (bar) bar.style.width = Math.round(state.questions.filter(q => isAnswered(q.id)).length / (state.questions.length || 1) * 100) + '%';
}

function isAnswered(qid) {
  const v = state.answers[qid];
  return v !== undefined && v !== null && String(v).trim() !== '';
}

function renderQuestion() {
  const q = state.questions[state.index];
  const area = document.getElementById('qarea');
  if (!q) return;
  const foot = document.getElementById('footcount');
  if (foot) foot.textContent = `${state.index + 1} / ${state.questions.length}`;
  let body = '';
  if (q.image_url) body += `<img class="qimg" src="${esc(q.image_url)}" alt="صورة السؤال" >`;
  if (q.pdf_url) body += `<a class="btn ghost sm" href="${esc(q.pdf_url)}" target="_blank" rel="noopener">📄 افتح ملف السؤال (PDF)</a>`;

  if (q.type === 'mcq') {
    const opts = Array.isArray(q.options) ? q.options : [];
    const cur = state.answers[q.id];
    body += opts.map(o => `<button class="choice ${String(cur) === String(o.id) ? 'sel' : ''}" data-opt="${esc(o.id)}">
        <span class="choice-mark">${String(cur) === String(o.id) ? '✓' : ''}</span>
        <span>${esc(o.text)}</span></button>`).join('');
  } else if (q.type === 'tf') {
    const cur = String(state.answers[q.id]);
    body += `<div class="tf-row">
      <button class="choice ${cur === 'true' ? 'sel' : ''}" data-opt="true"><span class="choice-mark">${cur === 'true' ? '✓' : ''}</span><span>صح ✔</span></button>
      <button class="choice ${cur === 'false' ? 'sel' : ''}" data-opt="false"><span class="choice-mark">${cur === 'false' ? '✓' : ''}</span><span>غلط ✘</span></button>
    </div>`;
  } else if (q.type === 'fill') {
    body += `<input class="answer-input" id="fillIn" type="text" placeholder="اكتب الإجابة" value="${esc(state.answers[q.id] ?? '')}">`;
  } else {
    body += `<textarea class="answer-input" id="essayIn" rows="6" placeholder="اكتب إجابتك هنا">${esc(state.answers[q.id] ?? '')}</textarea>`;
  }

  area.innerHTML = `
    <div class="q-head">
      <span class="q-count">سؤال ${state.index + 1} من ${state.questions.length}</span>
      <span class="q-meta">${esc(TYPE[q.type] || '')} · ${esc(q.points)} درجة</span>
    </div>
    <div class="q-prompt">${esc(q.prompt)}</div>
    <div class="q-body">${body}</div>
    <button class="flag-btn ${state.flags.has(q.id) ? 'on' : ''}" id="flagBtn">
      ${state.flags.has(q.id) ? '🚩 متعلّم للمراجعة' : '⚐ علّم للمراجعة'}
    </button>
    <div class="saved" id="saved"></div>`;

  area.querySelectorAll('[data-opt]').forEach(b => b.onclick = () => {
    setAnswer(q.id, b.dataset.opt, true);
    area.querySelectorAll('[data-opt]').forEach(x => {
      const sel = x === b;
      x.classList.toggle('sel', sel);
      const mark = x.querySelector('.choice-mark');
      if (mark) mark.textContent = sel ? '✓' : '';
    });
    updatePalette();
  });
  const fill = document.getElementById('fillIn');
  if (fill) fill.oninput = () => { setAnswer(q.id, fill.value); updatePalette(); };
  const essay = document.getElementById('essayIn');
  if (essay) essay.oninput = () => { setAnswer(q.id, essay.value); updatePalette(); };
  document.getElementById('flagBtn').onclick = () => {
    const fb = document.getElementById('flagBtn');
    if (state.flags.has(q.id)) state.flags.delete(q.id); else state.flags.add(q.id);
    fb.classList.toggle('on', state.flags.has(q.id));
    fb.textContent = state.flags.has(q.id) ? '🚩 متعلّم للمراجعة' : '⚐ علّم للمراجعة';
    updatePalette();
  };
}

let saveTimer = null;
const pendingSaves = new Map();
function setAnswer(qid, value, fast) {
  state.answers[qid] = value;
  pendingSaves.set(qid, value);
  clearTimeout(saveTimer);
  saveTimer = setTimeout(flushAnswers, fast ? 400 : 1500);
}
async function flushAnswers() {
  clearTimeout(saveTimer);
  if (!pendingSaves.size || !state.attemptId || state.finished) return;
  const batch = Object.fromEntries(pendingSaves);
  pendingSaves.clear();
  try {
    const { error } = await sb.rpc('save_answers', {
      p_attempt: state.attemptId, p_device: state.device, p_answers: batch
    });
    const el = document.getElementById('saved');
    if (el && !error) { el.textContent = 'تم حفظ إجابتك ✓'; el.classList.add('show'); setTimeout(() => el.classList.remove('show'), 1600); }
    if (error) { console.warn(error); for (const k in batch) pendingSaves.set(k, batch[k]); saveTimer = setTimeout(flushAnswers, 2500); }
  } catch (e) { console.warn(e); for (const k in batch) pendingSaves.set(k, batch[k]); saveTimer = setTimeout(flushAnswers, 2500); }
}

/* ---------- review ---------- */
function renderReview() {
  state.screen = 'review';
  const missing = state.questions.filter(q => !isAnswered(q.id));
  const unanswered = missing.length;
  const flagged = state.questions.filter(q => state.flags.has(q.id)).length;
  appEl.innerHTML = `
  <header class="exam-top">
    <div class="top-line">
      <span class="exam-title">مراجعة قبل التسليم</span>
      <span class="timer" id="timer"><span class="dot"></span><b id="clock">--:--</b></span>
    </div>
    <div class="bar"><i style="width:${Math.round((state.questions.length - unanswered) / (state.questions.length || 1) * 100)}%"></i></div>
  </header>
  <div class="card">
    <h2>راجع إجاباتك</h2>
    <div class="review-stats">
      <div class="stat"><b>${state.questions.length - unanswered}</b><span>مجاوب</span></div>
      <div class="stat"><b>${unanswered}</b><span>فاضي</span></div>
      <div class="stat"><b>${flagged}</b><span>متعلّم</span></div>
    </div>
    <div class="review-list">
      ${state.questions.map((q, i) => {
        const ok = isAnswered(q.id), fl = state.flags.has(q.id);
        return `<button class="review-row ${ok ? 'ok' : 'miss'}" data-i="${i}">
          <span class="rnum">${i + 1}</span>
          <span class="rtxt">${esc((q.prompt || '').slice(0, 60))}</span>
          <span class="rstate">${fl ? '🚩' : ''} ${ok ? '✓' : '—'}</span></button>`;
      }).join('')}
    </div>
    ${unanswered ? `<div class="notice warn"><b>لازم تجاوب على كل الأسئلة قبل التسليم.</b>
      <div style="margin-top:6px">فاضل ${unanswered} سؤال، دوس على رقمه يوديك عليه:
      <div class="miss-chips">${missing.map(q => `<button class="pchip miss" data-jump="${state.questions.indexOf(q)}">${state.questions.indexOf(q) + 1}</button>`).join('')}</div></div></div>`
    : `<div class="notice ok">جاوبت على كل الأسئلة. جاهز تسلّم؟</div>`}
    <button class="btn block big-btn" id="submit" ${unanswered ? 'disabled' : ''}>${unanswered ? `لسه فاضل ${unanswered} سؤال` : 'تسليم الامتحان'}</button>
    <button class="btn ghost block" id="back" style="margin-top:8px">رجوع للأسئلة</button>
  </div>`;
  document.querySelectorAll('.review-row').forEach(b => b.onclick = () => {
    state.index = Number(b.dataset.i); renderExam();
  });
  document.querySelectorAll('[data-jump]').forEach(b => b.onclick = () => {
    flushAnswers();
    state.index = Number(b.dataset.jump); renderExam();
  });
  document.getElementById('back').onclick = () => { state.index = state.questions.length - 1; renderExam(); };
  document.getElementById('submit').onclick = async () => {
    if (state.questions.some(q => !isAnswered(q.id))) return renderReview();
    if (await ask('متأكد إنك عايز تسلّم؟ مش هتقدر تعدّل بعد كده.')) submit('manual');
  };
  flushAnswers();
}


function ask(msg){return new Promise(res=>{const o=document.createElement('div');o.className='overlay';o.style.zIndex=200;o.style.background='rgba(15,23,42,.6)';o.innerHTML='<div class="box" style="background:#fff;color:#12212e;border-radius:18px;padding:22px;max-width:380px"><p style="color:#12212e;font-weight:700;font-size:16px;line-height:1.8">'+String(msg).replace(/&/g,'&amp;').replace(/</g,'&lt;')+'</p><div style="display:flex;gap:8px"><button class="btn" id="aY" style="flex:1">تأكيد</button><button class="btn ghost" id="aN" style="flex:1">إلغاء</button></div></div>';document.body.appendChild(o);o.querySelector('#aY').onclick=()=>{o.remove();res(true)};o.querySelector('#aN').onclick=()=>{o.remove();res(false)};});}

/* ---------- timer ---------- */
function startTimer() {
  const tick = () => {
    const left = Math.max(0, Math.floor((state.deadline - Date.now()) / 1000));
    const clock = document.getElementById('clock');
    const timer = document.getElementById('timer');
    if (clock) clock.textContent = fmt(left);
    if (timer) { timer.classList.toggle('low', left <= 300); timer.classList.toggle('crit', left <= 60); }
    if (left <= 0 && !state.finished) submit('timeout');
  };
  tick();
  state.timerId = setInterval(tick, 1000);
}
function stopTimer() { if (state.timerId) clearInterval(state.timerId); state.timerId = null; }
async function heartbeat() {
  if (state.finished || !state.attemptId) return;
  const { data } = await sb.rpc('heartbeat', { p_attempt: state.attemptId, p_device: state.device });
  if (data && data.status === 'in_progress' && typeof data.remaining === 'number') {
    const d = Date.now() + (data.remaining - 25) * 1000;
    if (Math.abs(d - state.deadline) > 4000) state.deadline = d; // teacher added time or clock drift
  }
  if (data && data.status && data.status !== 'in_progress' && !state.finished) {
    state.finished = true; disarm(); stopTimer(); blocked({ status: data.status });
  }
}

/* ---------- anti-cheat ---------- */
let blurTimer = null;
function armAntiCheat() {
  if (state.armed) return;
  state.armed = true;
  document.addEventListener('visibilitychange', onVis);
  window.addEventListener('blur', onBlur);
  window.addEventListener('focus', onFocus);
  window.addEventListener('pagehide', onPageHide);
}
function disarm() {
  state.armed = false;
  document.removeEventListener('visibilitychange', onVis);
  window.removeEventListener('blur', onBlur);
  window.removeEventListener('focus', onFocus);
  window.removeEventListener('pagehide', onPageHide);
}
function onVis() { if (document.visibilityState === 'hidden') lock('left_page'); }
function onBlur() { clearTimeout(blurTimer); blurTimer = setTimeout(() => { if (!document.hasFocus()) lock('lost_focus'); }, 1500); }
function onFocus() { clearTimeout(blurTimer); }
function onPageHide() { lock('left_page'); }

async function lock(reason) {
  if (state.finished) return;
  state.finished = true;
  disarm(); stopTimer();
  if (state.hbId) clearInterval(state.hbId);
  await flushAnswers();
  overlay(`
    <div class="big-emoji">🔒</div>
    <h2>الامتحان اتقفل</h2>
    <p>خرجت من صفحة الامتحان، فبيتقفل تلقائيًا ومش هتقدر ترجع تكمّل.</p>
    <p class="muted light">اتسلّمت الإجابات اللي كنت كاتبها لحد اللحظة دي.</p>
    <button class="btn" onclick="location.reload()" style="margin-top:18px">تحديث الصفحة</button>`);
  if (state.attemptId) {
    try { await sb.rpc('report_violation', { p_attempt: state.attemptId, p_device: state.device, p_kind: reason }); }
    catch (e) { console.warn(e); }
  }
}

/* ---------- submit / done ---------- */
async function submit(reason) {
  if (state.finished) return;
  disarm(); stopTimer();
  if (state.hbId) clearInterval(state.hbId);
  await flushAnswers();
  let res = null;
  try {
    const { data } = await sb.rpc('submit_attempt', { p_attempt: state.attemptId, p_device: state.device, p_reason: reason });
    res = data;
  } catch (e) { console.warn(e); }
  if (res && res.ok === false && res.error === 'unanswered') {
    // server refused: something is still blank
    const left = Number(res.count || 0);
    for (const q of state.questions) {
      const v = state.answers[q.id];
      if (v === undefined || v === null || String(v).trim() === '') { state.answers[q.id] = state.answers[q.id]; }
    }
    state.finished = false;
    state.screen = 'review';
    startTimer();
    renderReview();
    const card = appEl.querySelector('.card');
    if (card) {
      const n = document.createElement('div');
      n.className = 'notice err';
      n.textContent = left ? `لازم تجاوب على كل الأسئلة. فاضل ${left} سؤال.` : 'لازم تجاوب على كل الأسئلة قبل التسليم.';
      card.insertBefore(n, card.querySelector('.review-list'));
    }
    armAntiCheat();
    state.hbId = setInterval(heartbeat, 60000);
    return;
  }
  state.finished = true;
  showDone(reason, res);
}

/* ---------- done: funny beat, then the celebration ---------- */
const SQUIRREL = `<svg class="sq" viewBox="0 0 200 220" width="190" height="209" aria-hidden="true">
  <ellipse class="sq-shadow" cx="100" cy="212" rx="48" ry="7" fill="rgba(0,0,0,.35)"/>
  <g class="sq-all">
    <g class="sq-tail"><path d="M70 170 C10 175 0 100 38 70 C60 52 52 20 80 18 C70 40 90 52 82 80 C98 110 90 150 70 170Z" fill="#c2692a"/><path d="M62 160 C28 160 22 108 48 86 C58 76 60 60 72 48 C70 66 80 78 74 96 C84 118 78 146 62 160Z" fill="#e08a45"/></g>
    <g class="sq-legl"><rect x="86" y="170" width="16" height="34" rx="8" fill="#a8551f"/><ellipse cx="92" cy="206" rx="14" ry="6" fill="#7a3b12"/></g>
    <g class="sq-legr"><rect x="112" y="170" width="16" height="34" rx="8" fill="#a8551f"/><ellipse cx="124" cy="206" rx="14" ry="6" fill="#7a3b12"/></g>
    <ellipse cx="108" cy="140" rx="40" ry="48" fill="#c2692a"/>
    <ellipse cx="116" cy="148" rx="24" ry="34" fill="#f4d3a8"/>
    <g class="sq-armr"><rect x="138" y="116" width="14" height="40" rx="7" fill="#a8551f"/><circle cx="147" cy="158" r="8" fill="#7a3b12"/></g>
    <g class="sq-arml"><rect x="66" y="116" width="14" height="40" rx="7" fill="#a8551f"/><circle cx="73" cy="158" r="8" fill="#7a3b12"/></g>
    <g class="sq-head">
      <path d="M78 62 L84 28 L102 54Z" fill="#a8551f"/><path d="M138 62 L132 28 L114 54Z" fill="#a8551f"/>
      <ellipse cx="108" cy="82" rx="38" ry="34" fill="#c2692a"/>
      <ellipse cx="108" cy="94" rx="24" ry="18" fill="#f4d3a8"/>
      <circle cx="94" cy="78" r="7" fill="#fff"/><circle cx="122" cy="78" r="7" fill="#fff"/>
      <circle class="sq-eye" cx="95" cy="79" r="3.6" fill="#1b1209"/><circle class="sq-eye" cx="123" cy="79" r="3.6" fill="#1b1209"/>
      <ellipse cx="108" cy="90" rx="5" ry="3.6" fill="#3a1f0d"/>
      <path d="M96 97 Q108 112 120 97 Q108 104 96 97Z" fill="#7a2410"/>
      <rect x="103" y="98" width="5" height="8" rx="1.5" fill="#fff"/><rect x="109" y="98" width="5" height="8" rx="1.5" fill="#fff"/>
    </g>
  </g>
</svg>`;

const FUNNY = [
  'ثانية واحدة… بنلمّ الورق من الأرض 🤭',
  'الإجابات راحت للمدرس… ربنا يستر 🤲',
  'بنجمع الورق، وبنعدّ تاني، وبنشرب شاي 🍵',
  'استنى بس… بنشوف إجاباتك بتقول إيه 👀',
  'خلصت! دلوقتي الشاي دور المدرس ☕',
  'الورقة طارت من إيدك… ووصلت للمدرس 🏃'
];

function showDone(reason, res) {
  if (reason !== 'manual') return congrats(reason, res);
  overlay(`<div class="done-stage1">
      ${SQUIRREL}
      <p class="funny">${esc(FUNNY[Math.floor(Math.random() * FUNNY.length)])}</p>
      <p class="muted light small">بنجهّز نتيجتك…</p>
    </div>`);
  setTimeout(() => congrats(reason, res), 4500);
}

function congrats(reason, res) {
  const score = res && res.score != null ? res.score : null;
  const max = res && res.max_score != null ? res.max_score : null;
  const showScore = state.exam && state.exam.show_score !== false && score != null;
  const nm = state.name ? ` يا ${esc(state.name)}` : '';
  overlay(`<canvas id="fxConfetti" class="fx-confetti" aria-hidden="true"></canvas>
    <div class="done-wrap">
      <div class="done-badge">🎉</div>
      <h2 class="done-title">مبروك${nm}!</h2>
      <p class="done-sub">تم تسليم الامتحان بنجاح</p>
      ${reason === 'timeout' ? '<div class="notice info done-note">الوقت خلص، فاتسلّم الامتحان تلقائيًا.</div>' : ''}
      ${showScore ? `<div class="score-box pop"><b id="scoreNum">0</b><span>من ${esc(max)}</span></div>`
                : '<p class="muted light done-note">الدرجة هتظهر لك بعد ما المدرس يصحّح.</p>'}
      <div class="done-row">
        <span class="done-chip">✓ اتسلّم</span>
        <span class="done-chip">✓ إجاباتك محفوظة</span>
      </div>
      <p class="muted light small" style="margin-top:14px">تقدر تقفل الصفحة دلوقتي بأمان.</p>
    </div>`);
  if (showScore) countUp(Number(score));
  confetti();
}

function countUp(target) {
  const el = document.getElementById('scoreNum');
  if (!el) return;
  const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (reduce || !isFinite(target)) { el.textContent = String(target); return; }
  const start = performance.now(), dur = 1100;
  const step = (t) => {
    const p = Math.min(1, (t - start) / dur);
    const eased = 1 - Math.pow(1 - p, 3);
    const v = target * eased;
    el.textContent = Number.isInteger(target) ? String(Math.round(v)) : v.toFixed(1);
    if (p < 1) requestAnimationFrame(step); else el.textContent = String(target);
  };
  requestAnimationFrame(step);
}

function confetti() {
  const cv = document.getElementById('fxConfetti');
  if (!cv) return;
  const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (reduce) return;
  const ctx = cv.getContext('2d');
  if (!ctx) return;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const W = cv.clientWidth || window.innerWidth, H = cv.clientHeight || window.innerHeight;
  cv.width = W * dpr; cv.height = H * dpr; ctx.scale(dpr, dpr);
  const colors = ['#14b8a6', '#5eead4', '#fbbf24', '#f472b6', '#60a5fa', '#a3e635', '#ffffff'];
  const parts = [];
  for (let i = 0; i < 90; i++) {
    parts.push({
      x: W * (0.15 + Math.random() * 0.7), y: H * (0.18 + Math.random() * 0.12),
      vx: (Math.random() - 0.5) * 7, vy: -Math.random() * 7 - 2,
      s: 4 + Math.random() * 6, rot: Math.random() * 6.28, vr: (Math.random() - 0.5) * 0.35,
      c: colors[(Math.random() * colors.length) | 0], life: 1
    });
  }
  const t0 = performance.now();
  const frame = (t) => {
    const dt = Math.min(32, t - t0) / 16;
    ctx.clearRect(0, 0, W, H);
    for (const p of parts) {
      p.vy += 0.22 * dt; p.vx *= 0.995;
      p.x += p.vx * dt; p.y += p.vy * dt; p.rot += p.vr * dt;
      if (p.y > H * 0.9) p.life -= 0.03 * dt;
      if (p.life <= 0) continue;
      ctx.save(); ctx.globalAlpha = Math.max(0, p.life);
      ctx.translate(p.x, p.y); ctx.rotate(p.rot); ctx.fillStyle = p.c;
      ctx.fillRect(-p.s / 2, -p.s / 2, p.s, p.s * 0.6); ctx.restore();
    }
    if (t - t0 < 4200) requestAnimationFrame(frame); else ctx.clearRect(0, 0, W, H);
  };
  requestAnimationFrame(frame);
}

function blocked(a) {
  state.finished = true;
  disarm(); stopTimer();
  const map = {
    submitted: 'سلّمت الامتحان قبل كده.',
    locked: 'الامتحان اتقفل لأنك خرجت من الصفحة.',
    auto_submitted: 'الوقت خلص والامتحان اتسلّم تلقائيًا.',
    in_progress: 'الامتحان بدأ قبل كده ومش مسموح تدخل تاني.'
  };
  const msg = map[a && a.status] || 'مش مسموح تدخل الامتحان تاني.';
  const showScore = state.exam && state.exam.show_score !== false && a && a.score != null;
  appEl.innerHTML = `<div class="card center" style="margin-top:10vh">
    <div class="big-emoji">🔒</div>
    <h1>محاولة واحدة بس</h1>
    <p class="muted">${esc(msg)}</p>
    <p class="muted small">كل جهاز بياخد محاولة واحدة، حتى لو غيّرت اسمك.</p>
    ${showScore ? `<div class="score-box"><b>${esc(a.score)}</b><span>من ${esc(a.max_score ?? '')}</span></div>`
                : '<p class="muted">الدرجة بتظهر بعد تصحيح المدرس.</p>'}
  </div>`;
}

boot();
