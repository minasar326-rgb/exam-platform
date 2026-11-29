import { PostgrestClient } from './vendor/supabase-rpc.js';

const sb = new PostgrestClient(window.SUPABASE_URL + '/rest/v1', {
  headers: { apikey: window.SUPABASE_ANON_KEY, Authorization: 'Bearer ' + window.SUPABASE_ANON_KEY }
});

const appEl = document.getElementById('app');
const overlayEl = document.getElementById('overlay');
const token = (new URLSearchParams(location.search).get('t') || '').trim();

const state = {
  exam: null, questions: [], index: 0, answers: {}, flags: new Set(),
  attemptId: null, device: null, deadline: 0, skew: 0,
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
    <label for="name">اسمك</label>
    <input id="name" type="text" autocomplete="name" placeholder="اكتب اسمك بالكامل" enterkeyhint="done">
    <button id="start" class="btn block big-btn">ابدأ الامتحان</button>
    <p class="fineprint">بالضغط على «ابدأ» أنت موافق على إن الامتحان بيتقفل لو خرجت من الصفحة.</p>
  </div>`;
  document.getElementById('start').onclick = start;
  document.getElementById('name').addEventListener('keydown', (ev) => { if (ev.key === 'Enter') start(); });
}

async function start() {
  const btn = document.getElementById('start');
  if (btn) { btn.disabled = true; btn.textContent = 'بيبدأ…'; }
  const name = (document.getElementById('name').value || '').trim();
  const { data, error } = await sb.rpc('start_attempt', {
    p_token: token, p_device: state.device, p_name: name || 'طالب',
    p_ua: (navigator.userAgent || '').slice(0, 300)
  });
  if (error) { console.error(error); return fatal('مش قادر تبدأ', 'حصلت مشكلة وقت بدء الامتحان. جرب تحدّث الصفحة.'); }
  if (!data.ok) {
    if (data.error === 'already_taken') return blocked(data.attempt);
    if (data.error === 'closed') return fatal('الامتحان مقفول', 'الامتحان ده مش مفتوح حاليًا.');
    return fatal('مش قادر تبدأ', 'حاول تاني بعد شوية.');
  }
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
  const unanswered = state.questions.filter(q => !isAnswered(q.id)).length;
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
    ${unanswered ? `<div class="notice warn">فاضل ${unanswered} سؤال من غير إجابة.</div>` : ''}
    <button class="btn block big-btn" id="submit">تسليم الامتحان</button>
    <button class="btn ghost block" id="back" style="margin-top:8px">رجوع للأسئلة</button>
  </div>`;
  document.querySelectorAll('.review-row').forEach(b => b.onclick = () => {
    state.index = Number(b.dataset.i); renderExam();
  });
  document.getElementById('back').onclick = () => { state.index = state.questions.length - 1; renderExam(); };
  document.getElementById('submit').onclick = async () => {
    const msg = unanswered ? `فاضل ${unanswered} سؤال مش مجاوب. تسلّم برضه؟` : 'متأكد إنك عايز تسلّم؟ مش هتقدر تعدّل بعد كده.';
    if (await ask(msg)) submit('manual');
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
  state.finished = true;
  let res = null;
  try {
    const { data } = await sb.rpc('submit_attempt', { p_attempt: state.attemptId, p_device: state.device, p_reason: reason });
    res = data;
  } catch (e) { console.warn(e); }
  showDone(reason, res);
}

function showDone(reason, res) {
  const score = res && res.score != null ? res.score : null;
  const max = res && res.max_score != null ? res.max_score : null;
  const showScore = state.exam && state.exam.show_score !== false && score != null;
  overlay(`
    <div class="big-emoji">✅</div>
    <h2>تم تسليم الامتحان</h2>
    ${reason === 'timeout' ? '<p>الوقت خلص، فاتسلّم الامتحان تلقائيًا.</p>' : ''}
    ${showScore ? `<div class="score-box"><b>${score}</b><span>من ${max}</span></div>`
                : '<p class="muted light">الدرجة هتظهر لك بعد ما المدرس يصحّح.</p>'}
    <p class="muted light" style="margin-top:14px">تقدر تقفل الصفحة دلوقتي بأمان.</p>`);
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
