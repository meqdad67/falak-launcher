// خلفية بستايل المكعبات بإضاءة تشبه الشيدرز، وكل إصدار له منظر ثابت خاص فيه
function drawScene(cv, seed) {
  let n = 2166136261; for (const c of seed) n = Math.imul(n ^ c.charCodeAt(0), 16777619) >>> 0;
  const rnd = () => (n = (Math.imul(n, 1664525) + 1013904223) >>> 0) / 4294967296;
  const B = [ // سماء فوق، أفق، عشب، تراب، ورق، ماء
    ['#2b4a8f','#ffb36b','#6fbf3f','#8a5a36','#2f7d3a','#2f7fc4'],
    ['#6d7fd0','#ffd3df','#7ccc52','#8d6040','#f59ac4','#45a6d8'],
    ['#4d78b8','#dcecff','#eef6ff','#77736f','#3f6e5a','#6aa9dc'],
    ['#3f87d6','#ffe2a0','#e8cf85','#c29a5c','#4f9440','#259fb5'],
    ['#1d1238','#8a4fc4','#5d5a78','#3d3a52','#b77cf0','#27c4c9']][n % 5];
  const g = cv.getContext('2d'), W = cv.width = 1280, H = cv.height = 720, w = 30;
  const rgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
  const sky = rgb(B[1]), [top, dirt, leaf, water] = B.slice(2).map(rgb);
  const col = (c, l, f) => `rgb(${c.map((v, i) => Math.min(255, v * l * [1.08, 1, .9][i]) * (1 - f) + sky[i] * f | 0)})`;
  const poly = (p, c) => { g.fillStyle = c; g.beginPath(); p.forEach(q => g.lineTo(...q)); g.fill(); };
  const grad = (y0, y1, a, b) => { const q = g.createLinearGradient(0, y0, 0, y1); q.addColorStop(0, a); q.addColorStop(1, b); return q; };
  g.fillStyle = grad(0, 330, B[0], B[1]); g.fillRect(0, 0, W, H);
  g.fillStyle = '#fff6d5'; g.shadowColor = '#ffd98a'; g.shadowBlur = 90; g.fillRect(190, 90, 80, 80); g.shadowBlur = 0;
  g.fillStyle = '#ffffff55';
  for (let k = 0; k < 7; k++) { const x = rnd() * W, y = 40 + rnd() * 150; g.fillRect(x, y, 150, 22); g.fillRect(x + 30, y - 20, 80, 22); }
  for (const [base, f] of [[330, .55], [390, .3]]) {
    let h = 110; const pts = [[0, H]];
    for (let x = 0; x <= W; x += 40) { h = Math.max(20, Math.min(190, h + (rnd() - .5) * 90)); pts.push([x, base - h], [x + 40, base - h]); }
    poly([...pts, [W, H]], col(rgb(B[0]), 1.1, f));
  }
  const p = [rnd() * 9, rnd() * 9, rnd() * 9];
  const height = (i, j) => Math.abs(i - 9) < 4 && Math.abs(j - 3) < 4 ? 2 : Math.max(0, Math.round(1.7 + 2.2 * Math.sin(i / 5 + p[0]) * Math.cos(j / 4 + p[1]) + 1.6 * Math.sin((i - j) / 7 + p[2])));
  const cube = (x, y, s, d, c, side, l, f, cap) => {
    const L = [[x - s, y + s / 2], [x, y + s]], R = [[x, y + s], [x + s, y + s / 2]];
    for (const [e, k] of [[L, .72], [R, .5]]) {
      poly([...e, [e[1][0], e[1][1] + d], [e[0][0], e[0][1] + d]], col(side, l * k, f));
      if (cap) poly([...e, [e[1][0], e[1][1] + s / 4], [e[0][0], e[0][1] + s / 4]], col(c, l * k, f));
    }
    poly([[x, y], [x + s, y + s / 2], [x, y + s], [x - s, y + s / 2]], col(c, l, f));
  };
  for (let s = 2; s < 46; s++) for (let dx = -23; dx <= 23; dx++) {
    if ((s + dx) & 1) continue;
    const i = (s + dx) / 2, j = (s - dx) / 2, real = height(i, j), h = Math.max(1, real), wet = real < 1;
    const x = W / 2 + dx * w, y = 300 + s * w / 2 - h * w * .8, f = Math.max(0, .75 - s / 22);
    let l = .94 + rnd() * .14;
    for (let k = 1; k < 5; k++) if (height(i - k, j) > h + k * .6) { l *= .68; break; }
    cube(x, y, w, h * w * .8 + w, wet ? water : top, wet ? water : dirt, wet ? l * 1.1 : l, f, !wet);
    if (wet) { if (rnd() < .3) { g.fillStyle = '#ffffff66'; g.fillRect(x - 9, y + w / 2, 18, 2); } continue; }
    for (let k = 0; k < 4; k++) { g.fillStyle = k & 1 ? '#ffffff1c' : '#0000001c'; g.fillRect(x + (rnd() - .5) * w, y + w * (.25 + rnd() * .4), 6, 3); }
    if (rnd() < .06 && !(Math.abs(i - 9) < 5 && Math.abs(j - 3) < 5)) {
      for (let k = 1; k < 4; k++) cube(x, y - k * 17, w * .35, 17, dirt, dirt, .8, f);
      for (const [a, b] of [[0, 4], [-1, 3], [1, 3], [0, 3], [0, 5]]) cube(x + a * w * .7, y - b * 21, w * .75, w * .7, leaf, leaf, .9 + rnd() * .25, f);
    }
  }
  // بيت بنوافذ مضيئة وفوانيس
  const hx = W / 2 + 6 * w, hy = 300 + 12 * w / 2 - 2 * w * .8;
  const block = (a, b, z, c, s = w) => cube(hx + (a - b) * w, hy + (a + b) * w / 2 - z * w, s, w, c, c, 1, .08);
  for (let z = 1; z <= 3; z++) for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) block(a, b, z, z === 1 ? [125, 125, 135] : [176, 122, 70]);
  for (let r = 2, z = 4; r >= 0; r--, z++) for (let a = -r; a <= r; a++) for (let b = -r; b <= r; b++) block(a, b, z, [168, 62, 58]);
  const light = (x, y, sx, sy) => { g.shadowColor = '#ffb640'; g.shadowBlur = 35; g.fillStyle = '#ffe08a'; g.fillRect(x, y, sx, sy); g.shadowBlur = 0; };
  light(hx - 44, hy + 3, 14, 18); light(hx + 30, hy + 3, 14, 18);
  for (const [dx, dy] of [[-170, 70], [150, 110], [-60, 160], [330, 40]]) { g.fillStyle = '#3b2a1e'; g.fillRect(hx + dx, hy + dy, 6, 38); light(hx + dx - 4, hy + dy - 12, 14, 14); }
  g.globalCompositeOperation = 'screen';
  for (let k = 0; k < 6; k++) poly([[230, 130], [260 + k * 210, H], [360 + k * 210, H]], '#ffd28a14');
  const sun = g.createRadialGradient(230, 130, 0, 230, 130, 700); sun.addColorStop(0, '#ffcf8066'); sun.addColorStop(1, '#0000');
  g.fillStyle = sun; g.fillRect(0, 0, W, H);
  g.globalCompositeOperation = 'source-over';
  g.fillStyle = grad(H * .55, H, '#0000', '#05070fcc'); g.fillRect(0, 0, W, H);
}
