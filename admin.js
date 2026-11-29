import { buildDocx } from "./docx-lite.js?v=10";
import { createClient } from "./vendor/supabase-full.js";
const sb = createClient(window.SUPABASE_URL, window.SUPABASE_ANON_KEY);
const $ = (s) => document.querySelector(s);
const root = $('#root');
const TYPE = { mcq: 'اختيار من متعدد', tf: 'صح / غلط', fill: 'أكمل', essay: 'مقالي' };
const ST = { in_progress: ['جاري', 'amber'], submitted: ['سلّم', 'green'], auto_submitted: ['تسليم تلقائي', 'amber'], locked: ['مقفول (خرج)', 'red'] };
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => Math.random().toString(36).slice(2, 10);
const base = () => location.href.replace(/admin\.html.*$/, '');
const link = (t) => base() + 'exam.html?t=' + t;
const fmt = (d) => d ? new Date(d).toLocaleString('ar-EG', { dateStyle: 'short', timeStyle: 'short' }) : '—';
const toast = (m, bad) => { const t = document.createElement('div'); t.className = 'notice ' + (bad ? 'err' : 'ok'); t.style.cssText = 'position:fixed;top:70px;left:12px;right:12px;z-index:99;max-width:420px;margin:auto'; t.textContent = m; document.body.appendChild(t); setTimeout(() => t.remove(), 3000); };
const copy = async (t) => { try { await navigator.clipboard.writeText(t); toast('تم النسخ ✓'); } catch { toast(t); } };
function token() { const a = new Uint8Array(12); crypto.getRandomValues(a); return Array.from(a, b => b.toString(16).padStart(2, '0')).join(''); }

// ---------- auth ----------
async function init() {
  const { data } = await sb.auth.getSession();
  if (!data.session) return loginView();
  const { data: ok } = await sb.rpc('_is_admin');
  if (!ok) return deniedView(data.session.user.email);
  $('#userbox').classList.remove('hidden'); $('#useremail').textContent = data.session.user.email;
  route();
}
function loginView(msg) {
  $('#userbox').classList.add('hidden');
  root.innerHTML = `<div class="card" style="max-width:420px;margin:30px auto">
    <div class="center"><div class="big-emoji">🔐</div><h1>دخول المدرس</h1><p class="muted">سجّل دخولك لإدارة الامتحانات</p></div>
    ${msg ? `<div class="notice err">${esc(msg)}</div>` : ''}
    <label>البريد الإلكتروني</label><input id="em" type="email" dir="ltr" autocomplete="username" value="${esc(window.APP.adminEmail || '')}">
    <label>كلمة المرور</label><input id="pw" type="password" dir="ltr" autocomplete="current-password">
    <button id="go" class="btn block big-btn">دخول</button>
    <div class="center muted small" style="margin:12px 0 6px">أو</div>
    <button id="goog" class="btn ghost block">الدخول بحساب Google</button>
    <button id="magic" class="btn ghost block" style="margin-top:8px">أرسل لي رابط دخول على الإيميل</button>
  </div>`;
  const go = async () => {
    const { error } = await sb.auth.signInWithPassword({ email: $('#em').value.trim(), password: $('#pw').value });
    if (error) return loginView('بيانات الدخول غير صحيحة');
    location.reload();
  };
  $('#go').onclick = go; $('#pw').onkeydown = (e) => e.key === 'Enter' && go();
  $('#goog').onclick = () => sb.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: location.origin + location.pathname } });
  $('#magic').onclick = async () => {
    const { error } = await sb.auth.signInWithOtp({ email: $('#em').value.trim(), options: { shouldCreateUser: false, emailRedirectTo: location.origin + location.pathname } });
    toast(error ? 'تعذر الإرسال' : 'تم إرسال الرابط، افتح بريدك', !!error);
  };
}
function deniedView(email) {
  root.innerHTML = `<div class="card center" style="max-width:420px;margin:30px auto"><div class="big-emoji">⛔</div><h1>غير مصرح</h1><p class="muted">الحساب ${esc(email)} ليس حساب مدرس.</p><button id="lo" class="btn ghost">خروج</button></div>`;
  $('#lo').onclick = async () => { await sb.auth.signOut(); location.reload(); };
}
$('#logout').onclick = async () => { await sb.auth.signOut(); location.hash = ''; location.reload(); };

// ---------- routing ----------
window.addEventListener('hashchange', () => { if ($('#userbox') && !$('#userbox').classList.contains('hidden')) route(); });
function route() {
  const h = location.hash.replace(/^#\/?/, '').split('/');
  if (h[0] === 'trash') return trashView();
  if (h[0] === 'exam' && h[1]) return h[2] === 'results' ? resultsView(h[1]) : examView(h[1]);
  return listView();
}


async function exportWord(ex, at) {
  if (!at) { const r = await sb.from('attempts').select('*').eq('exam_id', ex.id).order('started_at'); if (r.error) return toast(r.error.message, true); at = r.data; }
  at = at.slice().sort((x, y) => new Date(x.started_at) - new Date(y.started_at));
  const done = at.filter(a => a.status !== 'in_progress');
  const sc = done.filter(a => a.score != null);
  const avg = sc.length ? (sc.reduce((t, a) => t + (+a.score || 0), 0) / sc.length).toFixed(1) : '—';
  const blob = buildDocx({
    title: 'نتائج امتحان: ' + ex.title,
    lines: ['عدد الطلاب: ' + at.length + '   |   سلّموا: ' + done.length + '   |   متوسط الدرجات: ' + avg, 'مدة الامتحان: ' + ex.duration_minutes + ' دقيقة', 'تاريخ التصدير: ' + new Date().toLocaleDateString('ar-EG')],
    headers: ['م', 'اسم الطالب', 'الحالة', 'الدرجة', 'النسبة', 'وقت البدء', 'ملاحظات'],
    widths: [500, 2600, 1500, 1200, 900, 1900, 1900],
    rows: at.map((a, i) => [String(i + 1), a.student_name, (ST[a.status] || [a.status])[0] + (a.needs_manual ? ' (مقالي لم يُصحح)' : ''), a.score == null ? '—' : a.score + ' / ' + a.max_score, a.score != null && +a.max_score ? Math.round(a.score / a.max_score * 100) + '%' : '—', fmt(a.started_at), (a.violation || '') + (a.device_hash.includes('#archived-') ? ' مؤرشفة' : '')])
  });
  const el = document.createElement('a'); el.href = URL.createObjectURL(blob); el.download = 'نتائج-' + ex.title.replace(/[\\/:*?"<>|]/g, '').slice(0, 40) + '.docx'; el.click();
  toast('تم تنزيل ملف الوورد ✓');
}

// ---------- exams list ----------
let curSection = localStorage.getItem('exam_section') || 's1';
async function listView() {
  root.innerHTML = '<div class="card"><p class="muted">جاري التحميل…</p></div>';
  const [{ data: sections }, { data: allExams, error }, { data: att }] = await Promise.all([
    sb.from('sections').select('*').order('id'),
    sb.from('exams').select('*').order('created_at', { ascending: false }),
    sb.from('attempts').select('exam_id,status')
  ]);
  if (error) return root.innerHTML = `<div class="notice err">${esc(error.message)}</div>`;
  const secs = sections && sections.length ? sections : [{ id: 's1', name: 'القسم الأول' }, { id: 's2', name: 'القسم الثاني' }];
  if (!secs.some(s => s.id === curSection)) curSection = secs[0].id;
  const live = (allExams || []).filter(e => !e.deleted_at);
  const trashed = (allExams || []).filter(e => e.deleted_at);
  const exams = live.filter(e => (e.section_id || 's1') === curSection);
  const cnt = {}; (att || []).forEach(a => cnt[a.exam_id] = (cnt[a.exam_id] || 0) + 1);
  const secName = secs.find(s => s.id === curSection)?.name || '';
  root.innerHTML = `<div style="display:flex;justify-content:space-between;align-items:center;margin:6px 0 14px;flex-wrap:wrap;gap:8px">
      <h1 style="margin:0">امتحاناتي</h1><div style="display:flex;gap:8px;flex-wrap:wrap"><button id="trash" class="btn ghost">🗑 المهملات${trashed.length ? ' (' + trashed.length + ')' : ''}</button><button id="bk" class="btn ghost">⬇ نسخة احتياطية</button><button id="new" class="btn">＋ امتحان جديد</button></div></div>
    <div style="display:flex;gap:8px;margin-bottom:14px;flex-wrap:wrap;align-items:center">
      ${secs.map(s => `<button class="btn ${s.id === curSection ? '' : 'ghost'} sm" data-sec="${s.id}" style="border-radius:999px">${esc(s.name)}</button>`).join('')}
      <button id="rensec" class="btn ghost sm" title="إعادة تسمية القسم الحالي">✏️ تسمية القسم</button>
    </div>
    <p class="muted small" style="margin:0 0 10px">امتحانات «${esc(secName)}» منفصلة تماماً عن الأقسام التانية: أسئلتها وروابطها ونتائجها لوحدها.</p>
    ${exams.length ? exams.map(e => `<div class="card" style="margin-bottom:12px">
      <div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap;align-items:center">
        <div><h3 style="margin:0 0 4px">${esc(e.title)}</h3>
        <span class="chip ${e.is_open ? 'green' : 'gray'}">${e.is_open ? 'مفتوح' : 'مغلق'}</span>
        <span class="chip gray">⏱ ${e.duration_minutes} دقيقة</span>
        <span class="chip gray">👥 ${cnt[e.id] || 0} طالب</span></div>
        <div style="display:flex;gap:6px;flex-wrap:wrap">
          <button class="btn sm" data-edit="${e.id}">تعديل / أسئلة</button>
          <button class="btn ghost sm" data-res="${e.id}">النتائج</button>
          <button class="btn ghost sm" data-word="${e.id}">⬇ Word</button>
          <button class="btn ghost sm" data-copy="${e.token}">نسخ رابط الطلاب</button>
          <button class="btn danger sm" data-del="${e.id}">🗑 مسح</button></div></div></div>`).join('')
      : '<div class="card center"><div class="big-emoji">📝</div><p class="muted">لا توجد امتحانات في هذا القسم بعد. اضغط "امتحان جديد".</p></div>'}`;
  $('#trash').onclick = () => location.hash = '#/trash';
  root.querySelectorAll('[data-sec]').forEach(b => b.onclick = () => { curSection = b.dataset.sec; localStorage.setItem('exam_section', curSection); listView(); });
  $('#rensec').onclick = async () => {
    const nn = prompt('اسم القسم الحالي:', secName);
    if (!nn || !nn.trim() || nn.trim() === secName) return;
    const { error: e2 } = await sb.from('sections').update({ name: nn.trim() }).eq('id', curSection);
    if (e2) return toast(e2.message, true);
    toast('تمت إعادة التسمية ✓'); listView();
  };
  $('#bk').onclick = async () => {
    const [q, a2] = await Promise.all([sb.from('questions').select('*'), sb.from('attempts').select('*')]);
    if (q.error || a2.error) return toast('تعذر تجهيز النسخة', true);
    const blob = new Blob([JSON.stringify({ exported_at: new Date().toISOString(), sections: secs, exams: allExams, questions: q.data, attempts: a2.data }, null, 1)], { type: 'application/json' });
    const el = document.createElement('a'); el.href = URL.createObjectURL(blob); el.download = 'exam-backup-' + new Date().toISOString().slice(0, 10) + '.json'; el.click();
    toast('تم تنزيل النسخة الاحتياطية ✓');
  };
  $('#new').onclick = async () => {
    const { data, error } = await sb.from('exams').insert({ title: 'امتحان جديد', token: token(), duration_minutes: 30, section_id: curSection }).select().single();
    if (error) return toast(error.message, true);
    location.hash = '#/exam/' + data.id;
  };
  root.querySelectorAll('[data-edit]').forEach(b => b.onclick = () => location.hash = '#/exam/' + b.dataset.edit);
  root.querySelectorAll('[data-res]').forEach(b => b.onclick = () => location.hash = '#/exam/' + b.dataset.res + '/results');
  root.querySelectorAll('[data-word]').forEach(b => b.onclick = () => exportWord(exams.find(x => x.id === b.dataset.word)));
  root.querySelectorAll('[data-copy]').forEach(b => b.onclick = () => copy(link(b.dataset.copy)));
  root.querySelectorAll('[data-del]').forEach(b => b.onclick = async () => {
    const e = exams.find(x => x.id === b.dataset.del);
    if (!await ask('نقل "' + (e ? e.title : '') + '" للمهملات؟ الأسئلة والنتائج والدرجات كلها تفضل محفوظة، وتقدر ترجعه في أي وقت من صفحة المهملات.')) return;
    const { error } = await sb.from('exams').update({ deleted_at: new Date().toISOString() }).eq('id', b.dataset.del);
    if (error) return toast(error.message, true);
    toast('اتنقل للمهملات ✓'); listView();
  });
}

// ---------- trash ----------
async function trashView() {
  root.innerHTML = '<div class="card"><p class="muted">جاري التحميل…</p></div>';
  const [{ data: allExams }, { data: delQs }] = await Promise.all([
    sb.from('exams').select('*').not('deleted_at', 'is', null).order('deleted_at', { ascending: false }),
    sb.from('questions').select('*').not('deleted_at', 'is', null).order('deleted_at', { ascending: false })
  ]);
  const exams = allExams || [];
  const qs = delQs || [];
  const examTitle = {};
  const { data: allE } = await sb.from('exams').select('id,title');
  (allE || []).forEach(e => examTitle[e.id] = e.title);
  root.innerHTML = `<p><a href="#/exams">→ كل الامتحانات</a></p>
  <div style="display:flex;align-items:center;gap:10px;margin:6px 0 6px"><h1 style="margin:0">المهملات</h1></div>
  <p class="muted small">مفيش حاجة بتتمسح من نفسها أبداً. أي حاجة هنا محفوظة وتقدر ترجعها في أي وقت بضغطة.</p>
  <div class="card"><h2>امتحانات محذوفة (${exams.length})</h2>
    ${exams.length ? exams.map(e => `<div class="review-row" style="margin-bottom:8px"><span class="rnum">🗑</span>
      <div style="flex:1;min-width:0"><div style="font-weight:700">${esc(e.title)}</div><span class="chip gray">اتحذف: ${fmt(e.deleted_at)}</span></div>
      <button class="btn sm" data-re="${e.id}">استرجاع</button></div>`).join('')
      : '<p class="muted">فاضية.</p>'}</div>
  <div class="card"><h2>أسئلة محذوفة (${qs.length})</h2>
    ${qs.length ? qs.map(q => `<div class="review-row" style="margin-bottom:8px"><span class="rnum">🗑</span>
      <div style="flex:1;min-width:0"><div style="font-weight:700;overflow:hidden;text-overflow:ellipsis">${esc(q.prompt || '(بدون نص)')}</div>
      <span class="chip gray">${TYPE[q.type] || q.type}</span> <span class="chip gray">من امتحان: ${esc(examTitle[q.exam_id] || '—')}</span></div>
      <button class="btn sm" data-rq="${q.id}">استرجاع</button></div>`).join('')
      : '<p class="muted">فاضية.</p>'}</div>`;
  root.querySelectorAll('[data-re]').forEach(b => b.onclick = async () => {
    const { error } = await sb.from('exams').update({ deleted_at: null }).eq('id', b.dataset.re);
    if (error) return toast(error.message, true);
    toast('تم الاسترجاع ✓'); trashView();
  });
  root.querySelectorAll('[data-rq]').forEach(b => b.onclick = async () => {
    const { error } = await sb.from('questions').update({ deleted_at: null }).eq('id', b.dataset.rq);
    if (error) return toast(error.message, true);
    toast('تم الاسترجاع ✓'); trashView();
  });
}

// ---------- exam editor ----------
async function examView(id) {
  // keep whatever the teacher typed in the exam form across re-renders
  const prev = $('#t') ? { t: $('#t').value, d: $('#d').value, m: $('#m').value, o: $('#o').value, sq: $('#sq').value, so: $('#so').value, s: $('#s').value } : null;
  root.innerHTML = '<div class="card"><p class="muted">جاري التحميل…</p></div>';
  const { data: ex } = await sb.from('exams').select('*').eq('id', id).single();
  const { data: qs } = await sb.from('questions').select('*').eq('exam_id', id).is('deleted_at', null).order('position');
  if (!ex) return root.innerHTML = '<div class="notice err">الامتحان غير موجود</div>';
  const L = link(ex.token);
  root.innerHTML = `<p><a href="#/exams">→ كل الامتحانات</a></p>
  <div class="card"><h2>بيانات الامتحان</h2>
    <label>العنوان</label><input id="t" type="text" value="${esc(ex.title)}">
    <label>الوصف / التعليمات</label><textarea id="d">${esc(ex.description || '')}</textarea>
    <div class="row"><div><label>المدة (بالدقائق)</label><input id="m" type="number" min="1" max="600" value="${ex.duration_minutes}"></div>
    <div><label>الحالة</label><select id="o"><option value="true" ${ex.is_open ? 'selected' : ''}>مفتوح</option><option value="false" ${!ex.is_open ? 'selected' : ''}>مغلق</option></select></div>
    <div><label>ترتيب الأسئلة</label><select id="sq"><option value="false" ${!ex.shuffle_questions ? 'selected' : ''}>ثابت</option><option value="true" ${ex.shuffle_questions ? 'selected' : ''}>عشوائي لكل طالب</option></select></div>
    <div><label>ترتيب الاختيارات</label><select id="so"><option value="false" ${!ex.shuffle_options ? 'selected' : ''}>ثابت</option><option value="true" ${ex.shuffle_options ? 'selected' : ''}>عشوائي لكل طالب</option></select></div>
    <div><label>إظهار الدرجة للطالب</label><select id="s"><option value="true" ${ex.show_score ? 'selected' : ''}>نعم</option><option value="false" ${!ex.show_score ? 'selected' : ''}>لا</option></select></div></div>
    <div style="margin-top:14px;display:flex;gap:8px;flex-wrap:wrap"><button id="save" class="btn">حفظ</button>
    <button id="res" class="btn ghost">النتائج</button><button id="del" class="btn danger">🗑 نقل للمهملات</button></div></div>
  <div class="card"><h2>رابط الطلاب</h2><p class="muted small">هذا الرابط يفتح الامتحان فقط. كل جهاز يدخل مرة واحدة.</p>
    <input type="text" dir="ltr" readonly value="${esc(L)}" onclick="this.select()"><div style="margin-top:10px"><button id="cp" class="btn">نسخ الرابط</button></div></div>
  <div class="card"><div style="display:flex;justify-content:space-between;align-items:center"><h2 style="margin:0">الأسئلة (${qs.length})</h2><button id="addq" class="btn sm">＋ سؤال</button></div>
    <div id="qlist" style="margin-top:12px">${qs.map((q, i) => `<div class="review-row" style="margin-bottom:8px">
      <span class="rnum">${i + 1}</span><div style="flex:1;min-width:0"><div style="font-weight:700;overflow:hidden;text-overflow:ellipsis">${esc(q.prompt || '(بدون نص)')}</div>
      <span class="chip gray">${TYPE[q.type]}</span> <span class="chip gray">${q.points} درجة</span>${q.image_url ? ' <span class="chip gray">🖼</span>' : ''}${q.pdf_url ? ' <span class="chip gray">📄</span>' : ''}</div>
      <button class="btn ghost sm" data-up="${q.id}">↑</button><button class="btn ghost sm" data-dn="${q.id}">↓</button>
      <button class="btn ghost sm" data-eq="${q.id}">تعديل</button></div>`).join('') || '<p class="muted">لا توجد أسئلة.</p>'}</div></div>`;
  if (prev) { $('#t').value = prev.t; $('#d').value = prev.d; $('#m').value = prev.m; $('#o').value = prev.o; $('#sq').value = prev.sq; $('#so').value = prev.so; $('#s').value = prev.s; }
  $('#cp').onclick = () => copy(L);
  $('#res').onclick = () => location.hash = '#/exam/' + id + '/results';
  $('#save').onclick = async () => {
    const { error } = await sb.from('exams').update({ title: $('#t').value.trim() || 'امتحان', description: $('#d').value, duration_minutes: Math.max(1, +$('#m').value || 30), is_open: $('#o').value === 'true', show_score: $('#s').value === 'true', shuffle_questions: $('#sq').value === 'true', shuffle_options: $('#so').value === 'true' }).eq('id', id);
    toast(error ? error.message : 'تم الحفظ ✓', !!error);
  };
  $('#del').onclick = async () => {
    if (!await ask('نقل "' + ex.title + '" للمهملات؟ الأسئلة والنتائج والدرجات كلها تفضل محفوظة، وتقدر ترجع الامتحان في أي وقت من صفحة المهملات. لينك الطلاب هيقف لحد ما ترجعه.')) return;
    const { error } = await sb.from('exams').update({ deleted_at: new Date().toISOString() }).eq('id', id);
    if (error) return toast(error.message, true);
    toast('اتنقل للمهملات ✓'); location.hash = '#/exams';
  };
  $('#addq').onclick = () => qModal(id, null, qs.length);
  root.querySelectorAll('[data-eq]').forEach(b => b.onclick = () => qModal(id, qs.find(q => q.id === b.dataset.eq), qs.length));
  const move = async (qid, d) => {
    const i = qs.findIndex(q => q.id === qid), j = i + d; if (j < 0 || j >= qs.length) return;
    await sb.from('questions').update({ position: j }).eq('id', qs[i].id);
    await sb.from('questions').update({ position: i }).eq('id', qs[j].id);
    examView(id);
  };
  root.querySelectorAll('[data-up]').forEach(b => b.onclick = () => move(b.dataset.up, -1));
  root.querySelectorAll('[data-dn]').forEach(b => b.onclick = () => move(b.dataset.dn, 1));
}

function qModal(examId, q, count) {
  const m = $('#modal'), box = m.firstElementChild; m.classList.remove('hidden');
  const st = q ? { ...q, options: q.options || [], correct: q.correct } : { type: 'mcq', prompt: '', points: 1, options: [{ id: uid(), text: '' }, { id: uid(), text: '' }, { id: uid(), text: '' }, { id: uid(), text: '' }], correct: null, image_url: null, pdf_url: null };
  const draw = () => {
    let ans = '';
    if (st.type === 'mcq') ans = `<label>الاختيارات (اختر الإجابة الصحيحة)</label>` + st.options.map((o, i) => `<div style="display:flex;gap:8px;align-items:center;margin-bottom:8px">
      <input type="radio" name="cor" ${st.correct === o.id ? 'checked' : ''} data-c="${o.id}" style="width:20px;height:20px">
      <input type="text" data-o="${o.id}" value="${esc(o.text)}" placeholder="اختيار ${i + 1}"><button class="btn ghost sm" data-rm="${o.id}">✕</button></div>`).join('') + '<button id="ao" class="btn ghost sm">＋ اختيار</button>';
    if (st.type === 'tf') ans = `<label>الإجابة الصحيحة</label><select id="tfc"><option value="true" ${st.correct === true ? 'selected' : ''}>صح</option><option value="false" ${st.correct === false ? 'selected' : ''}>غلط</option></select>`;
    if (st.type === 'fill') ans = `<label>الإجابات المقبولة (واحدة في كل سطر)</label><textarea id="fc" placeholder="الإجابة 1&#10;الإجابة 2">${esc(Array.isArray(st.correct) ? st.correct.join('\n') : '')}</textarea><p class="muted small">يتجاهل التصحيح الهمزات والتشكيل والمسافات الزائدة.</p>`;
    if (st.type === 'essay') ans = '<div class="notice info">السؤال المقالي يُصحح يدويًا من صفحة النتائج.</div>';
    box.innerHTML = `<h2>${q ? 'تعديل سؤال' : 'سؤال جديد'}</h2>
      <label>نوع السؤال</label><select id="ty">${Object.entries(TYPE).map(([k, v]) => `<option value="${k}" ${st.type === k ? 'selected' : ''}>${v}</option>`).join('')}</select>
      <label>نص السؤال</label><textarea id="pr">${esc(st.prompt)}</textarea>
      <div class="row"><div><label>الدرجة</label><input id="pt" type="number" min="0" step="0.5" value="${st.points}"></div></div>
      <label>صورة (اختياري)</label>${st.image_url ? `<img src="${esc(st.image_url)}" style="max-width:100%;max-height:160px;border-radius:10px"><br><button id="rmi" class="btn ghost sm">إزالة الصورة</button>` : '<input id="img" type="file" accept="image/*">'}
      <label>ملف PDF (اختياري)</label>${st.pdf_url ? `<a href="${esc(st.pdf_url)}" target="_blank">📄 الملف الحالي</a> <button id="rmp" class="btn ghost sm">إزالة</button>` : '<input id="pdf" type="file" accept="application/pdf">'}
      <div style="margin-top:6px">${ans}</div>
      <div style="display:flex;gap:8px;margin-top:18px;flex-wrap:wrap"><button id="sv" class="btn">حفظ السؤال</button><button id="cx" class="btn ghost">إلغاء</button>${q ? '<button id="dq" class="btn danger">حذف</button>' : ''}</div>`;
    $('#ty').onchange = (e) => { sync(); st.type = e.target.value; st.correct = null; draw(); };
    box.querySelectorAll('[data-rm]').forEach(b => b.onclick = () => { sync(); st.options = st.options.filter(o => o.id !== b.dataset.rm); draw(); });
    if ($('#ao')) $('#ao').onclick = () => { sync(); st.options.push({ id: uid(), text: '' }); draw(); };
    if ($('#rmi')) $('#rmi').onclick = () => { sync(); st.image_url = null; draw(); };
    if ($('#rmp')) $('#rmp').onclick = () => { sync(); st.pdf_url = null; draw(); };
    $('#cx').onclick = () => m.classList.add('hidden');
    if ($('#dq')) $('#dq').onclick = async () => { if (!await ask('نقل السؤال للمهملات؟ تقدر ترجعه في أي وقت.')) return; await sb.from('questions').update({ deleted_at: new Date().toISOString() }).eq('id', q.id); m.classList.add('hidden'); examView(examId); };
    $('#sv').onclick = save;
  };
  function sync() {
    st.prompt = $('#pr').value; st.points = +$('#pt').value || 0;
    box.querySelectorAll('[data-o]').forEach(i => { const o = st.options.find(x => x.id === i.dataset.o); if (o) o.text = i.value; });
    const c = box.querySelector('[data-c]:checked'); if (c) st.correct = c.dataset.c;
  }
  async function upload(file) {
    const ext = (file.name.split('.').pop() || 'bin').toLowerCase().replace(/[^a-z0-9]/g, '');
    const path = `${examId}/${Date.now()}-${uid()}.${ext}`;
    const { error } = await sb.storage.from('exam-assets').upload(path, file, { contentType: file.type });
    if (error) throw error;
    return sb.storage.from('exam-assets').getPublicUrl(path).data.publicUrl;
  }
  async function save() {
    sync();
    const btn = $('#sv'); btn.disabled = true; btn.textContent = 'جاري الحفظ…';
    try {
      if (st.type === 'tf') st.correct = $('#tfc').value === 'true';
      if (st.type === 'fill') st.correct = $('#fc').value.split('\n').map(s => s.trim()).filter(Boolean);
      if (st.type === 'essay') st.correct = null;
      if (st.type === 'mcq') {
        st.options = st.options.filter(o => o.text.trim());
        if (st.options.length < 2) throw new Error('أضف اختيارين على الأقل');
        if (!st.options.some(o => o.id === st.correct)) throw new Error('اختر الإجابة الصحيحة');
      }
      if (!st.prompt.trim() && !st.image_url && !$('#img')?.files[0]) throw new Error('اكتب نص السؤال');
      const f = $('#img')?.files[0]; if (f) st.image_url = await upload(f);
      const p = $('#pdf')?.files[0]; if (p) st.pdf_url = await upload(p);
      const row = { exam_id: examId, type: st.type, prompt: st.prompt.trim(), points: st.points, options: st.type === 'mcq' ? st.options : null, correct: st.correct, image_url: st.image_url || null, pdf_url: st.pdf_url || null };
      const r = q ? await sb.from('questions').update(row).eq('id', q.id) : await sb.from('questions').insert({ ...row, position: count });
      if (r.error) throw r.error;
      m.classList.add('hidden'); examView(examId);
    } catch (e) { toast(e.message || 'تعذر الحفظ', true); btn.disabled = false; btn.textContent = 'حفظ السؤال'; }
  }
  draw();
}

// ---------- results ----------
async function resultsView(id) {
  root.innerHTML = '<div class="card"><p class="muted">جاري التحميل…</p></div>';
  const { data: ex } = await sb.from('exams').select('*').eq('id', id).single();
  const { data: qs } = await sb.from('questions').select('*').eq('exam_id', id).order('position');
  const { data: at } = await sb.from('attempts').select('*').eq('exam_id', id).order('started_at', { ascending: false });
  const done = at.filter(a => a.status !== 'in_progress');
  const avg = done.length ? (done.reduce((s, a) => s + (+a.score || 0), 0) / done.length).toFixed(1) : '—';
  root.innerHTML = `<p><a href="#/exam/${id}">→ ${esc(ex.title)}</a></p>
  <div class="review-stats"><div class="stat"><b>${at.length}</b><span>دخلوا</span></div><div class="stat"><b>${done.length}</b><span>سلّموا</span></div><div class="stat"><b>${avg}</b><span>المتوسط</span></div></div>
  <div style="display:flex;gap:8px;margin-bottom:12px"><button id="csv" class="btn ghost sm">تصدير CSV</button><button id="wd" class="btn sm">⬇ تصدير Word</button><button id="rf" class="btn ghost sm">تحديث</button></div>
  <div class="card" style="padding:0;overflow:auto"><table style="width:100%;border-collapse:collapse;font-size:14px">
    <thead><tr style="background:#f8fafc;text-align:right"><th style="padding:10px">الاسم</th><th>الحالة</th><th>الدرجة</th><th>بدأ</th><th>ملاحظات</th><th></th></tr></thead>
    <tbody>${at.map(a => { const s = ST[a.status] || [a.status, 'gray']; return `<tr style="border-top:1px solid #eef2f6">
      <td style="padding:10px;font-weight:700">${esc(a.student_name)}</td><td><span class="chip ${s[1]}">${s[0]}</span></td>
      <td>${a.score == null ? '—' : a.score + ' / ' + a.max_score}${a.needs_manual ? ' <span class="chip amber">يحتاج تصحيح</span>' : ''}</td>
      <td class="small">${fmt(a.started_at)}</td><td class="small">${esc(a.violation || '')}${a.device_hash.includes('#archived-') ? ' <span class="chip gray">مؤرشفة (أُعطي محاولة جديدة)</span>' : ''}</td>
      <td><button class="btn sm" data-v="${a.id}">عرض</button></td></tr>`; }).join('') || '<tr><td colspan="6" class="muted center" style="padding:20px">لم يدخل أحد بعد</td></tr>'}</tbody></table></div>`;
  $('#rf').onclick = () => resultsView(id);
  $('#wd').onclick = () => exportWord(ex, at);
  $('#csv').onclick = () => {
    const rows = [['الاسم', 'الحالة', 'الدرجة', 'من', 'بدأ', 'سلّم', 'ملاحظات']].concat(at.map(a => [a.student_name, (ST[a.status] || [a.status])[0], a.score ?? '', a.max_score ?? '', a.started_at, a.submitted_at || '', a.violation || '']));
    const csv = '\ufeff' + rows.map(r => r.map(c => '"' + String(c).replace(/"/g, '""') + '"').join(',')).join('\n');
    const u = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a'); a.href = u; a.download = 'results.csv'; a.click();
  };
  root.querySelectorAll('[data-v]').forEach(b => b.onclick = () => attemptModal(at.find(a => a.id === b.dataset.v), qs, ex, id));
}

function ansText(q, v) {
  if (v == null || v === '') return '<span class="muted">لم يجب</span>';
  if (q.type === 'mcq') { const o = (q.options || []).find(o => o.id === v); return esc(o ? o.text : v); }
  if (q.type === 'tf') return v === true || v === 'true' ? 'صح' : 'غلط';
  return esc(v);
}
function corrText(q) {
  if (q.type === 'mcq') { const o = (q.options || []).find(o => o.id === q.correct); return esc(o ? o.text : ''); }
  if (q.type === 'tf') return q.correct ? 'صح' : 'غلط';
  if (q.type === 'fill') return esc((q.correct || []).join(' / '));
  return '';
}
async function attemptModal(a, qs, ex, examId) {
  const m = $('#modal'), box = m.firstElementChild; m.classList.remove('hidden');
  const { data: ev } = await sb.from('attempt_events').select('*').eq('attempt_id', a.id).order('at');
  box.innerHTML = `<h2>${esc(a.student_name)}</h2>
    <p><span class="chip ${(ST[a.status] || [0, 'gray'])[1]}">${(ST[a.status] || [a.status])[0]}</span> <span class="chip gray">الدرجة: ${a.score ?? '—'} / ${a.max_score ?? '—'}</span> ${a.violation ? `<span class="chip red">${esc(a.violation)}</span>` : ''}</p>
    ${qs.map((q, i) => { const g = (a.grading || {})[q.id] || {}; const v = (a.answers || {})[q.id];
      return `<div class="card" style="margin-bottom:10px;padding:14px"><div class="muted small">سؤال ${i + 1} · ${TYPE[q.type]} · ${q.points} درجة</div>
      <p style="font-weight:700;margin:6px 0">${esc(q.prompt)}</p>
      <div><b>إجابة الطالب:</b> <span style="white-space:pre-wrap">${ansText(q, v)}</span></div>
      ${q.type !== 'essay' ? `<div class="small muted">الصحيحة: ${corrText(q)} · ${g.correct ? '✔ صحيح' : '✘ خطأ'}</div>`
        : `<div style="margin-top:8px;display:flex;gap:8px;align-items:center"><input type="number" min="0" max="${q.points}" step="0.5" id="g-${q.id}" value="${g.points ?? ''}" placeholder="الدرجة" style="max-width:110px"><span class="muted small">من ${q.points}</span><button class="btn sm" data-g="${q.id}">حفظ الدرجة</button></div>`}</div>`; }).join('')}
    <div class="small muted" style="margin:8px 0">بدأ: ${fmt(a.started_at)} · سلّم: ${fmt(a.submitted_at)} · أحداث: ${(ev || []).length}${(ev || []).slice(-5).map(e => ` · ${esc(e.kind)}`).join('')}</div>
    <div style="display:flex;gap:8px;flex-wrap:wrap"><button id="rs" class="btn danger sm">السماح بمحاولة جديدة (تتحفظ القديمة)</button>${a.status === 'in_progress' ? '<button id="et" class="btn sm">＋ زوّد 5 دقايق</button>' : ''}<button id="xt" class="btn ghost sm">إغلاق</button></div>`;
  if ($('#et')) $('#et').onclick = async () => { const exp = new Date(new Date(a.expires_at).getTime() + 5 * 60000).toISOString(); const { error } = await sb.from('attempts').update({ expires_at: exp }).eq('id', a.id).eq('status', 'in_progress'); if (error) return toast(error.message, true); a.expires_at = exp; toast('اتزاد 5 دقايق للطالب ✓'); };
  $('#xt').onclick = () => { m.classList.add('hidden'); resultsView(examId); };
  $('#rs').onclick = async () => { if (!await ask('السماح للطالب بمحاولة جديدة؟ المحاولة الحالية بدرجاتها هتفضل محفوظة عندك في النتائج.')) return; const { error } = await sb.from('attempts').update({ device_hash: a.device_hash.split('#archived-')[0] + '#archived-' + a.id }).eq('id', a.id); if (error) return toast(error.message, true); m.classList.add('hidden'); resultsView(examId); };
  box.querySelectorAll('[data-g]').forEach(b => b.onclick = async () => {
    const v = parseFloat($('#g-' + b.dataset.g).value); if (isNaN(v)) return toast('اكتب الدرجة', true);
    const { data, error } = await sb.rpc('grade_essay', { p_attempt: a.id, p_question: b.dataset.g, p_points: v });
    if (error || !data?.ok) return toast('تعذر الحفظ', true);
    a.score = data.score; a.max_score = data.max_score; a.needs_manual = data.needs_manual;
    (a.grading ||= {})[b.dataset.g] = { points: v, graded: true }; toast('تم حفظ الدرجة ✓');
  });
}
$('#modal').addEventListener('click', (e) => { if (e.target.id === 'modal') e.target.classList.add('hidden'); });
init();

function ask(msg){return new Promise(res=>{const o=document.createElement('div');o.className='overlay';o.style.zIndex=200;o.style.background='rgba(15,23,42,.6)';o.innerHTML='<div class="box" style="background:#fff;color:#12212e;border-radius:18px;padding:22px;max-width:380px"><p style="color:#12212e;font-weight:700;font-size:16px;line-height:1.8">'+String(msg).replace(/&/g,'&amp;').replace(/</g,'&lt;')+'</p><div style="display:flex;gap:8px"><button class="btn" id="aY" style="flex:1">تأكيد</button><button class="btn ghost" id="aN" style="flex:1">إلغاء</button></div></div>';document.body.appendChild(o);o.querySelector('#aY').onclick=()=>{o.remove();res(true)};o.querySelector('#aN').onclick=()=>{o.remove();res(false)};});}

// accessibility: link every label/control and name unlabeled controls
(function () {
  let n = 0;
  const fix = () => {
    document.querySelectorAll('label').forEach(l => {
      if (l.htmlFor) return;
      let el = l.nextElementSibling;
      while (el && !/^(INPUT|SELECT|TEXTAREA)$/.test(el.tagName)) { const f = el.querySelector && el.querySelector('input,select,textarea'); if (f) { el = f; break; } el = el.nextElementSibling; }
      if (!el && l.parentElement) el = l.parentElement.querySelector('input,select,textarea');
      if (el) { if (!el.id) el.id = 'f' + (++n); l.htmlFor = el.id; }
    });
    document.querySelectorAll('input,select,textarea').forEach(c => {
      if (c.type === 'hidden' || c.getAttribute('aria-label') || (c.id && document.querySelector('label[for="' + c.id + '"]'))) return;
      c.setAttribute('aria-label', c.placeholder || c.dataset.o && 'اختيار' || c.name || 'حقل');
    });
  };
  new MutationObserver(fix).observe(document.body, { childList: true, subtree: true });
  fix();
})();
