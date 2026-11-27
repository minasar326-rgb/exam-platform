import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import {
  getAuth, onAuthStateChanged, signInWithPopup, GoogleAuthProvider,
  signInWithEmailAndPassword, signOut, setPersistence, browserLocalPersistence
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import {
  getFirestore, doc, getDoc, setDoc, updateDoc, deleteDoc,
  collection, getDocs, query, orderBy, serverTimestamp, getCountFromServer, deleteField
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const app = initializeApp(window.FIREBASE_CONFIG);
const auth = getAuth(app);
const db = getFirestore(app);
setPersistence(auth, browserLocalPersistence).catch(() => {});

const root = document.getElementById('root');
const modal = document.getElementById('modal');
const userbox = document.getElementById('userbox');
const useremail = document.getElementById('useremail');
const ADMIN_EMAIL = (window.APP && window.APP.adminEmail || '').toLowerCase();

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const baseUrl = () => location.origin + location.pathname.replace(/admin\.html$/, '');
const studentLink = (id) => `${baseUrl()}exam.html?e=${id}`;
const fmtDate = (ts) => {
  if (!ts) return '—';
  const d = ts.toDate ? ts.toDate() : new Date(ts);
  return d.toLocaleString('ar-EG', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
};
const STATUS = {
  in_progress: ['جاري', 'amber'],
  submitted: ['تم التسليم', 'green'],
  locked: ['اتقفل (خرج)', 'red'],
  auto_submitted: ['الوقت خلص', 'amber']
};
function randomId(n = 20) {
  const a = 'abcdefghijkmnpqrstuvwxyz23456789';
  const b = new Uint8Array(n); crypto.getRandomValues(b);
  return [...b].map(x => a[x % a.length]).join('');
}
function toast(msg, kind = 'ok') {
  const el = document.createElement('div');
  el.className = 'notice ' + kind;
  el.textContent = msg;
  el.style.position = 'fixed'; el.style.bottom = '16px'; el.style.left = '16px'; el.style.right = '16px';
  el.style.zIndex = 200; el.style.background = kind === 'err' ? '#fef3f2' : '#ecfdf3';
  document.body.appendChild(el);
  setTimeout(() => el.remove(), 3500);
}
function openModal(html) {
  modal.querySelector('.box').innerHTML = html;
  modal.classList.remove('hidden');
}
function closeModal() { modal.classList.add('hidden'); }
modal.onclick = (e) => { if (e.target === modal) closeModal(); };

/* ---------------- auth ---------------- */
function renderLogin(err) {
  userbox.classList.add('hidden');
  root.innerHTML = `<div class="card" style="max-width:440px;margin:32px auto">
    <h1>دخول المدرس</h1>
    <p class="muted">ادخل بحساب جوجل بتاعك.</p>
    <button id="gbtn" class="btn block">الدخول بحساب جوجل</button>
    <div style="text-align:center;margin:14px 0" class="muted">أو بالبريد وكلمة السر</div>
    <label>البريد الإلكتروني</label>
    <input id="em" type="email" value="${esc(ADMIN_EMAIL)}" autocomplete="username">
    <label>كلمة السر</label>
    <input id="pw" type="password" autocomplete="current-password">
    <div style="margin-top:14px"><button id="ebtn" class="btn ghost block">دخول</button></div>
    ${err ? `<div class="notice err">${esc(err)}</div>` : ''}
  </div>`;
  document.getElementById('gbtn').onclick = async () => {
    try { await signInWithPopup(auth, new GoogleAuthProvider()); }
    catch (e) { renderLogin('مش قادر أدخل بجوجل: ' + (e.code || e.message)); }
  };
  document.getElementById('ebtn').onclick = async () => {
    const em = document.getElementById('em').value.trim();
    const pw = document.getElementById('pw').value;
    try { await signInWithEmailAndPassword(auth, em, pw); }
    catch (e) { renderLogin('بيانات الدخول غلط أو الحساب مش متاح.'); }
  };
}

onAuthStateChanged(auth, (user) => {
  if (!user) { renderLogin(); return; }
  if (ADMIN_EMAIL && (user.email || '').toLowerCase() !== ADMIN_EMAIL) {
    renderLogin('الحساب ده مش حساب المدرس (' + (user.email || '') + ').');
    signOut(auth);
    return;
  }
  userbox.classList.remove('hidden');
  useremail.textContent = user.email || '';
  route();
});

document.getElementById('logout').onclick = () => signOut(auth);

/* ---------------- routing ---------------- */
window.addEventListener('hashchange', route);

async function route() {
  if (!auth.currentUser) return;
  const h = location.hash || '#/exams';
  const parts = h.replace(/^#\//, '').split('/');
  try {
    if (parts[0] === 'edit' && parts[1]) return renderEditor(parts[1]);
    if (parts[0] === 'results' && parts[1]) return renderResults(parts[1]);
    if (parts[0] === 'new') return renderNewExam();
    return renderExams();
  } catch (e) {
    console.error(e);
    root.innerHTML = `<div class="card"><div class="notice err">حصل خطأ: ${esc(e.message || e)}</div></div>`;
  }
}

/* ---------------- exams list ---------------- */
async function renderExams() {
  root.innerHTML = `<div class="card"><p class="muted">جاري تحميل الامتحانات…</p></div>`;
  const snap = await getDocs(query(collection(db, 'exams'), orderBy('createdAt', 'desc')));
  const exams = snap.docs.map(d => ({ id: d.id, ...d.data() }));
  let html = `<div style="display:flex;justify-content:space-between;align-items:center;gap:10px;margin:8px 0 4px">
      <h1 style="margin:0">امتحاناتي</h1>
      <a class="btn" href="#/new">+ امتحان جديد</a>
    </div>`;
  html += `<details class="card" style="padding:14px">
      <summary style="cursor:pointer;font-weight:700">إزاي تستخدم المنصة (دليل سريع)</summary>
      <ol style="margin:10px 0 0;padding-inline-start:20px;font-size:14px;line-height:1.9">
        <li>دوس <b>امتحان جديد</b> واكتب العنوان ومدة الامتحان.</li>
        <li>من صفحة <b>الأسئلة</b> ضيف الأسئلة: اختيار من متعدد، صح وغلط، أكمل، أو مقالي. وتقدر ترفق صورة أو ملف PDF لأي سؤال.</li>
        <li>بعد ما تخلص، دوس <b>نسخ لينك الطالب</b> وابعته للطلاب (واتساب أو جروب). اللينك بيفتح الامتحان بس.</li>
        <li>كل طالب بيدخل <b>مرة واحدة بس</b> من جهازه. لو خرج من الصفحة الامتحان بيتقفل وبيتسلّم لوحده.</li>
        <li>من <b>النتائج</b> تشوف مين دخل وإجاباتهم، وتدوس <b>تصحيح تلقائي للكل</b> فتحسب درجات الأسئلة الموضوعية، وتصحح المقالي بإيدك.</li>
      </ol>
    </details>`;
  if (!exams.length) {
    html += `<div class="card empty">لسه مفيش امتحانات. دوس "امتحان جديد" وابدأ.</div>`;
    root.innerHTML = html; return;
  }
  const counts = await Promise.all(exams.map(e =>
    getCountFromServer(collection(db, 'exams', e.id, 'questions')).then(c => c.data().count).catch(() => '?')));
  html += exams.map((e, i) => `
    <div class="card">
      <div style="display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap;align-items:flex-start">
        <div>
          <h2 style="margin:0 0 4px">${esc(e.title || 'بدون عنوان')}</h2>
          <p class="muted" style="margin:0;font-size:13px">
            ${counts[i]} سؤال · ${esc(e.durationMinutes)} دقيقة ·
            <span class="chip ${e.isOpen ? 'green' : 'gray'}">${e.isOpen ? 'مفتوح' : 'مقفول'}</span>
          </p>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          <a class="btn sm" href="#/edit/${e.id}">الأسئلة</a>
          <a class="btn ghost sm" href="#/results/${e.id}">النتائج</a>
        </div>
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:12px">
        <button class="btn ghost sm" data-copy="${e.id}">🔗 نسخ لينك الطالب</button>
        <a class="btn ghost sm" href="exam.html?e=${e.id}" target="_blank" rel="noopener">فتح الامتحان</a>
        <button class="btn ghost sm" data-toggle="${e.id}" data-open="${e.isOpen ? '1' : '0'}">${e.isOpen ? 'قفل الامتحان' : 'فتح الامتحان'}</button>
        <button class="btn danger sm" data-del="${e.id}">حذف</button>
      </div>
    </div>`).join('');
  root.innerHTML = html;

  root.querySelectorAll('[data-copy]').forEach(b => b.onclick = async () => {
    const link = studentLink(b.dataset.copy);
    try { await navigator.clipboard.writeText(link); toast('اتنسخ لينك الطالب ✅'); }
    catch (e) { openModal(`<h3>لينك الطالب</h3><p class="answer-line">${esc(link)}</p><p class="muted">انسخه يدويًا من هنا.</p>`); }
  });
  root.querySelectorAll('[data-toggle]').forEach(b => b.onclick = async () => {
    const open = b.dataset.open === '1';
    await updateDoc(doc(db, 'exams', b.dataset.toggle), { isOpen: !open });
    route();
  });
  root.querySelectorAll('[data-del]').forEach(b => b.onclick = async () => {
    if (!confirm('حذف الامتحان ده وكل أسئلته ونتايجه؟ مش هينفع ترجع.')) return;
    const id = b.dataset.del;
    const qs = await getDocs(collection(db, 'exams', id, 'questions'));
    await Promise.all(qs.docs.map(q => deleteDoc(q.ref)));
    const at = await getDocs(collection(db, 'exams', id, 'attempts'));
    await Promise.all(at.docs.map(a => deleteDoc(a.ref)));
    await deleteDoc(doc(db, 'keys', id)).catch(() => {});
    await deleteDoc(doc(db, 'exams', id));
    toast('اتحذف');
    route();
  });
}

/* ---------------- new exam ---------------- */
function renderNewExam() {
  root.innerHTML = `<div class="card" style="max-width:560px;margin:0 auto">
    <h1>امتحان جديد</h1>
    <label>عنوان الامتحان</label>
    <input id="t" type="text" placeholder="مثال: امتحان رياضيات — الوحدة الأولى">
    <label>وصف قصير (اختياري)</label>
    <textarea id="d" placeholder="تعليمات أو ملاحظات للطلاب"></textarea>
    <div class="row">
      <div><label>مدة الامتحان (دقيقة)</label><input id="m" type="number" value="60" min="1" max="600"></div>
      <div><label>إظهار الدرجة للطالب بعد التصحيح</label>
        <select id="s"><option value="1">نعم</option><option value="0">لا</option></select></div>
    </div>
    <div style="margin-top:16px;display:flex;gap:8px">
      <button id="save" class="btn">إنشاء الامتحان</button>
      <a class="btn ghost" href="#/exams">إلغاء</a>
    </div>
  </div>`;
  document.getElementById('save').onclick = async () => {
    const title = document.getElementById('t').value.trim();
    if (!title) return toast('اكتب عنوان الامتحان', 'err');
    const id = randomId(20);
    await setDoc(doc(db, 'exams', id), {
      title,
      description: document.getElementById('d').value.trim(),
      durationMinutes: Math.max(1, Math.min(600, Number(document.getElementById('m').value) || 60)),
      showScore: document.getElementById('s').value === '1',
      isOpen: true,
      createdAt: serverTimestamp()
    });
    await setDoc(doc(db, 'keys', id), { answers: {} });
    location.hash = '#/edit/' + id;
  };
}

/* ---------------- exam editor ---------------- */
let editorState = { examId: null, questions: [], keys: {}, editing: null, image: null, pdf: null };

async function loadExamBundle(examId) {
  const [exSnap, qSnap, kSnap] = await Promise.all([
    getDoc(doc(db, 'exams', examId)),
    getDocs(query(collection(db, 'exams', examId, 'questions'), orderBy('position'))),
    getDoc(doc(db, 'keys', examId)).catch(() => null)
  ]);
  if (!exSnap.exists()) throw new Error('الامتحان مش موجود');
  return {
    exam: { id: examId, ...exSnap.data() },
    questions: qSnap.docs.map(d => ({ id: d.id, ...d.data() })),
    keys: (kSnap && kSnap.exists() && kSnap.data().answers) || {}
  };
}

async function renderEditor(examId) {
  const { exam, questions, keys } = await loadExamBundle(examId);
  editorState = { examId, questions, keys, editing: null, image: null, pdf: null };
  root.innerHTML = `
    <div class="card">
      <div style="display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap;align-items:center">
        <div>
          <h1 style="margin:0 0 4px">${esc(exam.title)}</h1>
          <p class="muted" style="margin:0;font-size:13px">${esc(exam.durationMinutes)} دقيقة · ${questions.length} سؤال · ${exam.isOpen ? 'مفتوح' : 'مقفول'}</p>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          <button id="copyLink" class="btn sm">🔗 نسخ لينك الطالب</button>
          <a class="btn ghost sm" href="#/results/${examId}">النتائج</a>
          <a class="btn ghost sm" href="#/exams">رجوع</a>
        </div>
      </div>
      <p class="muted" style="margin:12px 0 0;font-size:13px;word-break:break-all">${esc(studentLink(examId))}</p>
    </div>
    <div id="qlist"></div>
    <div id="qform"></div>`;
  document.getElementById('copyLink').onclick = async () => {
    try { await navigator.clipboard.writeText(studentLink(examId)); toast('اتنسخ ✅'); }
    catch (e) { openModal(`<h3>لينك الطالب</h3><p class="answer-line">${esc(studentLink(examId))}</p>`); }
  };
  renderQuestionList();
  renderQuestionForm();
}

function renderQuestionList() {
  const el = document.getElementById('qlist');
  if (!el) return;
  const { questions, keys } = editorState;
  if (!questions.length) { el.innerHTML = `<div class="card empty">لسه مفيش أسئلة. ضيف أول سؤال من تحت.</div>`; return; }
  el.innerHTML = questions.map((q, i) => `
    <div class="card" style="padding:14px">
      <div style="display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap">
        <div style="flex:1 1 260px">
          <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
            <span class="qnum">سؤال ${i + 1}</span>
            <span class="qbadge">${esc(typeLabel(q.type))}</span>
            <span class="qbadge">${esc(q.points)} درجة</span>
            ${q.image ? '<span class="qbadge">🖼 صورة</span>' : ''}
            ${q.pdf ? '<span class="qbadge">📄 PDF</span>' : ''}
          </div>
          <div style="margin-top:6px;white-space:pre-wrap">${esc((q.prompt || '').slice(0, 220))}</div>
          <div class="muted" style="font-size:12px;margin-top:6px">الإجابة الصحيحة: ${esc(answerPreview(q, keys[q.id]))}</div>
        </div>
        <div style="display:flex;gap:6px;align-items:flex-start">
          <button class="btn ghost sm" data-up="${q.id}">▲</button>
          <button class="btn ghost sm" data-down="${q.id}">▼</button>
          <button class="btn ghost sm" data-edit="${q.id}">تعديل</button>
          <button class="btn danger sm" data-qdel="${q.id}">حذف</button>
        </div>
      </div>
    </div>`).join('');

  el.querySelectorAll('[data-edit]').forEach(b => b.onclick = () => {
    const q = editorState.questions.find(x => x.id === b.dataset.edit);
    editorState.editing = q.id;
    editorState.image = q.image || null;
    editorState.pdf = q.pdf || null;
    renderQuestionForm();
    document.getElementById('qform').scrollIntoView({ behavior: 'smooth' });
  });
  el.querySelectorAll('[data-qdel]').forEach(b => b.onclick = async () => {
    if (!confirm('حذف السؤال؟')) return;
    const qid = b.dataset.qdel;
    await deleteDoc(doc(db, 'exams', editorState.examId, 'questions', qid));
    await updateDoc(doc(db, 'keys', editorState.examId), { ['answers.' + qid]: deleteField() }).catch(() => {});
    await refreshEditor();
  });
  el.querySelectorAll('[data-up]').forEach(b => b.onclick = () => move(b.dataset.up, -1));
  el.querySelectorAll('[data-down]').forEach(b => b.onclick = () => move(b.dataset.down, 1));
}

async function move(qid, dir) {
  const qs = editorState.questions.slice();
  const i = qs.findIndex(q => q.id === qid);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= qs.length) return;
  const a = qs[i], b = qs[j];
  await Promise.all([
    updateDoc(doc(db, 'exams', editorState.examId, 'questions', a.id), { position: b.position ?? j }),
    updateDoc(doc(db, 'exams', editorState.examId, 'questions', b.id), { position: a.position ?? i })
  ]);
  await refreshEditor();
}

async function refreshEditor() {
  const { questions, keys } = await loadExamBundle(editorState.examId);
  editorState.questions = questions;
  editorState.keys = keys;
  renderQuestionList();
}

function typeLabel(t) {
  return { mcq: 'اختيار من متعدد', tf: 'صح وغلط', fill: 'أكمل', essay: 'مقالي' }[t] || t;
}
function answerPreview(q, correct) {
  if (q.type === 'essay') return 'تصحيح يدوي';
  if (q.type === 'tf') return (correct === true || correct === 'true') ? 'صح' : 'غلط';
  if (q.type === 'mcq') {
    const o = (q.options || []).find(x => x.id === correct);
    return o ? o.text : (correct || '—');
  }
  if (q.type === 'fill') return Array.isArray(correct) ? correct.join(' / ') : (correct || '—');
  return '—';
}

function renderQuestionForm() {
  const el = document.getElementById('qform');
  if (!el) return;
  const editing = editorState.editing;
  const q = editing ? editorState.questions.find(x => x.id === editing) : null;
  const correct = editing ? editorState.keys[editing] : null;
  el.innerHTML = `
    <div class="card">
      <h2>${editing ? 'تعديل سؤال' : 'إضافة سؤال جديد'}</h2>
      <div class="row">
        <div><label>نوع السؤال</label>
          <select id="qtype">
            <option value="mcq">اختيار من متعدد</option>
            <option value="tf">صح وغلط</option>
            <option value="fill">أكمل (إجابة قصيرة)</option>
            <option value="essay">مقالي</option>
          </select></div>
        <div><label>الدرجة</label><input id="qpoints" type="number" min="0" step="0.5" value="${esc(q ? q.points : 1)}"></div>
      </div>
      <label>نص السؤال</label>
      <textarea id="qprompt" placeholder="اكتب السؤال هنا">${esc(q ? q.prompt : '')}</textarea>

      <div id="typeFields"></div>

      <div class="row" style="margin-top:12px">
        <div>
          <label>صورة للسؤال (اختياري)</label>
          <input id="qimage" type="file" accept="image/*">
          <div id="imgPrev" class="muted" style="font-size:12px;margin-top:4px">${editorState.image ? 'صورة مرفوعة ✅' : 'مفيش صورة'}</div>
        </div>
        <div>
          <label>ملف PDF للسؤال (اختياري)</label>
          <input id="qpdf" type="file" accept="application/pdf">
          <div id="pdfPrev" class="muted" style="font-size:12px;margin-top:4px">${editorState.pdf ? 'ملف PDF مرفوع ✅' : 'مفيش ملف'}</div>
        </div>
      </div>

      <div style="display:flex;gap:8px;margin-top:16px;flex-wrap:wrap">
        <button id="qsave" class="btn">${editing ? 'حفظ التعديل' : 'إضافة السؤال'}</button>
        ${editing ? '<button id="qcancel" class="btn ghost">إلغاء</button>' : ''}
      </div>
    </div>`;

  const typeSel = document.getElementById('qtype');
  typeSel.value = q ? q.type : 'mcq';
  typeSel.onchange = () => renderTypeFields(typeSel.value, q, correct);
  renderTypeFields(typeSel.value, q, correct);

  document.getElementById('qimage').onchange = async (e) => {
    const f = e.target.files[0]; if (!f) return;
    try {
      const dataUrl = await compressImage(f);
      if (dataUrl.length > 900000) { toast('الصورة كبيرة جدًا بعد الضغط. جرب صورة أصغر.', 'err'); return; }
      editorState.image = dataUrl;
      document.getElementById('imgPrev').textContent = 'صورة مرفوعة ✅';
    } catch (err) { toast('مش قادر أقرا الصورة', 'err'); }
  };
  document.getElementById('qpdf').onchange = async (e) => {
    const f = e.target.files[0]; if (!f) return;
    if (f.size > 700000) { toast('ملف PDF أكبر من 700 كيلوبايت. اضغطه أو قسّمه.', 'err'); return; }
    const dataUrl = await readAsDataURL(f);
    editorState.pdf = dataUrl;
    document.getElementById('pdfPrev').textContent = 'ملف PDF مرفوع ✅';
  };

  document.getElementById('qsave').onclick = saveQuestion;
  const cancel = document.getElementById('qcancel');
  if (cancel) cancel.onclick = () => { editorState.editing = null; editorState.image = null; editorState.pdf = null; renderQuestionForm(); };
}

function renderTypeFields(type, q, correct) {
  const box = document.getElementById('typeFields');
  if (type === 'mcq') {
    const opts = (q && Array.isArray(q.options) && q.options.length) ? q.options : [{ id: 'a', text: '' }, { id: 'b', text: '' }, { id: 'c', text: '' }, { id: 'd', text: '' }];
    box.innerHTML = `<label>الاختيارات</label>
      <div id="opts">${opts.map((o) => `
        <div style="display:flex;gap:8px;align-items:center;margin-bottom:6px">
          <span class="qbadge">${esc(o.id)}</span>
          <input type="text" class="optIn" data-id="${esc(o.id)}" value="${esc(o.text)}" placeholder="نص الاختيار">
        </div>`).join('')}</div>
      <button id="addOpt" class="btn ghost sm" type="button">+ اختيار</button>
      <label>الإجابة الصحيحة</label>
      <select id="qcorrect">${opts.map(o => `<option value="${esc(o.id)}" ${correct === o.id ? 'selected' : ''}>${esc(o.id)} — ${esc(o.text || '')}</option>`).join('')}</select>`;
    document.getElementById('addOpt').onclick = () => {
      const letters = 'abcdefghij';
      const current = [...box.querySelectorAll('.optIn')].map(i => i.dataset.id);
      const next = letters[current.length] || ('o' + current.length);
      const wrap = document.getElementById('opts');
      const div = document.createElement('div');
      div.style.cssText = 'display:flex;gap:8px;align-items:center;margin-bottom:6px';
      div.innerHTML = `<span class="qbadge">${next}</span><input type="text" class="optIn" data-id="${next}" placeholder="نص الاختيار">`;
      wrap.appendChild(div);
      const sel = document.getElementById('qcorrect');
      const opt = document.createElement('option'); opt.value = next; opt.textContent = next;
      sel.appendChild(opt);
    };
  } else if (type === 'tf') {
    box.innerHTML = `<label>الإجابة الصحيحة</label>
      <select id="qcorrect">
        <option value="true" ${correct === true || correct === 'true' ? 'selected' : ''}>صح</option>
        <option value="false" ${correct === false || correct === 'false' ? 'selected' : ''}>غلط</option>
      </select>`;
  } else if (type === 'fill') {
    const v = Array.isArray(correct) ? correct.join(' , ') : (correct || '');
    box.innerHTML = `<label>الإجابات المقبولة (افصل بينها بفاصلة ,)</label>
      <input id="qcorrect" type="text" value="${esc(v)}" placeholder="مثال: القاهرة , القاهره">`;
  } else {
    box.innerHTML = `<div class="notice info">السؤال المقالي بيتصحح يدويًا من صفحة النتائج.</div>`;
  }
}

async function saveQuestion() {
  const { examId } = editorState;
  const type = document.getElementById('qtype').value;
  const prompt = document.getElementById('qprompt').value.trim();
  const points = Math.max(0, Number(document.getElementById('qpoints').value) || 0);
  if (!prompt) return toast('اكتب نص السؤال', 'err');

  let options = null, correct = null;
  if (type === 'mcq') {
    const opts = [...document.querySelectorAll('.optIn')].map(i => ({ id: i.dataset.id, text: i.value.trim() })).filter(o => o.text);
    if (opts.length < 2) return toast('لازم اختيارين على الأقل', 'err');
    options = opts;
    const sel = document.getElementById('qcorrect');
    correct = sel.value;
    if (!opts.find(o => o.id === correct)) correct = opts[0].id;
  } else if (type === 'tf') {
    correct = document.getElementById('qcorrect').value === 'true';
  } else if (type === 'fill') {
    const raw = document.getElementById('qcorrect').value;
    correct = raw.split(',').map(s => s.trim()).filter(Boolean);
    if (!correct.length) return toast('اكتب الإجابة الصحيحة', 'err');
  }

  const data = {
    type, prompt, points,
    options: options || null,
    image: editorState.image || null,
    pdf: editorState.pdf || null
  };

  try {
    if (editorState.editing) {
      const qid = editorState.editing;
      await updateDoc(doc(db, 'exams', examId, 'questions', qid), data);
      if (type === 'essay') {
        await updateDoc(doc(db, 'keys', examId), { ['answers.' + qid]: deleteField() }).catch(() => {});
      } else {
        await updateDoc(doc(db, 'keys', examId), { ['answers.' + qid]: correct });
      }
      editorState.editing = null;
    } else {
      const qref = doc(collection(db, 'exams', examId, 'questions'));
      const maxPos = editorState.questions.reduce((m, q) => Math.max(m, Number(q.position) || 0), 0);
      await setDoc(qref, { ...data, position: maxPos + 1, createdAt: serverTimestamp() });
      if (type !== 'essay') {
        try { await updateDoc(doc(db, 'keys', examId), { ['answers.' + qref.id]: correct }); }
        catch (e) { await setDoc(doc(db, 'keys', examId), { answers: { [qref.id]: correct } }); }
      }
    }
    editorState.image = null; editorState.pdf = null;
    await refreshEditor();
    renderQuestionForm();
    toast('اتحفظ ✅');
  } catch (e) {
    console.error(e);
    toast('مش قادر أحفظ: ' + (e.code || e.message), 'err');
  }
}

function compressImage(file, maxW = 1400, quality = 0.72) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      let w = img.width, h = img.height;
      if (w > maxW) { h = Math.round(h * maxW / w); w = maxW; }
      const c = document.createElement('canvas');
      c.width = w; c.height = h;
      c.getContext('2d').drawImage(img, 0, 0, w, h);
      URL.revokeObjectURL(url);
      resolve(c.toDataURL('image/jpeg', quality));
    };
    img.onerror = reject;
    img.src = url;
  });
}
function readAsDataURL(file) {
  return new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(r.result);
    r.onerror = rej;
    r.readAsDataURL(file);
  });
}

/* ---------------- results ---------------- */
function norm(t) {
  return String(t ?? '')
    .toLowerCase()
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/[ى]/g, 'ي')
    .replace(/[ة]/g, 'ه')
    .replace(/[\u064B-\u0652\u0670\u0640]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function gradeOne(questions, keys, answers, existingGrading) {
  let score = 0, max = 0, needsManual = false;
  const grading = {};
  for (const q of questions) {
    max += Number(q.points) || 0;
    const a = answers ? answers[q.id] : undefined;
    if (q.type === 'essay') {
      needsManual = true;
      const prev = existingGrading && existingGrading[q.id];
      const pts = prev && prev.points != null ? Number(prev.points) : null;
      grading[q.id] = { auto: false, points: pts };
      if (pts != null) score += pts;
      continue;
    }
    const c = keys[q.id];
    let ok = false;
    if (a !== undefined && a !== null && String(a).trim() !== '' && c !== undefined && c !== null) {
      if (q.type === 'mcq') ok = String(a) === String(c);
      else if (q.type === 'tf') ok = String(a) === String(c);
      else if (q.type === 'fill') {
        const accepted = Array.isArray(c) ? c : [c];
        ok = accepted.some(x => norm(x) === norm(a));
      }
    }
    if (ok) score += Number(q.points) || 0;
    grading[q.id] = { auto: true, correct: ok, points: ok ? (Number(q.points) || 0) : 0 };
  }
  return { score, max, needsManual, grading };
}

async function renderResults(examId) {
  root.innerHTML = `<div class="card"><p class="muted">جاري تحميل النتائج…</p></div>`;
  const { exam, questions, keys } = await loadExamBundle(examId);
  const aSnap = await getDocs(collection(db, 'exams', examId, 'attempts'));
  const attempts = aSnap.docs.map(d => ({ id: d.id, ...d.data() }))
    .sort((x, y) => (x.startedAt?.toMillis?.() || 0) - (y.startedAt?.toMillis?.() || 0));

  root.innerHTML = `
    <div class="card">
      <div style="display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap;align-items:center">
        <div><h1 style="margin:0 0 4px">نتائج: ${esc(exam.title)}</h1>
          <p class="muted" style="margin:0;font-size:13px">${attempts.length} محاولة · ${questions.length} سؤال</p></div>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          <button id="gradeAll" class="btn sm">تصحيح تلقائي للكل</button>
          <button id="refresh" class="btn ghost sm">تحديث</button>
          <a class="btn ghost sm" href="#/exams">رجوع</a>
        </div>
      </div>
    </div>
    <div class="card">
      ${attempts.length ? `<div class="tblwrap"><table>
        <thead><tr><th>الطالب</th><th>الحالة</th><th>بدأ</th><th>سلّم</th><th>الدرجة</th><th>ملاحظة</th><th></th></tr></thead>
        <tbody>${attempts.map(a => {
          const st = STATUS[a.status] || [a.status, 'gray'];
          return `<tr>
            <td>${esc(a.studentName || '—')}</td>
            <td><span class="chip ${st[1]}">${esc(st[0])}</span></td>
            <td>${fmtDate(a.startedAt)}</td>
            <td>${fmtDate(a.submittedAt)}</td>
            <td>${a.score != null ? esc(a.score) + ' / ' + esc(a.maxScore ?? '') : '—'}</td>
            <td>${a.violation ? esc(violationLabel(a.violation)) : ''}${a.needsManual ? ' <span class="chip amber">مقالي</span>' : ''}</td>
            <td><button class="btn ghost sm" data-view="${a.id}">عرض</button></td>
          </tr>`;
        }).join('')}</tbody></table></div>`
        : '<div class="empty">لسه محدش دخل الامتحان ده.</div>'}
    </div>`;

  document.getElementById('refresh').onclick = () => renderResults(examId);
  document.getElementById('gradeAll').onclick = async () => {
    const btn = document.getElementById('gradeAll');
    btn.disabled = true; btn.textContent = 'بيصحح…';
    for (const a of attempts) {
      const g = gradeOne(questions, keys, a.answers || {}, a.grading || {});
      await updateDoc(doc(db, 'exams', examId, 'attempts', a.id), {
        score: g.score, maxScore: g.max, needsManual: g.needsManual, grading: g.grading
      }).catch(e => console.warn(e));
    }
    toast('اتصحح ✅');
    renderResults(examId);
  };
  root.querySelectorAll('[data-view]').forEach(b => b.onclick = () => showAttempt(examId, attempts.find(a => a.id === b.dataset.view), questions, keys));
}

function violationLabel(v) {
  return {
    left_page: 'خرج من الصفحة',
    lost_focus: 'فقد التركيز',
    reopened: 'رجّع الصفحة',
    timeout: 'انتهى الوقت',
    expired: 'انتهى الوقت'
  }[v] || v;
}

function showAttempt(examId, a, questions, keys) {
  if (!a) return;
  const grading = a.grading || {};
  const rows = questions.map((q, i) => {
    const ans = a.answers ? a.answers[q.id] : undefined;
    const g = grading[q.id] || {};
    const correctTxt = answerPreview(q, keys[q.id]);
    let ansTxt = (ans === undefined || ans === null || String(ans).trim() === '') ? '(مفيش إجابة)' : String(ans);
    if (q.type === 'mcq') {
      const o = (q.options || []).find(x => x.id === ans);
      if (o) ansTxt = o.text;
    } else if (q.type === 'tf') {
      ansTxt = String(ans) === 'true' ? 'صح' : (String(ans) === 'false' ? 'غلط' : '(مفيش إجابة)');
    }
    const mark = q.type === 'essay' ? '<span class="chip gray">يدوي</span>'
      : (g.correct ? '<span class="chip green">صح</span>' : '<span class="chip red">غلط</span>');
    const essayInput = q.type === 'essay'
      ? `<div style="margin-top:8px;display:flex;gap:8px;align-items:center">
           <input type="number" min="0" max="${esc(q.points)}" step="0.5" value="${g.points != null ? esc(g.points) : ''}" style="max-width:110px" data-essay="${q.id}">
           <button class="btn sm" data-save-essay="${q.id}">حفظ الدرجة</button>
           <span class="muted" style="font-size:12px">من ${esc(q.points)}</span>
         </div>` : '';
    return `<div class="q">
        <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
          <span class="qnum">سؤال ${i + 1}</span>${mark}
          <span class="qbadge">${esc(q.points)} درجة</span>
        </div>
        <div class="prompt">${esc(q.prompt)}</div>
        <div class="answer-line"><b>إجابة الطالب:</b> ${esc(ansTxt)}</div>
        ${q.type !== 'essay' ? `<div class="muted" style="font-size:13px">الإجابة الصحيحة: ${esc(correctTxt)}</div>` : ''}
        ${essayInput}
      </div>`;
  }).join('');

  openModal(`
    <div style="display:flex;justify-content:space-between;gap:10px;align-items:center;margin-bottom:10px">
      <div><h3 style="margin:0">${esc(a.studentName || 'طالب')}</h3>
        <p class="muted" style="margin:0;font-size:13px">${esc((STATUS[a.status] || [a.status])[0])} · بدأ ${fmtDate(a.startedAt)} · سلّم ${fmtDate(a.submittedAt)}</p></div>
      <button class="btn ghost sm" onclick="document.getElementById('modal').classList.add('hidden')">إغلاق</button>
    </div>
    <p style="font-size:16px"><b>الدرجة: ${a.score != null ? esc(a.score) : '—'} من ${esc(a.maxScore ?? '—')}</b></p>
    ${a.violation ? `<div class="notice err">الامتحان اتقفل بسبب: ${esc(violationLabel(a.violation))}</div>` : ''}
    ${rows}`);

  modal.querySelectorAll('[data-save-essay]').forEach(btn => btn.onclick = async () => {
    const qid = btn.dataset.saveEssay;
    const input = modal.querySelector(`[data-essay="${qid}"]`);
    const pts = Number(input.value);
    if (isNaN(pts)) return toast('اكتب درجة صحيحة', 'err');
    const q = questions.find(x => x.id === qid);
    const clamped = Math.max(0, Math.min(Number(q.points) || 0, pts));
    const newGrading = { ...grading, [qid]: { auto: false, points: clamped } };
    let score = 0, needsManual = false;
    for (const qq of questions) {
      const g = newGrading[qq.id];
      if (qq.type === 'essay') { if (!g || g.points == null) needsManual = true; }
      score += Number(g && g.points) || 0;
    }
    await updateDoc(doc(db, 'exams', examId, 'attempts', a.id), {
      grading: newGrading, score, needsManual
    });
    a.grading = newGrading; a.score = score; a.needsManual = needsManual;
    toast('اتحفظت الدرجة ✅');
    showAttempt(examId, a, questions, keys);
  });
}
