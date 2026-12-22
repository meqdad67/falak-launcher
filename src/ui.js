const $ = id => document.getElementById(id), call = falak.call, $$ = s => document.querySelectorAll(s);
let hz = false, all = [], type = 'release', sel = { version: '', name: '' }, kind = 'mod';
const el = (tag, className = '', textContent = '') => Object.assign(document.createElement(tag), { className, textContent });
const log = m => {
  const L = $('log'), end = L.scrollTop + L.clientHeight >= L.scrollHeight - 30; L.textContent = (L.textContent + m + '\n').slice(-60000); if (end) L.scrollTop = L.scrollHeight; $('status').textContent = m;
  const p = /(\d+)\/(\d+)$/.exec(m); if (p) { $('prog').max = +p[2]; $('prog').value = +p[1]; }
};
falak.onLog(log);
async function run(btn, f) { if (btn) btn.disabled = true; try { await f(); } catch (e) { log('خطأ: ' + e.message); } finally { if (btn) btn.disabled = false; } }
const old = () => !!all.find(v => v.id === sel.version)?.type.startsWith('old_');
const opts = () => ({ version: sel.version, name: sel.name, loader: old() ? 'vanilla' : sel.loader || $('loader').value,
  ram: sel.ram || $('ram').value });
function paint() {
  $('title').textContent = sel.name === sel.version ? 'Minecraft ' + sel.version : sel.name;
  $('loader').disabled = !!sel.loader;
  $('sub').textContent = `${sel.version} · ${opts().loader} · ${opts().ram} GB`; $('ramv').textContent = $('ram').value + ' GB';
}
async function backdrop() {
  const name = sel.name; drawScene($('scene'), sel.version); $('bg').hidden = true;
  const url = await call('shot', { name });
  if (url && name === sel.name) { $('bg').src = url; $('bg').hidden = false; }
}
function pick(version, name = version, loader, ram) { sel = { version, name, loader, ram }; localStorage.setItem('sel', JSON.stringify(sel)); paint(); run(null, backdrop); }
const javaTypes = [['mod', 'مودات'], ['resourcepack', 'ريسورس باك'], ['shader', 'شيدرز']], hzTypes = [['hmod', 'مودات Rust (.hmod)'], ['resourcepack', 'ريسورس باك'], ['shader', 'شيدرز (.hshader)']];
function show(page, btn = document.querySelector(`header [data-p=${page}]`), mode) {
  if (page === 'content') {
    hz = !!mode; const cur = $('ctype').value, t = hz ? hzTypes : javaTypes;
    $('ctype').replaceChildren(...t.map(([v, l]) => Object.assign(el('option'), { value: v, textContent: l })));
    $('ctype').value = t.some(x => x[0] === (mode || cur)) ? (mode || cur) : t[0][0];
  }
  $$('.page').forEach(x => x.hidden = x.id !== page);
  $$('[data-p]').forEach(x => x.classList.toggle('on', x === btn || (x.dataset.p === page && !x.dataset.k)));
  if (page === 'versions') run(null, list);
  if (page === 'content') run(null, content);
  if (page === 'accounts') run(null, who);
  if (btn?.dataset.k) { kind = btn.dataset.k; $('query').value = ''; $('results').replaceChildren(); run(null, search); }
}
const icons = { release: 'grass', snapshot: 'amethyst', old_beta: 'stone', old_alpha: 'dirt' };
async function list() {
  const have = await call('installed'), q = $('vq').value.trim();
  const items = type === 'pack' ? have.filter(x => x.version).map(x => ({ id: x.name, type: 'release', pack: x })) : all.filter(v => v.type === type);
  $('grid').replaceChildren(...items.filter(v => v.id.includes(q)).map(v => {
    const b = el('button', 'ver'), img = new Image(), text = el('span');
    img.src = `assets/${icons[v.type]}.png`; img.alt = '';
    text.append(el('b', '', v.id), el('small', '', v.pack ? `${v.pack.version} · ${v.pack.loader}` : have.some(x => x.name === v.id) ? 'موجود' : ''));
    b.append(img, text);
    b.onclick = () => { if (!v.pack) return ask(v, have); pick(v.pack.version, v.id, v.pack.loader, v.pack.ram); show('home'); };
    return b;
  }));
  if (!$('grid').children.length) $('grid').append(el('p', '', 'ما فيه شي هنا للحين'));
}
// نافذة اختيار الإصدار: الاسم والمحمّل والرام
function ask(v, have) {
  const x = have.find(i => i.name === v.id), vanilla = v.type.startsWith('old_');
  $('ntitle').textContent = 'Minecraft ' + v.id;
  $('nname').value = v.id;
  $('nloader').value = vanilla ? 'vanilla' : x?.loader || $('loader').value; $('nloader').disabled = vanilla;
  $('nram').value = x?.ram || $('ram').value; $('nramv').textContent = $('nram').value + ' GB';
  $('ness').checked = false;
  $('nram').oninput = () => { $('nramv').textContent = $('nram').value + ' GB'; };
  $('ncancel').onclick = () => $('new').close();
  $('nok').onclick = e => run(e.target, async () => {
    const d = { name: $('nname').value.trim(), version: v.id, loader: $('nloader').value, ram: $('nram').value };
    $('nerr').textContent = '';
    try { await call('create', d); } catch (err) { $('nerr').textContent = err.message; return; }
    const ess = $('ness').checked && d.loader !== 'vanilla';
    $('new').close(); pick(d.version, d.name, d.loader, d.ram); show('home'); await home();
    if (ess) $('ess').click();
  });
  $('nerr').textContent = ''; $('new').showModal();
}
let offset = 0;
async function search(more) {
  offset = more === true ? offset + 40 : 0;
  const current = kind, { hits, total } = await call('search', { query: $('query').value, type: current, version: sel.version, offset });
  $('count').textContent = `${total} نتيجة`; $('more').hidden = offset + hits.length >= total;
  if (current !== kind) return;
  if (!offset) $('results').replaceChildren();
  $('results').append(...hits.map(h => {
    const card = el('div', 'card'), img = new Image(), text = el('div'), b = el('button', '', 'تنزيل'), desc = el('small', '', h.desc);
    img.alt = ''; img.src = h.icon || 'assets/stone.png'; desc.dir = 'auto'; img.onerror = () => { img.onerror = null; img.src = 'assets/stone.png'; }; text.append(el('b', '', h.title), desc);
    b.onclick = () => run(b, async () => {
      if (current === 'modpack') { const p = await call('pack', { slug: h.slug }); pick(p.version, p.name, p.loader); show('home'); return; }
      if (current !== 'resourcepack' && opts().loader === 'vanilla') throw new Error('تحتاج محمّل مودات');
      await call('mod', { ...opts(), slug: h.slug, type: current }); b.textContent = 'تم';
    });
    const banner = el('div', 'banner');
    if (h.banner?.startsWith('https://cdn.modrinth.com/')) banner.style.backgroundImage = `url("${encodeURI(decodeURI(h.banner))}")`;
    text.append(el('small', 'dl', `⬇ ${Intl.NumberFormat('en', { notation: 'compact' }).format(h.downloads || 0)}`));
    card.append(banner, img, text, b); return card;
  }));
}
function row(label, actions, on) {
  const r = el('div', on ? 'item on' : 'item');
  r.append(el('span', '', label), ...actions.map(([text, f]) => { const b = el('button', '', text); b.onclick = () => run(b, f); return b; }));
  return r;
}
async function who() {
  const a = await call('accounts');
  const items = [...a.ms.map(x => ['ms:' + x.id, x.name, 'مايكروسوفت']), ...a.off.map(n => ['off:' + n, n, 'Offline'])];
  $('who').textContent = items.find(x => x[0] === a.active)?.[1] || 'أضف اسم';
  $('accs').replaceChildren(...items.map(([key, name, kind]) => row(`${name} (${kind})`, [
    ['استخدم', async () => { await call('useAccount', { key }); await who(); }],
    ['حذف', async () => { await call('removeAccount', { key }); await who(); }]], key === a.active)));
}
async function content() {
  const type = $('ctype').value, name = hz ? 'horizon' : sel.name, files = await call('content', { name, type });
  $('ctitle').textContent = hz ? 'Rust' : 'إصدار ' + name;
  $('files').replaceChildren(...files.map(({ file, off }) => row((off ? '⛔ ' : '') + file, [
    [off ? 'تفعيل' : 'تعطيل', async () => { await call('toggleFile', { name, type, file }); await content(); }],
    ['حذف', async () => { if (confirm('تحذف ' + file + '؟')) { await call('deleteFile', { name, type, file }); await content(); } }]])));
  if (!files.length) $('files').append(el('p', '', 'ما فيه ملفات، أضف من جهازك أو من المحل فوق'));
}
$$('[data-hz]').forEach(b => b.onclick = () => show('content', document.querySelector('header [data-p=content]'), b.dataset.hz));
$('hzfolder').onclick = e => run(e.target, () => call('folder', { name: 'horizon' }));
$('hzhub').onclick = e => run(e.target, () => call('openLink', { url: 'https://playhorizon.dev/mods' }));
$('opengame').onclick = e => run(e.target, () => call('folder', opts()));
$('resetsel').onclick = () => { localStorage.removeItem('sel'); log('تم، رجّع تفتح اللانشر'); };
$('clog').onclick = () => { $('log').textContent = ''; $('status').textContent = ''; };
$('copylog').onclick = () => navigator.clipboard.writeText($('log').textContent).then(() => log('انتسخ السجل'));
$('hz').onclick = e => run(e.target, () => call('horizon', {}));
$('hzsound').onclick = e => run(e.target, () => call('horizon', { fixSound: true }));
$('ctype').onchange = () => run(null, content);
$('cadd').onclick = e => run(e.target, async () => { await call('addFiles', { name: hz ? 'horizon' : sel.name, type: $('ctype').value }); await content(); });
$('addnick').onclick = e => run(e.target, async () => { await call('addOffline', { nick: $('nick').value.trim() }); $('nick').value = ''; await who(); });
$('skin').onclick = e => run(e.target, async () => { if (await call('skin', { ...opts(), variant: $('variant').value })) log('تغير السكن'); });
$$('[data-p]').forEach(b => b.onclick = () => show(b.dataset.p, b));
$$('[data-t]').forEach(b => b.onclick = () => { type = b.dataset.t; $$('[data-t]').forEach(x => x.classList.toggle('on', x === b)); run(null, list); });
for (const id of ['loader', 'ram']) {
  const x = $(id), key = x.type === 'checkbox' ? 'checked' : 'value', saved = localStorage.getItem(id);
  if (saved !== null) x[key] = key === 'checked' ? saved === 'true' : saved;
  x.oninput = () => { localStorage.setItem(id, x[key]); paint(); };
}
$('vq').oninput = () => run(null, list);
$('change').onclick = () => show('versions');
$('search').onclick = e => run(e.target, search);
$('more').onclick = e => run(e.target, () => search(true));
$('pickbg').onclick = e => run(e.target, async () => { await call('pickBg', opts()); await backdrop(); });
$('query').onkeydown = e => { if (e.key === 'Enter') run(null, search); };
$('add').onclick = e => run(e.target, async () => {
  const r = await call('addFiles', { name: sel.name, type: kind });
  if (!r) return;
  if (kind === 'modpack') { pick(r.version, r.name, r.loader); show('home'); } else log(`انضافت ${r.count} ملفات إلى ${sel.name}`);
});
$('login').onclick = e => run(e.target, async () => { await call('login'); await who(); });
$('play').onclick = e => run(e.target, () => call('launch', opts()));
$('folder').onclick = e => run(e.target, () => call('folder', opts()));
$('ess').onclick = e => run(e.target, async () => {
  if (opts().loader === 'vanilla') throw new Error('الأساسيات تحتاج محمّل مودات');
  let failed = 0;
  for (const slug of ['sodium', 'lithium', 'ferrite-core', 'immediatelyfast', 'entityculling', 'modmenu', 'essential'])
    try { await call('mod', { ...opts(), slug }); } catch (err) { failed++; log(err.message); }
  log(failed ? `خلصت، و${failed} ما تنزلت (شوف السجل)` : 'خلصت الأساسيات');
});
async function home() {
  const have = await call('installed');
  $('recent').replaceChildren(...(have.length ? [el('b', '', 'مجلداتك')] : []), ...have.slice(0, 6).map(x => {
    const b = el('button'), img = new Image(); img.src = 'assets/grass.png'; img.alt = '';
    b.append(img, x.name); b.onclick = () => pick(x.version || x.name, x.name, x.loader, x.ram); return b;
  }));
}
async function loadSettings() { const s = await call('settings'); for (const k of ['tray', 'keep', 'hide', 'autocon', 'fullscreen']) $(k).checked = s[k]; for (const k of ['width', 'height', 'jvm']) $(k).value = s[k] || ''; }
for (const key of ['tray', 'keep', 'hide', 'autocon', 'fullscreen']) $(key).onchange = e => run(null, () => call('setSettings', { key, value: e.target.checked }));
for (const key of ['width', 'height', 'jvm']) $(key).onchange = e => run(null, () => call('setSettings', { key, value: e.target.value }));
// أمر falak: اسم الإصدار أو المجلد، وبعده المحمّل اختياري
async function runArgs([name, loader]) {
  if (!name) return;
  const x = (await call('installed')).find(i => i.name === name);
  if (x?.version) pick(x.version, x.name, x.loader, x.ram);
  else if (all.some(v => v.id === name)) pick(name);
  else throw new Error('ما فيه إصدار اسمه ' + name);
  if (loader && !['vanilla', 'fabric', 'forge', 'neoforge', 'quilt'].includes(loader)) throw new Error('محمّل غير معروف: ' + loader);
  show('home'); await call('launch', { ...opts(), ...(loader ? { loader } : {}) });
}
falak.onCmd(([action, value]) => run(null, async () => {
  if (action === 'play') await call('launch', opts());
  if (action === 'run') await runArgs([value]);
  if (action === 'args') await runArgs(value);
  if (action === 'page') show(value, value === 'mods' ? document.querySelector('[data-k=mod]') : undefined);
  if (action === 'settings') await loadSettings();
  if (action === 'accounts') await who();
}));
window.onfocus = () => run(null, home);
run(null, async () => {
  await home(); await who(); all = await call('versions');
  const s = JSON.parse(localStorage.getItem('sel') || 'null');
  s?.version ? pick(s.version, s.name, s.loader, s.ram) : pick(all.find(v => v.type === 'release').id);
  await loadSettings(); await runArgs(await call('pending'));
});
