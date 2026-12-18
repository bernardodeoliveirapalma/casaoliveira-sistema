# Rotina semanal · LinkedIn da Casa Oliveira

Página: linkedin.com/company/casaoliveiracuradoria. Publicação pelo Buffer (plano grátis).
Uma execução por semana (domingo) prepara os 3 posts da PRIMEIRA semana futura que ainda não tem posts em conteudo-linkedin/agendados/ (confira as datas no post.json de cada pasta; se a semana seguinte já estiver agendada, prepare a outra). Nunca agende duas vezes a mesma data.

## Grade
- Terça 8h30 (11:30Z) · Mercado de Florianópolis: um dado ou notícia pública da região e a nossa leitura (o que muda para quem compra e para quem vende). Imagem: card (tipo "card").
- Quarta 8h30 · Guia da curadoria: um ensinamento prático (pré-lançamento, terreno, documentação até a escritura, avaliação, erros comuns). Carrossel em PDF (tipo "carrossel", 4 a 6 lâminas).
- Quinta 8h30 · Bastidores e visão: quem somos e como trabalhamos (Ane com mais de 16 anos no alto padrão, mãe e filho, Estância Arcari, curadoria). Foto própria da pasta conteudo-linkedin/fotos/ (nunca banco de imagem) ou card.
Nunca repetir tema, abertura ou formato de texto de semanas anteriores (ver conteudo-linkedin/agendados/).

## Dados (regra de Bernardo, inegociável)
- Nunca notícia falsa. Todo número vem do levantamento MAIS RECENTE (ex.: FipeZap do último mês), conferido na fonte original, com fonte e mês escritos no post e no card.
- Na dúvida, não publicar o dado: trocar o tema da terça por um guia sem número.
- Nunca dizer que fomos citados na imprensa. Nunca expor cliente, endereço ou valor de imóvel nosso.

## Voz e forma
- "Nós", calma, conselheira, frases curtas. Sem ponto de exclamação, sem travessão (— ou –), sem emoji, sem negrito.
- Evitar: imperdível, promoção, oferta, corra, barganha, melhor preço.
- Serviços: compra, venda, pré-lançamentos, terreno e construção, documentação até a escritura. Locação só como "intermediamos locação", nunca "administração".
- Texto: português primeiro (600 a 1.300 caracteres), depois uma linha "· · ·" e a versão em inglês. Termina com "Ane & Bernardo, Casa Oliveira". Sem link no texto.

## Como montar (por post)
1. Pasta conteudo-linkedin/fila/AAAA-MM-DD-tema/ com post.json:
   {"texto": "...", "data": "AAAA-MM-DDT11:30:00Z", "arquivo": "imagem.png | documento.pdf | foto.jpg", "titulo": "título do PDF (só carrossel)"}
2. Para card ou carrossel: desenho.json na mesma pasta e `node conteudo-linkedin/desenhar.js <pasta>` (precisa de playwright), depois apagar desenho.json.
3. Commit e push no branch claude/project-thread-pe3c8m. O robô (.github/workflows/linkedin.yml) agenda no Buffer e move a pasta para agendados/.
4. Conferir o resultado da execução do robô. Se falhar, ler o log e corrigir.
