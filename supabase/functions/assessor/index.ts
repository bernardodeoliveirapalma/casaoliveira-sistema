// ============================================================
// Função "assessor" (Supabase Edge Function)
// Todo dia de manhã manda para Bernardo as tarefas do dia (e as
// atrasadas) que estão no ClickUp. Canal padrão: e-mail pelo Brevo
// (grátis). O WhatsApp fica pronto, mas a Meta cobra por mensagem e
// exige cartão cadastrado (decisão de Bernardo em 25/11: e-mail).
//
// Quem chama: o robô do GitHub (.github/workflows/assessor.yml),
// todo dia às 7h (Brasília). Ao criar, DESLIGUE "Verify JWT".
//
// Endereços (abrir no navegador):
//   .../functions/v1/assessor?acao=preparar  envia o modelo "resumo_do_dia" para a Meta aprovar
//   .../functions/v1/assessor?acao=status    mostra se o modelo já foi aprovado
//   .../functions/v1/assessor?acao=entrega   mostra se o último resumo foi entregue
//   .../functions/v1/assessor?acao=teste     manda o resumo agora (até 3 testes por dia)
//   .../functions/v1/assessor                envio do dia (só 1 por dia, entre 5h e 12h)
// Nenhum endereço mostra as tarefas na tela: elas só vão para o e-mail (ou WhatsApp).
//
// Segredos (Edge Functions > Secrets):
//   CLICKUP_TOKEN   chave pessoal do ClickUp (começa com pk_)
//   ASSESSOR_CANAL  (opcional) 'email' (padrão) ou 'whatsapp'
//   ASSESSOR_EMAIL  (opcional) e-mail que recebe; padrão EMAIL_RESPOSTA (o Gmail de vocês)
//   ASSESSOR_PARA   WhatsApp que recebe, só para o canal whatsapp, ex.: +5548999999999
//   ASSESSOR_NOME   (opcional) nome no "Bom dia", padrão Bernardo
//   ASSESSOR_DESDE  (opcional) ignora tarefas que venceram antes deste dia, padrão 2026-11-23
// Usa também os que já existem: BREVO_API_KEY, EMAIL_REMETENTE, EMAIL_RESPOSTA
// (e-mail) e YCLOUD_API_KEY, WA_FROM, WA_WABA_ID (WhatsApp).
// ============================================================
import { createClient } from 'npm:@supabase/supabase-js@2.45.4';

const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
const CLICKUP = Deno.env.get('CLICKUP_TOKEN') || '';
const PARA = Deno.env.get('ASSESSOR_PARA') || '';
const NOME = Deno.env.get('ASSESSOR_NOME') || 'Bernardo';
const YCLOUD = Deno.env.get('YCLOUD_API_KEY') || '';
const FROM = Deno.env.get('WA_FROM') || '';
const WABA = Deno.env.get('WA_WABA_ID') || '';
const MODELO = 'resumo_do_dia';
const CANAL = (Deno.env.get('ASSESSOR_CANAL') || 'email').toLowerCase();
const BREVO = Deno.env.get('BREVO_API_KEY') || '';
const DE = Deno.env.get('EMAIL_REMETENTE') || '';
const EMAIL_PARA = Deno.env.get('ASSESSOR_EMAIL') || Deno.env.get('EMAIL_RESPOSTA') || '';
const FUSO = -3; // Brasília, sem horário de verão
// Tarefas com vencimento antes deste dia são ignoradas (pedido de Bernardo em 23/11/2026:
// o que ficou para trás no ClickUp não entra no resumo).
const DESDE = Deno.env.get('ASSESSOR_DESDE') || '2026-11-23';
const DESDE_MS = Date.parse(DESDE + 'T00:00:00.000Z') - FUSO * 3600_000;

const json = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b, null, 2), { status, headers: { 'Content-Type': 'application/json; charset=utf-8' } });

// ---------- datas no horário de Brasília ----------
function agoraBR() {
  const d = new Date(Date.now() + FUSO * 3600_000);
  return { dia: d.toISOString().slice(0, 10), hora: d.getUTCHours() };
}
function fimDeHojeMs() {
  const { dia } = agoraBR();
  return Date.parse(dia + 'T23:59:59.999Z') - FUSO * 3600_000;
}
function inicioDeHojeMs() {
  const { dia } = agoraBR();
  return Date.parse(dia + 'T00:00:00.000Z') - FUSO * 3600_000;
}
function horaDe(ms: number) {
  const d = new Date(ms + FUSO * 3600_000);
  const h = d.getUTCHours(), m = d.getUTCMinutes();
  return h + 'h' + (m ? String(m).padStart(2, '0') : '');
}
function diaMes(ms: number) {
  const d = new Date(ms + FUSO * 3600_000);
  return String(d.getUTCDate()).padStart(2, '0') + '/' + String(d.getUTCMonth() + 1).padStart(2, '0');
}

// ---------- ClickUp ----------
async function clickup(path: string) {
  const r = await fetch('https://api.clickup.com/api/v2' + path, { headers: { Authorization: CLICKUP } });
  const corpo = await r.json().catch(() => ({}));
  if (r.status === 401) throw new Error('A chave do ClickUp não funciona mais: gerar uma nova e trocar o segredo CLICKUP_TOKEN');
  if (!r.ok) throw new Error('ClickUp respondeu com erro ' + r.status + ' ' + (corpo?.err || ''));
  return corpo;
}

type Tarefa = { nome: string; vence: number; comHora: boolean; prioridade: number };

async function tarefasDoDia() {
  const eu = (await clickup('/user')).user;
  const times = (await clickup('/team')).teams || [];
  const fim = fimDeHojeMs();
  const lista: Tarefa[] = [];
  const vistas = new Set<string>();
  for (const t of times) {
    for (let page = 0; page < 10; page++) {
      const r = await clickup(`/team/${t.id}/task?page=${page}&subtasks=true&include_closed=false&due_date_lt=${fim}&due_date_gt=${DESDE_MS - 1}&order_by=due_date`);
      for (const k of r.tasks || []) {
        if (vistas.has(k.id)) continue;
        vistas.add(k.id);
        const resp = (k.assignees || []).map((a: any) => a.id);
        // minhas: atribuídas a mim, ou sem ninguém atribuído
        if (resp.length && !resp.includes(eu.id)) continue;
        if (k.status?.type === 'closed' || k.status?.type === 'done') continue;
        if (!k.due_date || Number(k.due_date) < DESDE_MS) continue;
        lista.push({
          nome: String(k.name || '').replace(/\s+/g, ' ').trim(),
          vence: Number(k.due_date),
          comHora: !!k.due_date_time,
          prioridade: Number(k.priority?.orderindex || 9),
        });
      }
      if (r.last_page !== false || !(r.tasks || []).length) break;
    }
  }
  const inicio = inicioDeHojeMs();
  const hoje = lista.filter((t) => t.vence >= inicio).sort((a, b) =>
    (a.comHora === b.comHora ? 0 : a.comHora ? -1 : 1) || a.vence - b.vence || a.prioridade - b.prioridade);
  const atrasadas = lista.filter((t) => t.vence < inicio).sort((a, b) => a.vence - b.vence);
  return { hoje, atrasadas };
}

// O WhatsApp não aceita quebra de linha dentro do texto variável,
// então a lista vem numa linha só, separada por " · ".
function emLinha(ts: Tarefa[], tipo: 'hoje' | 'atrasada', limite: number) {
  if (!ts.length) return tipo === 'hoje' ? 'nenhuma tarefa marcada para hoje' : 'nenhuma';
  const partes: string[] = [];
  let tamanho = 0;
  for (let i = 0; i < ts.length; i++) {
    const t = ts[i];
    const quando = tipo === 'hoje' ? (t.comHora ? ' (' + horaDe(t.vence) + ')' : '') : ' (desde ' + diaMes(t.vence) + ')';
    const item = (i + 1) + '. ' + t.nome.slice(0, 90) + quando;
    if (tamanho + item.length > limite) {
      partes.push('e mais ' + (ts.length - i));
      break;
    }
    partes.push(item);
    tamanho += item.length + 3;
  }
  return partes.join(' · ');
}

// ---------- WhatsApp (YCloud) ----------
async function ycloud(path: string, init: RequestInit = {}) {
  const r = await fetch('https://api.ycloud.com/v2' + path, {
    ...init,
    headers: { 'X-API-Key': YCLOUD, 'Content-Type': 'application/json', ...(init.headers || {}) },
  });
  const corpo = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(corpo?.error?.message || corpo?.message || 'YCloud respondeu com erro ' + r.status);
  return corpo;
}

const TEXTO_MODELO =
  'Bom dia, {{1}}. Estas são as suas tarefas de hoje no ClickUp: {{2}}.\n\nAtrasadas: {{3}}.\n\nTenha um bom dia de trabalho.';

async function prepararModelo() {
  return await ycloud('/whatsapp/templates', {
    method: 'POST',
    body: JSON.stringify({
      wabaId: WABA, name: MODELO, language: 'pt_BR', category: 'UTILITY',
      components: [
        {
          type: 'BODY', text: TEXTO_MODELO,
          example: { body_text: [['Bernardo', '1. Visita no Highlands (10h) · 2. Enviar proposta para cliente', 'nenhuma']] },
        },
        { type: 'BUTTONS', buttons: [{ type: 'URL', text: 'Abrir o ClickUp', url: 'https://app.clickup.com' }] },
      ],
    }),
  });
}

async function statusModelo() {
  const r = await ycloud('/whatsapp/templates?limit=100&filter.wabaId=' + encodeURIComponent(WABA));
  const t = (r.items || []).find((x: any) => x.name === MODELO);
  if (!t) return 'ainda não enviado para a Meta (abra ?acao=preparar)';
  const nomes: Record<string, string> = { APPROVED: 'aprovado', PENDING: 'em análise na Meta', REJECTED: 'recusado', PAUSED: 'pausado', DISABLED: 'desativado' };
  return (nomes[t.status] || t.status) + (t.reason && t.reason !== 'NONE' ? ' (motivo: ' + t.reason + ')' : '') +
    (t.category && t.category !== 'UTILITY' ? ' · a Meta classificou como ' + t.category : '');
}

// ---------- e-mail (Brevo) ----------
const esc = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
const SEMANA = ['domingo', 'segunda-feira', 'terça-feira', 'quarta-feira', 'quinta-feira', 'sexta-feira', 'sábado'];

function montarEmail(hoje: Tarefa[], atrasadas: Tarefa[]) {
  const d = new Date(Date.now() + FUSO * 3600_000);
  const dataLonga = SEMANA[d.getUTCDay()] + ', ' + d.getUTCDate() + ' de ' + MESES[d.getUTCMonth()];
  const fonte = "'Jost', Helvetica, Arial, sans-serif";
  const titulo = "'Cormorant Garamond', Georgia, serif";
  // logo horizontal da marca 2026 (com o emblema), servida pelo painel
  const LOGO = 'https://painel.casaoliveira.site/assets/marca/email/horizontal-verde-email.png';
  const rotulo = (t: string) =>
    `<p style="margin:28px 0 10px;font:400 11px ${fonte};letter-spacing:0.22em;text-transform:uppercase;color:#6A5745">${t}</p>`;
  const linha = (t: Tarefa, extra: string) =>
    `<tr><td style="padding:12px 0;border-top:1px solid #D6D0C2;font:400 15px/1.5 ${fonte};color:#3B2C20">${esc(t.nome)}</td>` +
    `<td style="padding:12px 0 12px 16px;border-top:1px solid #D6D0C2;font:400 13px ${fonte};color:#6A5745;text-align:right;white-space:nowrap">${extra}</td></tr>`;
  const tabela = (ts: Tarefa[], f: (t: Tarefa) => string) =>
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse">${ts.map((t) => linha(t, f(t))).join('')}</table>`;
  const vazio = (t: string) => `<p style="margin:0;font:400 15px ${fonte};color:#6A5745">${t}</p>`;

  const html =
    `<div style="background:#F2F0EB;padding:32px 16px">` +
    `<div style="max-width:560px;margin:0 auto;background:#F2F0EB">` +
    `<img src="${LOGO}" width="280" height="54" alt="Casa Oliveira" style="display:block;border:0;width:280px;height:54px">` +
    `<p style="margin:24px 0 0;font:400 11px ${fonte};letter-spacing:0.22em;text-transform:uppercase;color:#3E4A36">Assessor Bernardo</p>` +
    `<p style="margin:16px 0 0;font:400 26px/1.3 ${titulo};color:#111F0E">Bom dia, ${esc(NOME)}.</p>` +
    `<p style="margin:6px 0 0;font:400 15px ${fonte};color:#6A5745">${dataLonga}</p>` +
    rotulo('Tarefas de hoje · ' + hoje.length) +
    (hoje.length ? tabela(hoje, (t) => (t.comHora ? horaDe(t.vence) : 'hoje')) : vazio('Nenhuma tarefa marcada para hoje.')) +
    (atrasadas.length ? rotulo('Atrasadas · ' + atrasadas.length) + tabela(atrasadas, (t) => 'desde ' + diaMes(t.vence)) : '') +
    `<p style="margin:32px 0 0"><a href="https://app.clickup.com" style="display:inline-block;background:#3E4A36;color:#F2F0EB;text-decoration:none;font:400 14px ${fonte};padding:16px 28px;border-radius:24px">Abrir o ClickUp</a></p>` +
    `<p style="margin:32px 0 0;font:400 12px ${fonte};color:#6A5745">Resumo automático das suas tarefas no ClickUp.</p>` +
    `</div></div>`;

  const texto = [
    `Bom dia, ${NOME}.`, dataLonga, '',
    `Tarefas de hoje (${hoje.length}):`,
    ...(hoje.length ? hoje.map((t) => '- ' + t.nome + (t.comHora ? ' (' + horaDe(t.vence) + ')' : '')) : ['Nenhuma tarefa marcada para hoje.']),
    ...(atrasadas.length ? ['', `Atrasadas (${atrasadas.length}):`, ...atrasadas.map((t) => '- ' + t.nome + ' (desde ' + diaMes(t.vence) + ')')] : []),
    '', 'Abrir o ClickUp: https://app.clickup.com',
  ].join('\n');

  const assunto = hoje.length
    ? `Suas tarefas de hoje · ${hoje.length}` + (atrasadas.length ? ` · ${atrasadas.length} atrasada${atrasadas.length > 1 ? 's' : ''}` : '')
    : 'Nenhuma tarefa para hoje';
  return { html, texto, assunto };
}

async function enviarEmail(hoje: Tarefa[], atrasadas: Tarefa[]) {
  const m = montarEmail(hoje, atrasadas);
  const r = await fetch('https://api.brevo.com/v3/smtp/email', {
    method: 'POST',
    headers: { 'api-key': BREVO, 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({
      sender: { name: 'Assessor Bernardo', email: DE },
      to: [{ email: EMAIL_PARA, name: NOME }],
      subject: m.assunto, htmlContent: m.html, textContent: m.texto,
      tags: ['assessor'],
    }),
  });
  const corpo = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error('Brevo: ' + (corpo?.message || 'erro ' + r.status));
  return String(corpo.messageId || '');
}

async function enviarResumo() {
  const { hoje, atrasadas } = await tarefasDoDia();
  if (CANAL !== 'whatsapp') {
    const id = await enviarEmail(hoje, atrasadas);
    return { hoje: hoje.length, atrasadas: atrasadas.length, canal: 'email', mensagem: id };
  }
  const r = await ycloud('/whatsapp/messages', {
    method: 'POST',
    body: JSON.stringify({
      from: FROM, to: '+' + PARA.replace(/\D/g, ''), type: 'template',
      template: {
        name: MODELO, language: { code: 'pt_BR' },
        components: [{
          type: 'body', parameters: [
            { type: 'text', text: NOME },
            { type: 'text', text: emLinha(hoje, 'hoje', 650) },
            { type: 'text', text: emLinha(atrasadas, 'atrasada', 250) },
          ],
        }],
      },
    }),
  });
  return { hoje: hoje.length, atrasadas: atrasadas.length, canal: 'whatsapp', mensagem: r.id };
}

async function registrar(tipo: string, ok: boolean, detalhe: string) {
  await db.from('assessor_envios').insert({ dia: agoraBR().dia, tipo, ok, detalhe: detalhe.slice(0, 300) });
}
async function contar(tipo: string, soOk = true) {
  let q = db.from('assessor_envios').select('id', { head: true, count: 'exact' }).eq('dia', agoraBR().dia).eq('tipo', tipo);
  if (soOk) q = q.eq('ok', true);
  const { count, error } = await q;
  if (error) throw new Error('Tabela assessor_envios não encontrada: rodar o SQL 13');
  return count || 0;
}


// ---------- tarefas repetidas no ClickUp (pedido de Bernardo em 14/12/2026) ----------
// Copia o padrão das tarefas que se repetem e cria uma por dia até ATE.
// Idempotente: se já existe a tarefa com o mesmo nome no mesmo dia, pula.
// Todo dia: POST CASA OLIVEIRA (lista Casa Oliveira) e POST EM/ECO (lista Encontros Motor).
// Segunda a sexta: CURSO DIÁRIO CRESCI às 9h (lista Pessoais).
const REPETIDAS = [
  { nome: 'POST CASA OLIVEIRA', lista: 'casa oliveira', dias: [0, 1, 2, 3, 4, 5, 6] },
  { nome: 'POST EM/ECO', lista: 'encontros motor', dias: [0, 1, 2, 3, 4, 5, 6] },
  { nome: 'CURSO DIÁRIO CRESCI', lista: 'pessoais', dias: [1, 2, 3, 4, 5] },
];
const DIA_MS = 86400000;
const diaBR = (ms: number) => new Date(ms + FUSO * 3600_000).toISOString().slice(0, 10);
const meiaNoiteBR = (dia: string) => Date.parse(dia + 'T00:00:00.000Z') - FUSO * 3600_000;
const normal = (t: string) => String(t || '').trim().toUpperCase().replace(/\s+/g, ' ');
const espera = (ms: number) => new Promise((ok) => setTimeout(ok, ms));

async function clickupPost(path: string, corpo: unknown) {
  const r = await fetch('https://api.clickup.com/api/v2' + path, {
    method: 'POST', headers: { Authorization: CLICKUP, 'Content-Type': 'application/json' }, body: JSON.stringify(corpo),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error('ClickUp ' + r.status + ' ' + (j?.err || ''));
  return j;
}

async function listasPorNome() {
  const mapa: Record<string, { id: string; nome: string; caminho: string }> = {};
  for (const t of (await clickup('/team')).teams || []) {
    for (const sp of (await clickup(`/team/${t.id}/space?archived=false`)).spaces || []) {
      for (const f of (await clickup(`/space/${sp.id}/folder?archived=false`)).folders || []) {
        for (const l of f.lists || []) mapa[l.name.trim().toLowerCase()] ??= { id: l.id, nome: l.name, caminho: sp.name + '/' + f.name + '/' + l.name };
      }
      for (const l of (await clickup(`/space/${sp.id}/list?archived=false`)).lists || []) {
        mapa[l.name.trim().toLowerCase()] ??= { id: l.id, nome: l.name, caminho: sp.name + '/' + l.name };
      }
    }
  }
  return mapa;
}

async function tarefasDaLista(listaId: string, de: number, ate: number) {
  const todas: any[] = [];
  for (let page = 0; page < 30; page++) {
    const r = await clickup(`/list/${listaId}/task?page=${page}&include_closed=true&subtasks=true&due_date_gt=${de}&due_date_lt=${ate}`);
    todas.push(...(r.tasks || []));
    if (r.last_page !== false || !(r.tasks || []).length) break;
  }
  return todas;
}

async function lote(previa: boolean, ateDia: string, listaCurso: string) {
  const inicioExec = Date.now();
  const listas = await listasPorNome();
  const hoje = agoraBR().dia;
  const de = meiaNoiteBR(hoje) - 60 * DIA_MS; // olha 60 dias para trás para achar o modelo
  const ate = meiaNoiteBR(ateDia) + DIA_MS;
  const plano: any[] = [];
  const resumo: any[] = [];
  // tarefas de todas as listas envolvidas (o mesmo nome pode estar em mais de uma lista)
  const nomesListas = [...new Set([...REPETIDAS.map((r) => r.lista), listaCurso])];
  const todas: any[] = [];
  for (const n of nomesListas) if (listas[n]) todas.push(...(await tarefasDaLista(listas[n].id, de, ate)));
  for (const rep0 of REPETIDAS) {
    const rep = rep0.nome === 'CURSO DIÁRIO CRESCI' ? { ...rep0, lista: listaCurso } : rep0;
    const l = listas[rep.lista];
    if (!l) { resumo.push({ tarefa: rep.nome, erro: 'lista não encontrada: ' + rep.lista }); continue; }
    const ts = todas.filter((t) => normal(t.name) === rep.nome && t.due_date);
    const existentes = new Set(ts.map((t) => diaBR(Number(t.due_date))));
    const modelo = ts.filter((t) => Number(t.due_date) < meiaNoiteBR(hoje) + DIA_MS)
      .sort((a, b) => Number(b.due_date) - Number(a.due_date))[0] || ts.sort((a, b) => Number(a.due_date) - Number(b.due_date))[0];
    if (!modelo) { resumo.push({ tarefa: rep.nome, lista: l.caminho, erro: 'nenhuma tarefa de exemplo encontrada' }); continue; }
    const vence = Number(modelo.due_date);
    const horaVence = vence - meiaNoiteBR(diaBR(vence));
    const inicio = modelo.start_date ? Number(modelo.start_date) - vence : null;
    let ultimo = '';
    for (const d of existentes) if (d > ultimo) ultimo = d;
    let novas = 0;
    for (let ms = meiaNoiteBR(hoje); ms <= meiaNoiteBR(ateDia); ms += DIA_MS) {
      const dia = diaBR(ms);
      const semana = new Date(dia + 'T12:00:00Z').getUTCDay();
      if (!rep.dias.includes(semana) || existentes.has(dia)) continue;
      const due = meiaNoiteBR(dia) + horaVence;
      plano.push({
        lista: l.id, dia,
        corpo: {
          name: modelo.name,
          ...(modelo.description ? { description: modelo.description } : {}),
          assignees: (modelo.assignees || []).map((a: any) => a.id),
          tags: (modelo.tags || []).map((t: any) => t.name),
          ...(modelo.priority?.id ? { priority: Number(modelo.priority.id) } : {}),
          due_date: due, due_date_time: !!modelo.due_date_time,
          ...(inicio !== null ? { start_date: due + inicio, start_date_time: !!modelo.start_date_time } : {}),
        },
      });
      novas++;
    }
    resumo.push({
      tarefa: modelo.name, lista: l.caminho, ja_existem_ate: ultimo, a_criar: novas,
      modelo: { dia: diaBR(vence), com_hora: !!modelo.due_date_time, hora: modelo.due_date_time ? horaDe(vence) : null,
        responsaveis: (modelo.assignees || []).length, etiquetas: (modelo.tags || []).map((t: any) => t.name), prioridade: modelo.priority?.priority || null,
        tem_descricao: !!modelo.description, tem_inicio: inicio !== null },
    });
  }
  if (previa) return { previa: true, ate: ateDia, total_a_criar: plano.length, resumo };
  plano.sort((a, b) => a.dia.localeCompare(b.dia));
  let criadas = 0;
  const erros: string[] = [];
  for (const p of plano) {
    if (Date.now() - inicioExec > 100_000) break;
    try { await clickupPost(`/list/${p.lista}/task`, p.corpo); criadas++; }
    catch (e) { erros.push(p.dia + ' ' + p.corpo.name + ': ' + (e as Error).message); if (erros.length > 5) break; }
    await espera(700); // limite do ClickUp: 100 por minuto
  }
  return { criadas, faltam: plano.length - criadas, ate: ateDia, erros, resumo };
}

Deno.serve(async (req) => {
  const acao = new URL(req.url).searchParams.get('acao') || 'diario';
  try {
    const faltando = [
      !CLICKUP && 'CLICKUP_TOKEN',
      ...(CANAL === 'whatsapp'
        ? [!PARA && 'ASSESSOR_PARA', !YCLOUD && 'YCLOUD_API_KEY', !FROM && 'WA_FROM', !WABA && 'WA_WABA_ID']
        : [!BREVO && 'BREVO_API_KEY', !DE && 'EMAIL_REMETENTE', !EMAIL_PARA && 'ASSESSOR_EMAIL']),
    ].filter(Boolean);

    if (acao === 'preparar') {
      if (!YCLOUD || !WABA) return json({ ok: false, detalhe: 'Faltam os segredos da YCloud' }, 400);
      try {
        await prepararModelo();
      } catch (e) {
        const msg = String((e as Error).message);
        if (!/exist|duplicate|já/i.test(msg)) throw e;
      }
      return json({ ok: true, detalhe: 'Modelo "resumo_do_dia": ' + (await statusModelo()) });
    }

    if (acao === 'entrega') {
      // situação de entrega do último resumo (só status e erro, nunca o texto)
      const { data } = await db.from('assessor_envios').select('dia, tipo, ok, detalhe, criado_em')
        .order('criado_em', { ascending: false }).limit(1);
      const u = data?.[0];
      if (!u) return json({ ok: true, detalhe: 'Nenhum envio ainda' });
      let id = '', canal = 'whatsapp';
      try { const d = JSON.parse(u.detalhe || '{}'); id = d.mensagem || ''; canal = d.canal || 'whatsapp'; } catch { /* erro gravado como texto */ }
      if (!id) return json({ ok: u.ok, quando: u.criado_em, tipo: u.tipo, detalhe: u.ok ? 'sem id' : u.detalhe });
      if (canal === 'email') {
        const r = await fetch('https://api.brevo.com/v3/smtp/statistics/events?limit=20&messageId=' + encodeURIComponent(id), {
          headers: { 'api-key': BREVO, Accept: 'application/json' },
        });
        const ev = ((await r.json().catch(() => ({}))).events || []).map((e: any) => e.event);
        return json({ ok: true, quando: u.criado_em, tipo: u.tipo, canal, eventos: ev.length ? ev : ['ainda sem eventos (aguarde 1 minuto)'] });
      }
      const m = await ycloud('/whatsapp/messages/' + id);
      return json({
        ok: true, quando: u.criado_em, tipo: u.tipo, situacao: m.status,
        erro: m.errorCode ? m.errorCode + ' ' + (m.errorMessage || '') : null,
        whatsappApiError: m.whatsappApiError || null, para_final: String(m.to || '').slice(-4),
      });
    }

    if (acao === 'lote') {
      if (!CLICKUP) return json({ ok: false, detalhe: 'Falta CLICKUP_TOKEN' }, 400);
      const q = new URL(req.url).searchParams;
      const ateDia = /^\d{4}-\d{2}-\d{2}$/.test(q.get('ate') || '') ? q.get('ate')! : '2027-03-31';
      if (ateDia > '2027-12-31') return json({ ok: false, detalhe: 'Data final longe demais' }, 400);
      const curso = q.get('curso') === 'pessoais' ? 'pessoais' : 'casa oliveira';
      return json({ ok: true, ...(await lote(q.get('previa') !== '0', ateDia, curso)) });
    }

    if (acao === 'status') {
      return json({
        ok: !faltando.length,
        canal: CANAL,
        modelo: CANAL !== 'whatsapp' ? 'não usado (canal e-mail)' : YCLOUD && WABA ? await statusModelo() : 'faltam os segredos da YCloud',
        segredos_faltando: faltando,
        enviado_hoje: (await contar('diario')) > 0,
      });
    }

    if (faltando.length) return json({ ok: false, detalhe: 'Faltam os segredos: ' + faltando.join(', ') }, 400);

    if (acao === 'teste') {
      if ((await contar('teste', false)) >= 3) return json({ ok: false, detalhe: 'Já foram 3 testes hoje. Tente amanhã.' }, 429);
      try {
        const r = await enviarResumo();
        await registrar('teste', true, JSON.stringify(r));
        return json({ ok: true, detalhe: `Enviado por ${r.canal}: ${r.hoje} para hoje, ${r.atrasadas} atrasadas.` });
      } catch (e) {
        await registrar('teste', false, String((e as Error).message));
        throw e;
      }
    }

    // envio do dia: uma vez só, de manhã
    const { hora } = agoraBR();
    if (hora < 5 || hora >= 12) return json({ ok: true, detalhe: 'Fora do horário do resumo (5h às 12h).' });
    if ((await contar('diario')) > 0) return json({ ok: true, detalhe: 'O resumo de hoje já foi enviado.' });
    try {
      const r = await enviarResumo();
      await registrar('diario', true, JSON.stringify(r));
      return json({ ok: true, detalhe: `Resumo enviado: ${r.hoje} para hoje, ${r.atrasadas} atrasadas.` });
    } catch (e) {
      await registrar('diario', false, String((e as Error).message));
      throw e;
    }
  } catch (e) {
    return json({ ok: false, detalhe: String((e as Error).message) }, 500);
  }
});
