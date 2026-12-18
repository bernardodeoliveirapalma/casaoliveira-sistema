// Desenha as imagens dos posts do LinkedIn da Casa Oliveira (1080x1350).
// Uso: node conteudo-linkedin/desenhar.js <pasta-do-post>
// Lê <pasta>/desenho.json e grava imagem.png (tipo "card") ou documento.pdf (tipo "carrossel").
//   card:      { "tipo":"card", "rotulo":"MERCADO DE FLORIANÓPOLIS", "destaque":"R$ 13.747", "apoio":"por metro quadrado", "frase":"...", "fonte":"Fonte: ..." }
//   carrossel: { "tipo":"carrossel", "rotulo":"GUIA DA CURADORIA", "titulo":"...", "subtitulo":"...",
//                "laminas":[{"titulo":"...","texto":"..."}], "fecho":"Curadoria é escolher menos e escolher melhor." }
// Precisa de: npm i --no-save playwright && npx playwright install chromium
const fs = require('fs'), path = require('path'), { chromium } = require('playwright');
const M = 'file://' + path.join(__dirname, 'modelo') + '/';
const css = `@font-face{font-family:Cor;src:url('${M}cormorant-400.woff2')}@font-face{font-family:Jost;src:url('${M}jost.ttf')}
*{margin:0;box-sizing:border-box}body{width:1080px;height:1350px;padding:110px;position:relative;font-family:Jost;font-weight:300}
.g{background:#3E4A36;color:#F2F0EB}.c{background:#F2F0EB;color:#3B2C20}
.lab{font-weight:400;font-size:26px;letter-spacing:.22em;text-transform:uppercase;color:#D6D0C2}.c .lab{color:#6A5745}
h1{font-family:Cor;font-weight:400;font-size:100px;line-height:1.08;margin-top:190px}.c h1{color:#3E4A36}
p{font-size:40px;line-height:1.5;margin-top:50px}.g p{color:#D6D0C2}
hr{border:0;border-top:2px solid #D6D0C2;margin-top:28px}
.logo{position:absolute;bottom:110px;left:50%;transform:translateX(-50%);height:150px}
.foot{position:absolute;bottom:110px;left:110px;font-size:22px}
.big{font-family:Cor;font-size:170px;margin-top:150px;line-height:1}`;
const esc = (s = '') => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');
const logo = `<img class=logo src="${M}assinatura-creme.png">`;
(async () => {
  const dir = path.resolve(process.argv[2]); const d = JSON.parse(fs.readFileSync(path.join(dir, 'desenho.json'), 'utf8'));
  const b = await chromium.launch(); const pg = await b.newPage({ viewport: { width: 1080, height: 1350 } });
  const tmp = path.join(dir, '_p.html');
  const shot = async (html) => { fs.writeFileSync(tmp, `<html><head><meta charset=utf-8><style>${css}</style></head>${html}</html>`);
    await pg.goto('file://' + tmp); await pg.evaluate(() => document.fonts.ready); return pg.screenshot(); };
  if (d.tipo === 'card') {
    fs.writeFileSync(path.join(dir, 'imagem.png'), await shot(`<body class=g><div class=lab>${esc(d.rotulo)}</div><div class=big>${esc(d.destaque)}</div><p style="margin-top:30px">${esc(d.apoio)}</p><hr style="margin-top:60px"><h1 style="font-size:60px;margin-top:50px">${esc(d.frase)}</h1><div class=lab style="position:absolute;bottom:300px;font-size:20px">${esc(d.fonte)}</div>${logo.replace('height:150px', '')}</body>`));
  } else {
    const n = d.laminas.length, pngs = [];
    pngs.push(await shot(`<body class=g><div class=lab>${esc(d.rotulo)}</div><h1>${esc(d.titulo)}</h1><p>${esc(d.subtitulo)}</p>${logo}</body>`));
    for (let i = 0; i < n; i++) pngs.push(await shot(`<body class=c><div class=lab>${String(i + 1).padStart(2, '0')} / ${String(n).padStart(2, '0')}</div><hr><h1>${esc(d.laminas[i].titulo)}</h1><p>${esc(d.laminas[i].texto)}</p><div class="lab foot">Casa Oliveira</div></body>`));
    pngs.push(await shot(`<body class=g><h1>${esc(d.fecho)}</h1><div class=lab style="margin-top:50px">casaoliveira.site</div>${logo}</body>`));
    const html = pngs.map((p) => `<img src="data:image/png;base64,${p.toString('base64')}" style="width:1080px;height:1350px;display:block;page-break-after:always">`).join('');
    fs.writeFileSync(tmp, `<html><body style="margin:0">${html}</body></html>`); await pg.goto('file://' + tmp);
    await pg.pdf({ path: path.join(dir, 'documento.pdf'), width: '1080px', height: '1350px', printBackground: true });
  }
  fs.unlinkSync(tmp); await b.close();
})();
