// Agenda no Buffer (página Casa Oliveira no LinkedIn) cada pasta em
// conteudo-linkedin/fila/<pasta>/post.json:
//   { "texto": "...", "data": "2026-12-22T11:30:00Z", "arquivo": "imagem.png ou doc.pdf", "titulo": "título do PDF" }
// Depois de agendada, a pasta vai para conteudo-linkedin/agendados/.
const fs = require('fs'), path = require('path'), { execSync } = require('child_process');
const FUNC = 'https://ejyyarsxwpbwntbqewed.supabase.co/functions/v1/linkedin';
const BASE = path.join(__dirname);
async function cracha() {
  const r = await fetch(`${process.env.ACTIONS_ID_TOKEN_REQUEST_URL}&audience=casaoliveira-linkedin`,
    { headers: { Authorization: `Bearer ${process.env.ACTIONS_ID_TOKEN_REQUEST_TOKEN}` } });
  return (await r.json()).value;
}
async function chamar(form) {
  const r = await fetch(FUNC, { method: 'POST', headers: { Authorization: `Bearer ${await cracha()}` }, body: form });
  const j = await r.json().catch(() => ({ erro: `HTTP ${r.status}` }));
  if (!r.ok || j.erro) throw new Error(j.erro || `HTTP ${r.status}`);
  return j;
}
(async () => {
  if (process.env.SO_TESTAR === 'true') {
    const f = new FormData(); f.append('acao', 'canal');
    console.log('Conexão ok:', JSON.stringify(await chamar(f))); return;
  }
  const fila = path.join(BASE, 'fila');
  const pastas = fs.existsSync(fila) ? fs.readdirSync(fila).filter((p) => fs.existsSync(path.join(fila, p, 'post.json'))).sort() : [];
  let feitos = 0, falhas = 0;
  for (const p of pastas) {
    const dir = path.join(fila, p), post = JSON.parse(fs.readFileSync(path.join(dir, 'post.json'), 'utf8'));
    try {
      const f = new FormData();
      f.append('acao', 'agendar'); f.append('texto', post.texto); f.append('data', post.data);
      if (post.titulo) f.append('titulo', post.titulo);
      if (post.arquivo) {
        const b = fs.readFileSync(path.join(dir, post.arquivo));
        const tipo = post.arquivo.endsWith('.pdf') ? 'application/pdf' : post.arquivo.endsWith('.png') ? 'image/png' : 'image/jpeg';
        f.append('arquivo', new Blob([b], { type: tipo }), post.arquivo);
      }
      const r = await chamar(f);
      post.buffer = r.post;
      fs.writeFileSync(path.join(dir, 'post.json'), JSON.stringify(post, null, 2));
      fs.mkdirSync(path.join(BASE, 'agendados'), { recursive: true });
      fs.renameSync(dir, path.join(BASE, 'agendados', p));
      console.log(`Agendado: ${p} para ${post.data}`); feitos++;
    } catch (e) { console.error(`Falhou: ${p}: ${e.message}`); falhas++; }
  }
  if (feitos) {
    execSync('git add -A conteudo-linkedin && git commit -q -m "LinkedIn: ' + feitos + ' post(s) agendado(s) no Buffer" && git push -q', { stdio: 'inherit' });
  }
  if (falhas) process.exit(1);
})();
