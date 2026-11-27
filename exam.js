import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import {
  getFirestore, doc, getDoc, setDoc, updateDoc,
  collection, getDocs, query, orderBy, serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const app = initializeApp(window.FIREBASE_CONFIG);
const db = getFirestore(app);

const appEl = document.getElementById('app');
const overlayEl = document.getElementById('overlay');

const params = new URLSearchParams(location.search);
const examId = (params.get('e') || '').trim();

let exam = null;
let questions = [];
let attemptRef = null;
let deviceId = null;
let answers = {};
let deadline = 0;
let timerId = null;
let armed = false;
let locked = false;
let submitted = false;
const saveTimers = {};

/* ---------------- helpers ---------------- */
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

function screenError(title, msg) {
  appEl.innerHTML = `<div class="card" style="text-align:center">
    <h1>${esc(title)}</h1>
    <p class="muted">${esc(msg)}</p>
  </div>`;
}

function showOverlay(html) {
  overlayEl.querySelector('.box').innerHTML = html;
  overlayEl.classList.remove('hidden');
}

/* device fingerprint -> stable hash per device/browser */
function canvasSig() {
  try {
    const c = document.createElement('canvas');
    c.width = 240; c.height = 60;
    const x = c.getContext('2d');
    x.textBaseline = 'top';
    x.font = '16px Arial';
    x.fillStyle = '#0f766e';
    x.fillRect(0, 0, 240, 60);
    x.fillStyle = '#fff';
    x.fillText('exam-device-fp-0123456789', 4, 8);
    x.fillStyle = 'rgba(255,255,255,.5)';
    x.fillText('قياس البصمة', 4, 30);
    return c.toDataURL().slice(-160);
  } catch (e) { return 'n/a'; }
}

function webglSig() {
  try {
    const c = document.createElement('canvas');
    const gl = c.getContext('webgl') || c.getContext('experimental-webgl');
    if (!gl) return 'none';
    const d = gl.getExtension('WEBGL_debug_renderer_info');
    const r = d ? gl.getParameter(d.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
    return String(r).slice(0, 80);
  } catch (e) { return 'n/a'; }
}

async function makeDeviceId() {
  const parts = [
    navigator.userAgent, navigator.language, (navigator.languages || []).join(','),
    screen.width + 'x' + screen.height, screen.colorDepth, window.devicePixelRatio,
    Intl.DateTimeFormat().resolvedOptions().timeZone, navigator.hardwareConcurrency || '',
    navigator.maxTouchPoints || '', navigator.deviceMemory || '', canvasSig(), webglSig()
  ].join('|');
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(parts));
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('').slice(0, 40);
}

function blobUrl(u) {
  if (!u) return '';
  if (!u.startsWith('data:')) return u;
  try {
    const [meta, b64] = u.split(',');
    const mime = (meta.match(/data:([^;]+)/) || [])[1] || 'application/octet-stream';
    const bin = atob(b64);
    const arr = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    return URL.createObjectURL(new Blob([arr], { type: mime }));
  } catch (e) { return ''; }
}

/* ---------------- load ---------------- */
async function loadExam() {
  if (!examId) { screenError('لينك غير صالح', 'اللينك اللي فتحته ناقص. اطلب من مدرسك يبعتلك اللينك كامل.'); return false; }
  try {
    const snap = await getDoc(doc(db, 'exams', examId));
    if (!snap.exists()) { screenError('الامتحان غير موجود', 'ممكن اللينك قديم أو اتشال. كلم مدرسك.'); return false; }
    exam = { id: examId, ...snap.data() };
    const qs = await getDocs(query(collection(db, 'exams', examId, 'questions'), orderBy('position')));
    questions = qs.docs.map(d => ({ id: d.id, ...d.data() }));
    return true;
  } catch (e) {
    console.error(e);
    screenError('مشكلة في الاتصال', 'مش قادرين نحمّل الامتحان دلوقتي. اتأكد من النت وجرب تاني.');
    return false;
  }
}

async function init() {
  if (!await loadExam()) return;
  deviceId = await makeDeviceId();
  attemptRef = doc(db, 'exams', examId, 'attempts', deviceId);

  let existing = null;
  try {
    const snap = await getDoc(attemptRef);
    if (snap.exists()) existing = snap.data();
  } catch (e) { /* rules may block; treat as none */ }

  if (existing) {
    if (existing.status === 'in_progress') {
      // reloaded / came back mid-exam: the exam ends here
      try {
        await updateDoc(attemptRef, { status: 'locked', violation: 'reopened', submittedAt: serverTimestamp() });
      } catch (e) {}
      existing.status = 'locked';
      existing.violation = 'reopened';
    }
    showTaken(existing);
    return;
  }
  renderIntro();
}

function renderIntro() {
  if (!exam.isOpen) {
    screenError('الامتحان مقفول', 'الامتحان ده مش مفتوح حاليًا. كلم مدرسك.');
    return;
  }
  const mins = Number(exam.durationMinutes) || 60;
  appEl.innerHTML = `
  <div class="card">
    <h1>${esc(exam.title || 'امتحان')}</h1>
    ${exam.description ? `<p class="muted" style="white-space:pre-wrap">${esc(exam.description)}</p>` : ''}
    <div class="row" style="margin:14px 0">
      <div class="chip gray">⏱ ${mins} دقيقة</div>
      <div class="chip gray">❓ ${questions.length} سؤال</div>
      <div class="chip gray">🔒 محاولة واحدة</div>
    </div>
    <div class="notice warn">
      <b>اقرا ده كويس قبل ما تبدأ:</b>
      <ul style="margin:8px 0 0;padding-inline-start:20px">
        <li>عندك <b>محاولة واحدة بس</b> على الجهاز ده. لو خرجت مش هتقدر ترجع تاني.</li>
        <li>لو خرجت من الصفحة أو قفلت المتصفح أو فتحت تطبيق تاني، <b>الامتحان بيتقفل فورًا وبيتسلّم لوحده</b>.</li>
        <li>الوقت بيبدأ أول ما تدوس "ابدأ الامتحان" ومش بيتوقف.</li>
        <li>إجاباتك بتتحفظ أول بأول.</li>
      </ul>
    </div>
    <label for="name">اسمك (اكتبه صح عشان المدرس يعرفك)</label>
    <input id="name" type="text" autocomplete="name" placeholder="الاسم بالكامل">
    <div style="margin-top:16px">
      <button id="start" class="btn block">ابدأ الامتحان</button>
    </div>
  </div>`;
  document.getElementById('start').onclick = startExam;
}

async function startExam() {
  const btn = document.getElementById('start');
  btn.disabled = true; btn.textContent = 'بيبدأ…';
  const name = (document.getElementById('name').value || '').trim();
  try {
    await setDoc(attemptRef, {
      studentName: name || 'طالب',
      status: 'in_progress',
      startedAt: serverTimestamp(),
      lastSeen: serverTimestamp(),
      answers: {},
      userAgent: (navigator.userAgent || '').slice(0, 300)
    });
  } catch (e) {
    console.error(e);
    const snap = await getDoc(attemptRef).catch(() => null);
    if (snap && snap.exists()) { showTaken(snap.data()); return; }
    screenError('مش قادر تبدأ', 'حصلت مشكلة وقت بدء الامتحان. جرب تحدّث الصفحة.');
    return;
  }
  const snap = await getDoc(attemptRef);
  const data = snap.data();
  const startedMs = data.startedAt && data.startedAt.toMillis ? data.startedAt.toMillis() : Date.now();
  deadline = startedMs + (Number(exam.durationMinutes) || 60) * 60000;
  renderExam();
  startTimer();
  armAntiCheat();
}

/* ---------------- exam ---------------- */
function renderExam() {
  appEl.innerHTML = `
    <div class="timer" id="timer"><span>⏱ <span class="t" id="clock">--:--</span></span><span id="progressTxt" class="muted" style="color:#cbd5e1"></span></div>
    <div class="progress"><i id="bar"></i></div>
    <div class="card" style="margin-top:10px">
      <h2 style="font-size:16px">${esc(exam.title || 'امتحان')}</h2>
      <p class="muted" style="font-size:13px;margin:0">لو خرجت من الصفحة الامتحان هيتقفل — متعملش reload ومتفتحش تطبيق تاني.</p>
    </div>
    <div id="qlist"></div>
    <div class="card">
      <button id="submitBtn" class="btn block">تسليم الامتحان</button>
      <p class="muted" style="font-size:12px;margin:10px 0 0;text-align:center">بعد التسليم مش هتقدر تعدّل إجاباتك.</p>
    </div>`;
  const list = document.getElementById('qlist');
  questions.forEach((q, i) => list.appendChild(renderQuestion(q, i)));
  document.getElementById('submitBtn').onclick = () => {
    const left = unanswered();
    const msg = left > 0 ? `فاضل ${left} سؤال مش مجاوب عليهم. تسلّم برضه؟` : 'متأكد إنك عايز تسلّم؟';
    if (confirm(msg)) submit('manual');
  };
  updateProgress();
}

function renderQuestion(q, i) {
  const el = document.createElement('div');
  el.className = 'q';
  el.dataset.qid = q.id;
  let body = '';
  const img = q.image ? blobUrl(q.image) : '';
  const pdf = q.pdf ? blobUrl(q.pdf) : '';
  if (img) body += `<img src="${img}" alt="صورة السؤال" loading="lazy">`;
  if (pdf) body += `<p><a class="btn ghost sm" href="${pdf}" target="_blank" rel="noopener">📄 افتح ملف السؤال (PDF)</a></p>`;

  if (q.type === 'mcq') {
    const opts = Array.isArray(q.options) ? q.options : [];
    body += opts.map(o => `<label class="opt" data-val="${esc(o.id)}">
        <input type="radio" name="q_${esc(q.id)}" value="${esc(o.id)}">
        <span>${esc(o.text)}</span></label>`).join('');
  } else if (q.type === 'tf') {
    body += `<label class="opt" data-val="true"><input type="radio" name="q_${esc(q.id)}" value="true"><span>صح ✔</span></label>
             <label class="opt" data-val="false"><input type="radio" name="q_${esc(q.id)}" value="false"><span>غلط ✘</span></label>`;
  } else if (q.type === 'fill') {
    body += `<input type="text" class="fillIn" placeholder="اكتب الإجابة">`;
  } else {
    body += `<textarea class="essayIn" placeholder="اكتب إجابتك"></textarea>`;
  }

  el.innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:center;gap:8px">
      <span class="qnum">سؤال ${i + 1} من ${questions.length}</span>
      <span class="qbadge">${esc(typeLabel(q.type))} · ${esc(q.points)} درجة</span>
    </div>
    <div class="prompt">${esc(q.prompt)}</div>
    ${body}`;

  el.querySelectorAll('input[type=radio]').forEach(r => {
    r.onchange = () => {
      el.querySelectorAll('.opt').forEach(o => o.classList.remove('sel'));
      r.closest('.opt').classList.add('sel');
      saveAnswer(q.id, r.value);
    };
  });
  const fill = el.querySelector('.fillIn');
  if (fill) fill.oninput = () => saveAnswer(q.id, fill.value);
  const essay = el.querySelector('.essayIn');
  if (essay) essay.oninput = () => saveAnswer(q.id, essay.value);
  return el;
}

function typeLabel(t) {
  return { mcq: 'اختيار من متعدد', tf: 'صح وغلط', fill: 'أكمل', essay: 'مقالي' }[t] || t;
}

function saveAnswer(qid, value) {
  answers[qid] = value;
  updateProgress();
  clearTimeout(saveTimers[qid]);
  saveTimers[qid] = setTimeout(async () => {
    try { await updateDoc(attemptRef, { ['answers.' + qid]: value, lastSeen: serverTimestamp() }); }
    catch (e) { console.warn('save failed', e); }
  }, 400);
}

function answeredCount() {
  return questions.filter(q => {
    const v = answers[q.id];
    return v !== undefined && v !== null && String(v).trim() !== '';
  }).length;
}
function unanswered() { return questions.length - answeredCount(); }

function updateProgress() {
  const n = questions.length || 1;
  const pct = Math.round(answeredCount() / n * 100);
  const bar = document.getElementById('bar');
  const txt = document.getElementById('progressTxt');
  if (bar) bar.style.width = pct + '%';
  if (txt) txt.textContent = `جاوبت ${answeredCount()} من ${questions.length}`;
}

/* ---------------- timer ---------------- */
function startTimer() {
  const tick = () => {
    const left = Math.max(0, deadline - Date.now());
    const s = Math.floor(left / 1000);
    const clock = document.getElementById('clock');
    const timer = document.getElementById('timer');
    if (clock) {
      clock.textContent = `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
      if (timer) timer.classList.toggle('low', s < 120);
    }
    if (left <= 0) { submit('timeout'); }
  };
  tick();
  timerId = setInterval(tick, 1000);
}
function stopTimer() { if (timerId) clearInterval(timerId); timerId = null; }

/* ---------------- anti-cheat ---------------- */
let blurTimer = null;

function armAntiCheat() {
  if (armed) return;
  armed = true;
  document.addEventListener('visibilitychange', onVis);
  window.addEventListener('blur', onBlur);
  window.addEventListener('focus', onFocus);
  window.addEventListener('pagehide', onPageHide);
}
function disarm() {
  armed = false;
  document.removeEventListener('visibilitychange', onVis);
  window.removeEventListener('blur', onBlur);
  window.removeEventListener('focus', onFocus);
  window.removeEventListener('pagehide', onPageHide);
}
function onVis() {
  if (document.visibilityState === 'hidden') lock('left_page');
}
function onBlur() {
  clearTimeout(blurTimer);
  blurTimer = setTimeout(() => { if (!document.hasFocus()) lock('lost_focus'); }, 1200);
}
function onFocus() { clearTimeout(blurTimer); }
function onPageHide() { lock('left_page'); }

async function lock(reason) {
  if (locked || submitted) return;
  locked = true;
  disarm();
  stopTimer();
  showOverlay(`
    <div class="big">🔒</div>
    <h2>الامتحان اتقفل</h2>
    <p>خرجت من صفحة الامتحان، فبيتقفل تلقائيًا ومش هتقدر ترجع تكمّل.</p>
    <p class="muted" style="color:#cbd5e1">اتسلّمت الإجابات اللي كنت كاتبها لحد اللحظة دي.</p>
    <p style="margin-top:18px"><button class="btn" onclick="location.reload()">تحديث الصفحة</button></p>`);
  try { await updateDoc(attemptRef, { status: 'locked', violation: reason, submittedAt: serverTimestamp() }); }
  catch (e) { console.warn('lock failed', e); }
}

async function submit(reason) {
  if (submitted || locked) return;
  submitted = true;
  disarm();
  stopTimer();
  // flush pending answer saves
  Object.keys(saveTimers).forEach(k => clearTimeout(saveTimers[k]));
  try {
    const patch = { status: 'submitted', submittedAt: serverTimestamp(), lastSeen: serverTimestamp() };
    Object.keys(answers).forEach(qid => { patch['answers.' + qid] = answers[qid]; });
    await updateDoc(attemptRef, patch);
  } catch (e) { console.warn('submit failed', e); }
  showDone(reason);
}

async function showDone(reason) {
  let data = null;
  try { const s = await getDoc(attemptRef); data = s.data(); } catch (e) {}
  const score = data && data.score != null ? data.score : null;
  const max = data && data.maxScore != null ? data.maxScore : null;
  const showScore = exam && exam.showScore !== false && score != null;
  showOverlay(`
    <div class="big">✅</div>
    <h2>تم تسليم الامتحان</h2>
    ${reason === 'timeout' ? '<p>الوقت خلص، فاتسلّم الامتحان تلقائيًا.</p>' : ''}
    ${showScore ? `<p style="font-size:20px;margin:14px 0"><b>درجتك: ${score} من ${max}</b></p>`
                : '<p class="muted" style="color:#cbd5e1">الدرجة هتظهر لك بعد ما المدرس يصحّح.</p>'}
    <p class="muted" style="color:#cbd5e1;margin-top:16px">متقفلش الصفحة قبل ما تتأكد إن الرسالة دي ظهرت.</p>`);
}

function showTaken(a) {
  const statusTxt = {
    submitted: 'سلّمت الامتحان قبل كده.',
    locked: 'الامتحان اتقفل لأنك خرجت من الصفحة.',
    auto_submitted: 'الوقت خلص والامتحان اتسلّم تلقائيًا.',
    in_progress: 'الامتحان بدأ قبل كده ومش مسموح تدخل تاني.'
  }[a.status] || 'مش مسموح تدخل الامتحان تاني.';
  const showScore = exam && exam.showScore !== false && a.score != null;
  appEl.innerHTML = `<div class="card" style="text-align:center">
      <div style="font-size:44px">🔒</div>
      <h1>محاولة واحدة بس</h1>
      <p class="muted">${esc(statusTxt)}</p>
      <p class="muted">كل جهاز بياخد محاولة واحدة، حتى لو غيّرت اسمك.</p>
      ${showScore ? `<p style="font-size:20px;margin:14px 0"><b>درجتك: ${a.score} من ${a.maxScore}</b></p>`
                  : '<p class="muted">الدرجة بتظهر بعد تصحيح المدرس.</p>'}
    </div>`;
}

init();
