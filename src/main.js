const { app, BrowserWindow, ipcMain, safeStorage, shell, dialog, Tray, Menu, nativeImage } = require('electron');
const fs = require('fs'), path = require('path'), os = require('os'), crypto = require('crypto');
const { execFile, spawn } = require('child_process');
const { Client, Authenticator } = require('minecraft-launcher-core');
const { Auth } = require('msmc');
const AdmZip = require('adm-zip');
const { autoUpdater } = require('electron-updater');

let win, running = false;
const root = () => path.join(app.getPath('userData'), 'minecraft');
const UA = { 'User-Agent': 'FalakLauncher/1.0' };
const send = m => { if (process.stdout.isTTY) console.log(String(m)); if (win && !win.isDestroyed()) win.webContents.send('log', String(m)); };
async function get(url) { const r = await fetch(url, { headers: UA }); if (!r.ok) throw new Error(`HTTP ${r.status}: ${url}`); return r; }
const json = async u => (await get(u)).json();
async function download(url, file, sha1) {
  const buf = Buffer.from(await (await get(url)).arrayBuffer());
  if (sha1 && crypto.createHash('sha1').update(buf).digest('hex') !== sha1) throw new Error('ملف تالف: ' + path.basename(file));
  fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, buf);
}
function inside(base, rel) {
  const p = path.resolve(base, rel);
  if (!p.startsWith(path.resolve(base) + path.sep)) throw new Error('مسار غير آمن: ' + rel);
  return p;
}
const safe = s => { if (!/^[\w.+ -]{1,64}$/.test(s) || s.startsWith('.')) throw new Error('اسم غير صالح'); return s; };
const instance = name => path.join(root(), 'instances', safe(name));

// الحساب: يتخزن مشفر
const accFile = () => path.join(app.getPath('userData'), 'account.bin');
const empty = () => ({ ms: [], off: [], active: null });
function loadAcc() { try { const a = JSON.parse(safeStorage.decryptString(fs.readFileSync(accFile()))); return a.ms ? a : empty(); } catch { return empty(); } }
function saveAcc(a) { if (!safeStorage.isEncryptionAvailable()) throw new Error('التشفير غير متوفر في النظام'); fs.writeFileSync(accFile(), safeStorage.encryptString(JSON.stringify(a))); }
async function msAuth(xbox) {
  const mc = await xbox.getMinecraft();
  if (mc.isDemo()) throw new Error('الحساب ما يملك ماين كرافت');
  const a = loadAcc(), { id, name } = mc.profile;
  a.ms = [...a.ms.filter(x => x.id !== id), { id, name, token: xbox.save() }];
  a.active ||= 'ms:' + id; saveAcc(a);
  return mc;
}

const refresh = async u => msAuth(await new Auth('select_account').refresh(u.token));
const activeMs = a => a.ms.find(x => 'ms:' + x.id === a.active);

async function javaFor(major) {
  const dir = path.join(root(), 'java', String(major));
  const exe = process.platform === 'win32' ? 'java.exe' : 'java';
  const find = () => fs.existsSync(dir) && fs.readdirSync(dir).map(d => path.join(dir, d, 'bin', exe)).find(fs.existsSync);
  if (find()) return find();
  send(`أنزّل Java ${major}...`);
  const win32 = process.platform === 'win32';
  const file = path.join(dir, win32 ? 'j.zip' : 'j.tar.gz');
  await download(`https://api.adoptium.net/v3/binary/latest/${major}/ga/${win32 ? 'windows' : 'linux'}/x64/jre/hotspot/normal/eclipse`, file);
  const tar = win32 ? path.join(process.env.SystemRoot, 'System32', 'tar.exe') : 'tar';
  await new Promise((ok, no) => execFile(tar, ['-xf', file, '-C', dir], e => e ? no(e) : ok()));
  fs.unlinkSync(file);
  return find();
}

// Horizon: ينزل من إصداراتهم الرسمية ويتجهز من نسخة اللعبة اللي عند اللاعب
const runTool = (cmd, args, opt) => new Promise((ok, no) => {
  const p = spawn(cmd, args, opt);
  for (const s of [p.stdout, p.stderr]) s.on('data', d => send(String(d).trim()));
  p.on('error', no); p.on('close', c => c ? no(new Error(`${path.basename(cmd)} فشل، الكود ${c}`)) : ok());
});
// ملفات 26.3 اللي يحتاجها وضع Rust، تتنزل لحالها
async function gameFiles(ver) {
  const list = await json('https://piston-meta.mojang.com/mc/game/version_manifest_v2.json');
  const entry = list.versions.find(v => v.id === ver);
  if (!entry) throw new Error('الإصدار ' + ver + ' غير موجود عند Mojang');
  const have = (url, file, sha1) => fs.existsSync(file) ? null : download(url, file, sha1);
  const vdir = path.join(root(), 'versions', ver), assets = path.join(root(), 'assets'), vfile = path.join(vdir, ver + '.json');
  // ملف الإصدار لازم يبقى كما نزله Mojang بالبايت، Horizon يتحقق من بصمته
  const sha = f => crypto.createHash('sha1').update(fs.readFileSync(f)).digest('hex');
  if (!fs.existsSync(vfile) || sha(vfile) !== entry.sha1) await download(entry.url, vfile, entry.sha1);
  const meta = JSON.parse(fs.readFileSync(vfile, 'utf8'));
  await have(meta.downloads.client.url, path.join(vdir, ver + '.jar'), meta.downloads.client.sha1);
  for (const l of meta.libraries) { const a = l.downloads?.artifact; if (a) await have(a.url, inside(path.join(root(), 'libraries'), a.path), a.sha1); }
  const index = path.join(assets, 'indexes', meta.assetIndex.id + '.json');
  await have(meta.assetIndex.url, index, meta.assetIndex.sha1);
  const objects = Object.values(JSON.parse(fs.readFileSync(index)).objects);
  for (let i = 0; i < objects.length; i += 16) {
    await Promise.all(objects.slice(i, i + 16).map(({ hash }) => have(`https://resources.download.minecraft.net/${hash.slice(0, 2)}/${hash}`, path.join(assets, 'objects', hash.slice(0, 2), hash), hash)));
    send(`ملفات اللعبة: ${Math.min(i + 16, objects.length)}/${objects.length}`);
  }
  return meta;
}
async function horizon({ fixSound }) {
  const acc = loadAcc();
  if (!acc.ms.length && !acc.off.length) throw new Error('أضف اسم Offline من صفحة الحسابات');
  const off = acc.active?.startsWith('off:') ? acc.active.slice(4) : (!acc.ms.length && acc.off[0]);
  const nick = off || (await refresh(activeMs(acc) || acc.ms[0])).profile.name;
  const win32 = process.platform === 'win32';
  const folder = win32 ? 'horizon-windows-x64' : 'horizon-linux-x86_64', file = folder + (win32 ? '.zip' : '.tar.gz');
  const dir = path.join(root(), 'horizon'), home = path.join(dir, folder);
  const exe = n => path.join(home, n + (win32 ? '.exe' : ''));
  // النسخة المحزومة مع اللانشر تنسخ لمجلد قابل للكتابة، وتتجدد مع كل تحديث
  const bundled = path.join(process.resourcesPath, 'horizon'), stamp = path.join(home, '.app-version');
  if (fs.existsSync(bundled) && (!fs.existsSync(stamp) || fs.readFileSync(stamp, 'utf8') !== app.getVersion())) {
    fs.rmSync(path.join(home, '.falak-ready'), { force: true });
    fs.cpSync(bundled, home, { recursive: true, force: true }); fs.writeFileSync(stamp, app.getVersion());
  }
  if (!fs.existsSync(exe('horizon-client'))) {
    send('أنزّل Horizon...');
    const base = 'https://github.com/horizon-rust/horizon/releases/latest/download/';
    const want = (await (await get(base + 'SHA256SUMS')).text()).split('\n').find(l => l.trim().endsWith(file))?.split(/\s+/)[0];
    const archive = path.join(dir, file);
    await download(base + file, archive);
    if (crypto.createHash('sha256').update(fs.readFileSync(archive)).digest('hex') !== want) { fs.unlinkSync(archive); throw new Error('ملف Horizon ما طابق البصمة'); }
    await runTool(win32 ? path.join(process.env.SystemRoot, 'System32', 'tar.exe') : 'tar', ['-xf', archive, '-C', dir]);
    fs.unlinkSync(archive);
  }
  let lock = {}; try { lock = JSON.parse(fs.readFileSync(path.join(home, 'research-lock.json'), 'utf8')); } catch {}
  const ver = lock.minecraft?.version || '26.3';
  const meta = await gameFiles(ver);
  const java = await javaFor(25), bin = path.dirname(java);
  const env = { ...process.env, JAVA_HOME: path.dirname(bin), PATH: bin + path.delimiter + process.env.PATH };
  const ready = path.join(home, '.falak-ready'), from = ['--minecraft-dir', root()];
  const stale = !fs.existsSync(ready) || fs.readFileSync(ready, 'utf8') !== ver;
  if (stale) {
    const server = meta.downloads.server;
    const jar = path.join(dir, `server-${ver}.jar`);
    await download(server.url, jar, server.sha1);
    send('أجهز اللعبة، أول مرة تطول...');
    await runTool(exe('horizon-prepare'), ['--prepare', '--server-jar', jar, ...from], { cwd: home, env });
  }
  if (fixSound || stale) {
    send('أجهز الأصوات...');
    await runTool(exe('horizon-prepare'), ['sounds', ...from], { cwd: home, env });
    fs.writeFileSync(ready, ver);
  }
  if (fixSound) { send('الأصوات جاهزة'); running = false; return; }
  const res = path.join(home, '.local', 'horizon-client'), saves = instance('horizon');
  fs.mkdirSync(saves, { recursive: true });
  if (settings().autocon) ui('page', 'conpage');
  if (settings().hide) win?.hide();
  runTool(exe('horizon-client'), ['--resources', path.join(res, fs.readdirSync(res)[0]), '--name', nick], { cwd: saves, env })
    .catch(e => send(e.message)).finally(() => { running = false; win?.show(); });
}

// Forge و NeoForge: ننزل المثبت الرسمي ونشغله، ونرجع اسم النسخة المثبتة
const FORGE = 'https://maven.minecraftforge.net/';
async function forgeInstaller(mc, loader, pinned) {
  const file = path.join(root(), 'installers', `${loader}-${mc}-${pinned || 'auto'}.jar`);
  if (loader === 'neoforge') {
    const base = 'https://maven.neoforged.net/';
    let v = pinned;
    if (!v) {
      const p = mc.split('.');
      const prefix = p[0] === '1' ? `${p[1]}.${p[2] || 0}.` : `${p[0]}.${p[1]}.${p[2] || 0}.`;
      const all = (await json(base + 'api/maven/versions/releases/net/neoforged/neoforge')).versions.filter(x => x.startsWith(prefix) && !x.includes('+'));
      v = all.filter(x => !x.includes('-')).pop() || all.pop();
    }
    if (!v) return null;
    await download(`${base}releases/net/neoforged/neoforge/${v}/neoforge-${v}-installer.jar`, file);
    return file;
  }
  let v = pinned;
  if (!v) {
    const { promos } = await json('https://files.minecraftforge.net/net/minecraftforge/forge/promotions_slim.json');
    v = promos[mc + '-recommended'] || promos[mc + '-latest'];
  }
  if (!v) return null;
  for (const full of [`${mc}-${v}`, `${mc}-${v}-${mc}`]) {
    try { await download(`${FORGE}net/minecraftforge/forge/${full}/forge-${full}-installer.jar`, file); return file; }
    catch (e) { if (!/HTTP 404/.test(e.message)) throw e; }
  }
  return null;
}
async function installForge(mc, loader, javaPath, pinned) {
  const stamp = path.join(root(), 'installers', `${loader}-${mc}-${pinned || 'auto'}.txt`);
  const jsonOf = id => path.join(root(), 'versions', id, id + '.json');
  if (fs.existsSync(stamp)) { const id = fs.readFileSync(stamp, 'utf8'); if (fs.existsSync(jsonOf(id))) return id; }
  send(`أثبت ${loader}، أول مرة تطول...`);
  const jar = await forgeInstaller(mc, loader, pinned);
  if (!jar) return null;
  const zip = new AdmZip(jar), profile = JSON.parse(zip.readAsText('install_profile.json'));
  let id;
  if (profile.versionInfo) { // المثبت القديم (1.11 وتحت)
    const info = profile.versionInfo; id = safe(info.id);
    info.libraries = info.libraries.filter(l => l.clientreq !== false);
    for (const l of info.libraries) {
      const [g, a, ver] = l.name.split(':'), rel = `${g.replace(/\./g, '/')}/${a}/${ver}/${a}-${ver}.jar`;
      const out = inside(path.join(root(), 'libraries'), rel);
      delete l.url;
      if (fs.existsSync(out)) continue;
      if (l.name === profile.install.path) {
        fs.mkdirSync(path.dirname(out), { recursive: true }); fs.writeFileSync(out, zip.readFile(profile.install.filePath)); continue;
      }
      let ok = false;
      for (const base of ['https://libraries.minecraft.net/', FORGE, 'https://repo1.maven.org/maven2/'])
        if (!ok) try { await download(base + rel, out); ok = true; } catch (e) { if (!/HTTP 40[34]/.test(e.message)) throw e; }
      if (!ok) throw new Error('ما لقيت مكتبة ' + l.name);
    }
    fs.mkdirSync(path.dirname(jsonOf(id)), { recursive: true }); fs.writeFileSync(jsonOf(id), JSON.stringify(info));
  } else {
    id = safe(JSON.parse(zip.readAsText('version.json')).id);
    const profiles = path.join(root(), 'launcher_profiles.json');
    if (!fs.existsSync(profiles)) fs.writeFileSync(profiles, '{"profiles":{}}');
    await runTool(javaPath, ['-jar', jar, '--installClient', root()], { cwd: path.dirname(jar) });
  }
  fs.writeFileSync(stamp, id);
  return id;
}

async function launch({ version, loader, ram, name }) {
  const acc = loadAcc();
  if (!acc.ms.length && !acc.off.length) throw new Error('أضف اسم Offline من صفحة الحسابات');
  const offline = acc.active?.startsWith('off:') ? acc.active.slice(4) : (!acc.ms.length && acc.off[0]);
  const authorization = offline ? await Authenticator.getAuth(offline) : (await refresh(activeMs(acc) || acc.ms[0])).mclc();

  const list = await json('https://piston-meta.mojang.com/mc/game/version_manifest_v2.json');
  const v = list.versions.find(x => x.id === version);
  if (!v) throw new Error('إصدار غير معروف');
  const meta = await json(v.url);
  const gameDirectory = instance(name); fs.mkdirSync(gameDirectory, { recursive: true });
  const javaPath = await javaFor(meta.javaVersion?.majorVersion || 8);
  let custom, pack = {};
  try { pack = JSON.parse(fs.readFileSync(path.join(gameDirectory, 'falak.json'))); } catch {}
  if (loader === 'forge' || loader === 'neoforge') {
    const pinned = pack.version === version && pack.loader === loader ? pack.loaderVersion : undefined;
    custom = await installForge(version, loader, javaPath, pinned);
    if (!custom) send(`${loader} ما يدعم ${version}، بشغلها Vanilla`);
  } else if (loader !== 'vanilla') {
    const base = loader === 'quilt' ? 'https://meta.quiltmc.org/v3' : 'https://meta.fabricmc.net/v2';
    const loaders = await json(`${base}/versions/loader/${version}`).catch(e => { if (/HTTP (400|404)/.test(e.message)) return []; throw e; });
    if (loaders.length) {
      const l = loaders.find(x => x.loader.stable) || loaders.find(x => !x.loader.version.includes('beta')) || loaders[0];
      const profile = await json(`${base}/versions/loader/${version}/${l.loader.version}/profile/json`);
      custom = safe(profile.id);
      fs.mkdirSync(path.join(root(), 'versions', custom), { recursive: true });
      fs.writeFileSync(path.join(root(), 'versions', custom, custom + '.json'), JSON.stringify(profile));
    } else send(`${loader} ما يدعم ${version}، بشغلها Vanilla`);
  }
  // معطيات Java اللي يطلبها المحمّل (المكتبة ما تقرأها لحالها)
  let jvmArgs = [];
  if (custom) {
    const profile = JSON.parse(fs.readFileSync(path.join(root(), 'versions', custom, custom + '.json')));
    jvmArgs = (profile.arguments?.jvm || []).filter(x => typeof x === 'string').map(x => x
      .replaceAll('${library_directory}', path.join(root(), 'libraries'))
      .replaceAll('${classpath_separator}', path.delimiter)
      .replaceAll('${version_name}', custom));
  }
  const cfg = settings();
  if (cfg.autocon) ui('page', 'conpage');
  const max = Math.min(Math.max(+ram || 4, 2), Math.max(2, Math.floor(os.totalmem() / 2 ** 30) - 2));
  const client = new Client();
  client.on('progress', p => send(`تحميل ${p.type}: ${p.task}/${p.total}`));
  client.on('data', send); client.on('debug', send);
  client.on('close', c => { running = false; send('انقفلت اللعبة، الكود ' + c); win?.show(); });
  const proc = await client.launch({
    authorization, root: root(), javaPath,
    version: { number: version, type: v.type, custom },
    memory: { max: max + 'G', min: '1G' },
    customArgs: [...jvmArgs, ...cfg.jvm.split(/\s+/).filter(Boolean), ...(+meta.javaVersion?.majorVersion >= 17 ? ['-XX:+UseG1GC', '-XX:MaxGCPauseMillis=50'] : [])],
    overrides: { gameDirectory },
    ...(cfg.fullscreen || (cfg.width && cfg.height) ? { window: { width: cfg.width || undefined, height: cfg.height || undefined, fullscreen: cfg.fullscreen } } : {})
  });
  if (!proc) throw new Error('ما اشتغلت اللعبة، شوف السجل');
  running = true;
  if (cfg.hide) win?.hide();
}

const folders = { mod: 'mods', hmod: 'horizon-mods', resourcepack: 'resourcepacks', shader: 'shaderpacks' };
async function installMod({ slug, version, loader, name, type = 'mod' }, done = new Set()) {
  if (done.has(slug)) return; done.add(slug);
  if (type === 'shader') {
    if (loader === 'vanilla') throw new Error('الشيدرز تحتاج محمّل مودات');
    await installMod({ slug: loader === 'forge' ? 'oculus' : 'iris', version, loader, name }, done);
  }
  const q = new URLSearchParams({ game_versions: JSON.stringify([version]), loaders: JSON.stringify(type === 'resourcepack' ? ['minecraft'] : type === 'shader' ? ['iris'] : loader === 'quilt' ? ['quilt', 'fabric'] : [loader]) });
  const [ver] = await json(`https://api.modrinth.com/v2/project/${encodeURIComponent(slug)}/version?${q}`);
  if (!ver) throw new Error(`${slug} ما فيه نسخة لـ ${version}`);
  const f = ver.files.find(x => x.primary) || ver.files[0];
  await download(f.url, inside(path.join(instance(name), folders[type]), f.filename), f.hashes.sha1);
  for (const d of ver.dependencies) if (d.dependency_type === 'required' && d.project_id) await installMod({ slug: d.project_id, version, loader, name }, done);
  send('تم: ' + f.filename);
}

async function installPack({ slug, file }) {
  let tmp = file;
  if (!tmp) {
    const [ver] = await json(`https://api.modrinth.com/v2/project/${encodeURIComponent(slug)}/version`);
    const f = ver.files.find(x => x.primary) || ver.files[0];
    tmp = path.join(app.getPath('temp'), 'falak.mrpack');
    await download(f.url, tmp, f.hashes.sha1);
  }
  const zip = new AdmZip(tmp);
  const index = JSON.parse(zip.readAsText('modrinth.index.json'));
  const d = index.dependencies;
  const loader = d['fabric-loader'] ? 'fabric' : d['quilt-loader'] ? 'quilt' : d.neoforge ? 'neoforge' : d.forge ? 'forge' : 'vanilla';
  const name = (slug || path.basename(file, '.mrpack')).replace(/[^\w-]/g, '').slice(0, 64) || 'modpack-' + Date.now(), dir = instance(name);
  for (const x of index.files) if (x.env?.client !== 'unsupported') {
    if (!x.downloads[0].startsWith('https://')) throw new Error('رابط غير آمن');
    send('أنزّل ' + x.path); await download(x.downloads[0], inside(dir, x.path), x.hashes.sha1);
  }
  for (const prefix of ['overrides/', 'client-overrides/'])
    for (const e of zip.getEntries()) if (!e.isDirectory && e.entryName.startsWith(prefix)) {
      const out = inside(dir, e.entryName.slice(prefix.length));
      fs.mkdirSync(path.dirname(out), { recursive: true }); fs.writeFileSync(out, e.getData());
    }
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'falak.json'), JSON.stringify({ version: d.minecraft, loader, loaderVersion: d[loader] }));
  return { name, version: d.minecraft, loader };
}

// أيقونة الشريط (جنب الواي فاي والصوت) وأمر falak
const cmdArgs = process.argv.slice(app.isPackaged ? 1 : 2).filter(a => !a.startsWith('-'));
let pending = cmdArgs, tray = null, quitting = false;
const settingsFile = () => path.join(app.getPath('userData'), 'settings.json');
function settings() { const d = { tray: true, keep: false, hide: false, autocon: false, fullscreen: false, width: 0, height: 0, jvm: '' }; try { return { ...d, ...JSON.parse(fs.readFileSync(settingsFile())) }; } catch { return d; } }
function setSettings(x) { fs.writeFileSync(settingsFile(), JSON.stringify({ ...settings(), ...x })); updateTray(); }
const showWin = () => { if (!win || win.isDestroyed()) return; if (win.isMinimized()) win.restore(); win.show(); win.focus(); };
const ui = (...msg) => win && !win.isDestroyed() && win.webContents.send('cmd', msg);
const page = p => () => { showWin(); ui('page', p); };
function updateTray() {
  const s = settings();
  if (!s.tray) { tray?.destroy(); tray = null; return showWin(); }
  if (!tray) {
    tray = new Tray(nativeImage.createFromPath(path.join(__dirname, 'assets', 'grass.png')).resize({ width: 22, height: 22 }));
    tray.setToolTip('Falak Launcher'); tray.on('click', showWin);
  }
  const acc = api.accounts(), have = api.installed();
  const accounts = [...acc.ms.map(x => ['ms:' + x.id, x.name]), ...acc.off.map(n => ['off:' + n, n + ' (Offline)'])];
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'افتح فلك', click: showWin },
    { label: '▶ العب', click: () => ui('play') },
    { label: 'إصداراتي', enabled: have.length > 0, submenu: have.map(x => ({ label: x.name, click: () => ui('run', x.name) })) },
    { label: 'الحساب', enabled: accounts.length > 0, submenu: accounts.map(([key, label]) => ({ label, type: 'radio', checked: key === acc.active,
      click: () => { api.useAccount({ key }); updateTray(); ui('accounts'); } })) },
    { type: 'separator' },
    { label: 'النسخ', click: page('versions') },
    { label: 'ملفات الإصدار', click: page('content') },
    { label: 'المودات', click: page('mods') },
    { label: 'الحسابات', click: page('accounts') },
    { label: 'الإعدادات', click: page('settings') },
    { label: 'مجلد اللعبة', click: () => { fs.mkdirSync(root(), { recursive: true }); shell.openPath(root()); } },
    { type: 'separator' },
    { label: 'ابق هنا لما أقفل النافذة', type: 'checkbox', checked: s.keep, click: i => { setSettings({ keep: i.checked }); ui('settings'); } },
    { label: 'إخفاء هذي الأيقونة', click: () => { setSettings({ tray: false }); ui('settings'); } },
    { label: 'شيّك على التحديثات', enabled: app.isPackaged, click: () => autoUpdater.checkForUpdates().catch(e => send(e.message)) },
    { label: 'خروج', click: () => app.quit() }
  ]));
}
// لينكس: يضيف أمر falak للطرفية
function installCommand() {
  const target = process.env.APPIMAGE;
  if (process.platform !== 'linux' || !target) return;
  const file = path.join(os.homedir(), '.local', 'bin', 'falak'), mark = '# falak-launcher';
  if (fs.existsSync(file) && !fs.readFileSync(file, 'utf8').includes(mark)) return;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `#!/bin/sh\n${mark}\nexec '${target.replaceAll("'", "'\\''")}' "$@"\n`);
  fs.chmodSync(file, 0o755);
}

// مودات Horizon (.hmod): تتفعل بسطر mod.<id>:true في horizon-mods.txt
const hmodFile = name => path.join(instance(name), 'horizon-mods.txt');
function hmodState(name) {
  const o = {}; try { for (const l of fs.readFileSync(hmodFile(name), 'utf8').split(/\r?\n/)) { const m = /^mod\.([\w.-]+):(true|false)\s*$/.exec(l); if (m) o[m[1]] = m[2] === 'true'; } } catch {}
  return o;
}
function setHmod(name, id, on) {
  const f = hmodFile(name); let lines = []; try { lines = fs.readFileSync(f, 'utf8').split(/\r?\n/).filter(Boolean); } catch {}
  const key = `mod.${id}:`, i = lines.findIndex(l => l.startsWith(key));
  if (i < 0) lines.push(key + on); else lines[i] = key + on;
  fs.writeFileSync(f, lines.join('\n') + '\n');
}
function hmodId(name, file) {
  try {
    const p = inside(path.join(instance(name), 'horizon-mods'), file);
    const t = fs.statSync(p).isDirectory() ? fs.readFileSync(path.join(p, 'horizon-mod.toml'), 'utf8') : new AdmZip(p).readAsText('horizon-mod.toml');
    return /^\s*id\s*=\s*"([\w.-]+)"/m.exec(t)?.[1] || null;
  } catch { return null; }
}

const api = {
  settings: () => settings(),
  setSettings: a => {
    const d = settings(); if (!(a.key in d)) throw new Error('خيار غير معروف');
    const t = typeof d[a.key];
    setSettings({ [a.key]: t === 'boolean' ? !!a.value : t === 'number' ? Math.max(0, Math.min(10000, +a.value || 0)) : String(a.value).slice(0, 500) });
  },
  openLink: ({ url }) => { if (!/^https:\/\/(playhorizon\.dev|modrinth\.com)\//.test(url)) throw new Error('رابط غير مسموح'); return shell.openExternal(url); },
  clearLog: () => true,
  pending: () => { const a = pending; pending = []; return a; },
  accounts: () => { const a = loadAcc(); return { ms: a.ms.map(({ id, name }) => ({ id, name })), off: a.off, active: a.active }; },
  login: async () => {
    const mc = await msAuth(await new Auth('select_account').launch('electron'));
    const a = loadAcc(); a.active = 'ms:' + mc.profile.id; saveAcc(a);
  },
  useAccount: ({ key }) => { const a = loadAcc(); a.active = key; saveAcc(a); },
  addOffline: ({ nick }) => {
    const a = loadAcc();
    if (!/^\w{3,16}$/.test(nick)) throw new Error('الاسم: 3 إلى 16 حرف إنجليزي أو رقم أو _');
    a.off = [...new Set([...a.off, nick])]; a.active = 'off:' + nick; saveAcc(a);
  },
  removeAccount: ({ key }) => {
    const a = loadAcc();
    a.ms = a.ms.filter(x => 'ms:' + x.id !== key); a.off = a.off.filter(n => 'off:' + n !== key);
    if (a.active === key) a.active = a.ms[0] ? 'ms:' + a.ms[0].id : a.off[0] ? 'off:' + a.off[0] : null;
    saveAcc(a);
  },
  skin: async ({ variant, version, loader, name }) => {
    const acc = loadAcc(), user = activeMs(acc) || acc.ms[0];
    const offline = acc.active?.startsWith('off:') ? acc.active.slice(4) : (!user && acc.off[0]);
    if (!user && !offline) throw new Error('أضف اسم Offline أول');
    if (offline && loader === 'vanilla') throw new Error('سكن Offline يحتاج محمّل مودات، مو Vanilla');
    const r = await dialog.showOpenDialog(win, { properties: ['openFile'], filters: [{ name: 'Skin', extensions: ['png'] }] });
    if (r.canceled) return false;
    const png = fs.readFileSync(r.filePaths[0]);
    if (png.toString('ascii', 1, 4) !== 'PNG' || png.readUInt32BE(16) !== 64 || ![32, 64].includes(png.readUInt32BE(20))) throw new Error('السكن لازم PNG مقاس 64x64');
    if (offline) { // يبان لك أنت فقط، عن طريق مود CustomSkinLoader
      await installMod({ slug: 'customskinloader', version, loader, name });
      const dir = path.join(instance(name), 'CustomSkinLoader', 'LocalSkin', 'skins');
      fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, safe(offline) + '.png'), png);
      return true;
    }
    const form = new FormData();
    form.append('variant', variant === 'slim' ? 'slim' : 'classic');
    form.append('file', new Blob([png], { type: 'image/png' }), 'skin.png');
    const res = await fetch('https://api.minecraftservices.com/minecraft/profile/skins', { method: 'POST', body: form,
      headers: { Authorization: 'Bearer ' + (await refresh(user)).mclc().access_token } });
    if (!res.ok) throw new Error('ما انرفع السكن، HTTP ' + res.status);
    return true;
  },
  content: ({ name, type }) => {
    const d = path.join(instance(name), folders[type]); if (!fs.existsSync(d)) return [];
    const on = type === 'hmod' ? hmodState(name) : {};
    return fs.readdirSync(d, { withFileTypes: true })
      .filter(f => !f.name.startsWith('.') && (f.isDirectory() || /\.(jar|zip|hmod|hshader|hpack)(\.disabled)?$/.test(f.name)))
      .map(f => ({ file: f.name, off: type === 'hmod' ? on[hmodId(name, f.name)] === false : f.name.endsWith('.disabled') }));
  },
  toggleFile: ({ name, type, file }) => {
    const p = inside(path.join(instance(name), folders[type]), file);
    if (type === 'hmod') { const id = hmodId(name, file); if (!id) throw new Error('ما لقيت id المود'); return setHmod(name, id, hmodState(name)[id] === false); }
    fs.renameSync(p, p.endsWith('.disabled') ? p.slice(0, -9) : p + '.disabled');
  },
  deleteFile: ({ name, type, file }) => fs.rmSync(inside(path.join(instance(name), folders[type]), file), { recursive: true }),
  horizon: async a => { if (running) throw new Error('اللعبة شغالة'); running = true; try { await horizon(a); } catch (e) { running = false; throw e; } },
  versions: async () => (await json('https://piston-meta.mojang.com/mc/game/version_manifest_v2.json')).versions.map(v => ({ id: v.id, type: v.type })),
  search: async ({ query, type, version, offset = 0 }) => { const r = await json('https://api.modrinth.com/v2/search?' + new URLSearchParams({ query, limit: 40, offset, index: query ? 'relevance' : 'downloads',
    facets: JSON.stringify([[`project_type:${type}`], ...(type !== 'modpack' ? [[`versions:${version}`]] : [])]) })); return { total: r.total_hits, hits: r.hits.map(h => ({ slug: h.slug, title: h.title, desc: h.description, icon: h.icon_url, banner: h.featured_gallery || h.gallery?.[0], downloads: h.downloads })) }; },
  mod: a => installMod(a), pack: installPack,
  addFiles: async ({ name, type }) => {
    const ext = type === 'mod' ? ['jar'] : type === 'hmod' ? ['hmod'] : type === 'modpack' ? ['mrpack'] : type === 'shader' && name === 'horizon' ? ['hshader', 'zip'] : ['zip'];
    const r = await dialog.showOpenDialog(win, { properties: ['openFile', ...(type === 'modpack' ? [] : ['multiSelections'])], filters: [{ name: ext.join(', '), extensions: ext }] });
    if (r.canceled) return null;
    if (type === 'modpack') return installPack({ file: r.filePaths[0] });
    const dir = path.join(instance(name), folders[type]); fs.mkdirSync(dir, { recursive: true });
    for (const f of r.filePaths) { fs.copyFileSync(f, path.join(dir, path.basename(f))); if (type === 'hmod') { const id = hmodId(name, path.basename(f)); if (id) setHmod(name, id, true); } }
    return { count: r.filePaths.length };
  },
  create: ({ name, version, loader, ram }) => {
    const file = path.join(instance(name), 'falak.json');
    let old = {}; try { old = JSON.parse(fs.readFileSync(file)); } catch {}
    if (old.version && old.version !== version) throw new Error('الاسم مستخدم لإصدار ' + old.version);
    fs.mkdirSync(instance(name), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ ...old, version, loader, ram }));
  },
  installed: () => {
    const dir = path.join(root(), 'instances');
    return !fs.existsSync(dir) ? [] : fs.readdirSync(dir).map(name => {
      try { return { name, ...JSON.parse(fs.readFileSync(path.join(dir, name, 'falak.json'))) }; } catch { return { name }; }
    });
  },
  // خلفية الإصدار: صورة اختارها اللاعب، وإلا آخر لقطة F2 من نفس المجلد
  shot: ({ name }) => {
    const dir = instance(name), shots = path.join(dir, 'screenshots');
    let file = path.join(dir, 'falak-bg');
    if (!fs.existsSync(file)) file = fs.existsSync(shots) && fs.readdirSync(shots).filter(f => f.endsWith('.png')).sort().map(f => path.join(shots, f)).pop();
    return file ? 'data:image/*;base64,' + fs.readFileSync(file).toString('base64') : null;
  },
  pickBg: async ({ name }) => {
    const r = await dialog.showOpenDialog(win, { properties: ['openFile'], filters: [{ name: 'صور', extensions: ['png', 'jpg', 'jpeg', 'webp'] }] });
    if (r.canceled) return;
    fs.mkdirSync(instance(name), { recursive: true }); fs.copyFileSync(r.filePaths[0], path.join(instance(name), 'falak-bg'));
  },
  folder: ({ name }) => { fs.mkdirSync(instance(name), { recursive: true }); return shell.openPath(instance(name)); },
  launch: async a => { if (running) throw new Error('اللعبة شغالة'); running = true; try { await launch(a); } catch (e) { running = false; throw e; } }
};

if (!app.requestSingleInstanceLock({ args: cmdArgs })) app.quit();
else app.whenReady().then(() => {
  for (const [k, f] of Object.entries(api)) ipcMain.handle(k, async (_e, a) => {
    try { return { ok: await f(a) }; } catch (e) { return { error: e.message || String(e) }; }
    finally { if (tray && !['settings', 'search', 'versions'].includes(k)) updateTray(); }
  });
  win = new BrowserWindow({ width: 1100, height: 700, minWidth: 940, minHeight: 620, autoHideMenuBar: true, backgroundColor: '#0d1020',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true } });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', e => e.preventDefault());
  win.loadFile(path.join(__dirname, 'index.html'));
  win.on('close', e => { const s = settings(); if (!quitting && s.tray && s.keep) { e.preventDefault(); win.hide(); } });
  try { updateTray(); } catch (e) { console.error(e); }
  try { installCommand(); } catch (e) { console.error(e); }
  if (app.isPackaged) {
    autoUpdater.on('download-progress', p => send(`تحديث اللانشر: ${Math.round(p.percent)}/100`));
    autoUpdater.on('update-downloaded', async i => {
      const { response } = await dialog.showMessageBox(win, { message: `التحديث ${i.version} جاهز`, buttons: ['أعد التشغيل الآن', 'بعدين'], cancelId: 1 });
      if (response === 0 && !running) { quitting = true; autoUpdater.quitAndInstall(); }
    });
    autoUpdater.checkForUpdates().catch(e => send('ما قدرت أشيّك على التحديثات: ' + e.message));
  }
});
app.on('second-instance', (_e, _argv, _cwd, data) => { if (data?.args?.length) ui('args', data.args); else showWin(); });
app.on('before-quit', () => { quitting = true; });
app.on('window-all-closed', () => app.quit());
