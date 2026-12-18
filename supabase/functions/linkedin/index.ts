// ============================================================
// Função "linkedin" (Supabase Edge Function)
// Agenda posts na página da Casa Oliveira no LinkedIn pelo Buffer
// (plano grátis, API oficial do Buffer). Quem chama é o robô do
// GitHub (.github/workflows/linkedin.yml), identificado pelo
// crachá oficial do GitHub (OIDC). Ninguém mais consegue usar.
// Ao criar, DESLIGUE "Verify JWT".
//
// Segredo (Edge Functions > Secrets):
//   BUFFER_API_KEY   chave criada em Buffer > Configurações > API
//
// Campo "acao" no formulário:
//   canal     confere a chave e mostra a página conectada
//   agendar   recebe texto, data (ISO, UTC), arquivo (imagem ou PDF)
//             e titulo (para PDF); sobe o arquivo e agenda o post
// ============================================================
import { createRemoteJWKSet, jwtVerify } from 'npm:jose@5.9.6';

const REPO = 'bernardodeoliveirapalma/casaoliveira-sistema';
const API = 'https://api.buffer.com';
const JWKS = createRemoteJWKSet(new URL('https://token.actions.githubusercontent.com/.well-known/jwks'));
const json = (b: unknown, s = 200) =>
  new Response(JSON.stringify(b), { status: s, headers: { 'Content-Type': 'application/json; charset=utf-8' } });

async function autorizado(req: Request) {
  const t = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  if (!t) return false;
  try {
    const { payload } = await jwtVerify(t, JWKS, {
      issuer: 'https://token.actions.githubusercontent.com',
      audience: 'casaoliveira-linkedin',
    });
    return payload.repository === REPO;
  } catch {
    return false;
  }
}

const chave = () => {
  const k = Deno.env.get('BUFFER_API_KEY') || '';
  if (!k) throw new Error('Chave do Buffer (BUFFER_API_KEY) não cadastrada');
  return k;
};

async function gql(query: string, variables: Record<string, unknown> = {}) {
  const r = await fetch(API, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${chave()}` },
    body: JSON.stringify({ query, variables }),
  });
  const j = await r.json();
  if (!r.ok || j.errors) throw new Error(`Buffer: ${JSON.stringify(j.errors || j).slice(0, 400)}`);
  return j.data;
}

async function canal() {
  const d = await gql('query { account { organizations { id name } } }');
  const orgs = d.account.organizations as { id: string; name: string }[];
  for (const o of orgs) {
    const c = await gql('query($o: String!) { channels(input: { organizationId: $o }) { id name service type } }', { o: o.id });
    const li = (c.channels as { id: string; name: string; service: string; type: string }[]).find((x) => x.service === 'linkedin');
    if (li) return { organizationId: o.id, canal: li };
  }
  throw new Error('Nenhuma página do LinkedIn conectada no Buffer');
}

// Escreve um objeto como literal GraphQL (enums sem aspas).
function lit(v: unknown, enums: string[], k = ''): string {
  if (Array.isArray(v)) return `[${v.map((x) => lit(x, enums)).join(',')}]`;
  if (v && typeof v === 'object') return `{${Object.entries(v).map(([a, b]) => `${a}:${lit(b, enums, a)}`).join(',')}}`;
  if (typeof v === 'string' && enums.includes(k)) return v;
  return JSON.stringify(v);
}

const b64 = (s: string) => btoa(String.fromCharCode(...new TextEncoder().encode(s)));

async function subir(arquivo: File, organizationId: string) {
  const bytes = new Uint8Array(await arquivo.arrayBuffer());
  const r = await fetch('https://uploads.buffer.com/uploads', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${chave()}`,
      'Tus-Resumable': '1.0.0',
      'Content-Type': 'application/offset+octet-stream',
      'Upload-Length': String(bytes.length),
      'Upload-Metadata': `filename ${b64(arquivo.name)},organizationId ${b64(organizationId)}`,
    },
    body: bytes,
  });
  const t = await r.text();
  if (r.status !== 201) throw new Error(`Buffer upload ${r.status}: ${t.slice(0, 300)}`);
  return JSON.parse(t) as { id: string; type: string };
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json({ erro: 'use POST' }, 405);
  if (!(await autorizado(req))) return json({ erro: 'não autorizado' }, 401);
  try {
    const f = await req.formData();
    const acao = String(f.get('acao') || '');
    const { organizationId, canal: li } = await canal();
    if (acao === 'canal') return json({ ok: true, pagina: li.name, tipo: li.type });
    if (acao !== 'agendar') return json({ erro: 'acao desconhecida' }, 400);
    const texto = String(f.get('texto') || '');
    const data = String(f.get('data') || '');
    if (!texto || !data) return json({ erro: 'faltam texto ou data' }, 400);
    const assets: unknown[] = [];
    const arq = f.get('arquivo');
    if (arq instanceof File && arq.size) {
      const a = await subir(arq, organizationId);
      assets.push(a.type === 'document' ? { document: { id: a.id, title: String(f.get('titulo') || 'Casa Oliveira') } } : { image: { id: a.id } });
    }
    const i = { channelId: li.id, text: texto, schedulingType: 'automatic', mode: 'customScheduled', dueAt: data, assets };
    const r = await gql(`mutation { createPost(input: ${lit(i, ['schedulingType', 'mode'])}) {
        ... on PostActionSuccess { post { id dueAt } }
        ... on MutationError { message } } }`);
    if (r.createPost.message) throw new Error(`Buffer: ${r.createPost.message}`);
    return json({ ok: true, post: r.createPost.post });
  } catch (e) {
    return json({ erro: (e as Error).message }, 500);
  }
});
