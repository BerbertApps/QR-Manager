# QR Manager — QR Code dinâmico

<!-- forcar-novo-deploy-vercel-20261127 -->

Aplicativo local para criar QR Codes dinâmicos: você imprime uma vez e pode trocar o destino depois, sem reimprimir. Inclui tipos prontos (link, WhatsApp, Instagram, Google Review, Wi-Fi, texto e QR virgem), painel de edição, contador de leituras e folha A4 para impressão.

## Como usar

1. Instale o Node.js 18 ou superior.
2. Na pasta do projeto, execute:

```powershell
npm start
```

3. Abra **http://localhost:3000** no navegador.

Não há dependências para instalar (`npm install` não é necessário). Sem variáveis de ambiente, os dados ficam em `data/codes.json`; com Supabase configurado, passam a ser salvos no Postgres.

## Como funciona o dinamismo

O QR Code impresso aponta para o endereço do servidor, por exemplo:

```
http://localhost:3000/r/7KD2M9
```

Ao escanear, o servidor redireciona para o destino configurado no painel e registra a leitura. Como o destino fica no servidor (e não gravado na imagem), você pode alterá-lo quando quiser.

> **Importante:** para que o QR funcione em outros celulares, eles precisam conseguir acessar esse endereço. Em testes locais, use o IP da máquina na rede (`http://192.168.x.x:3000`) em vez de `localhost`. Para uso público, hospede o servidor e configure a URL:
>
> ```powershell
> $env:PUBLIC_BASE_URL = "https://seu-dominio.com"
> npm start
> ```
>
> Também é possível usar túneis como Cloudflare Tunnel, ngrok etc.

## Deploy no Vercel (com Supabase)

O filesystem do Vercel é temporário e somente leitura, então `data/codes.json` não funciona lá. O projeto usa funções serverless (`api/[...path].js`) e salva os QRs no Supabase Postgres.

### 1. Tabela no Supabase

No projeto Supabase, abra **SQL Editor** e execute:

```sql
create table if not exists public.qr_codes (
  id text primary key,
  name text not null default '',
  type text not null,
  target text not null default '',
  content text not null default '',
  active boolean not null default true,
  style jsonb not null default '{}'::jsonb,
  created_at bigint not null,
  scans integer not null default 0,
  history jsonb not null default '[]'::jsonb
);
create index if not exists qr_codes_created_at_idx on public.qr_codes (created_at desc);
alter table public.qr_codes enable row level security;
```

### 2. Variáveis no Vercel

Em **Settings → Environment Variables**, adicione (Production/Preview/Development):

| Variável | Valor |
|---|---|
| `SUPABASE_URL` | `https://<ref>.supabase.co` |
| `SUPABASE_SERVICE_ROLE_KEY` | chave **`service_role` legada** do projeto (começa com `eyJ...`, somente no servidor) |
| `QR_BASE_URL` | `https://seu-projeto.vercel.app` (ou seu domínio) |

> Use a chave **service_role legada** (`eyJ...`). As chaves novas `sb_secret_...` e `sb_publishable_...` retornam `401` na REST usada por este projeto.

### 3. Deploy

Faça o deploy normalmente a partir do repositório GitHub. O `vercel.json` define `outputDirectory: public` e redireciona `/r/:id` para `/api/r/:id`. Teste `/api/config`, crie um QR, recarregue a página e abra o link `/r/ID`.

> QRs criados antes do banco não podem ser recuperados: recrie e reimprima-os com a URL final.

### Tipos de QR

| Tipo | Comportamento |
|---|---|
| Link, WhatsApp, Instagram, Google Review | Dinâmicos — o destino pode ser alterado depois |
| QR virgem | Dinâmico — criado sem destino, ativado depois no painel |
| Pix | Estático — gera o código EMV (com CRC) a partir da chave, nome, cidade, valor opcional e TXID |
| Wi-Fi e Texto | Estáticos — o conteúdo vai gravado dentro do QR (não é possível alterar depois) |

## Recursos

- Criação com prévia em tempo real e personalização (cores, tamanho, borda, correção de erro e logo).
- Molduras e etiquetas: cinco modelos (sem moldura, cartão, etiqueta, selo e minimal) com cores, borda, cantos, espaçamento, título e rodapé configuráveis. A mesma moldura aparece na prévia, no PNG e na folha A4.
- Download da imagem em PNG.
- Painel com busca, filtro, edição, ativação/desativação, exclusão e cópia do link.
- Estatísticas com períodos de 7, 15, 30, 90 dias e todo o período: leituras, média, pico, crescimento vs. período anterior, QRs mais lidos, origens, tipos, horários, dias da semana e leituras recentes.
- Folha A4 com vários QRs prontos para recortar e imprimir.
- Backup e restauração em JSON.

## Estrutura

```
server.js          Servidor HTTP para uso local (sem dependências)
lib/store.js       Persistência: Supabase Postgres ou arquivo local
lib/api.js         Regras da API e do redirecionamento
api/               Funções serverless explícitas (config, stats, codes, r, etc.)
vercel.json        Configuração do deploy
public/index.html  Interface
public/styles.css  Estilos
public/app.js      Lógica da interface e geração dos QRs
public/qrcode.js   Biblioteca QR Code Generator (MIT, Kazuhiko Arase)
data/codes.json    Dados salvos automaticamente (criado ao usar)
```

## Variáveis de ambiente

| Variável | Descrição | Padrão |
|---|---|---|
| `PORT` | Porta do servidor local | `3000` |
| `QR_BASE_URL` | URL pública usada nos QRs no Vercel (ex.: `https://seu-projeto.vercel.app`) | Detectada automaticamente pela requisição |
| `PUBLIC_BASE_URL` | Alternativa a `QR_BASE_URL` (compatibilidade) | — |
| `SUPABASE_URL` | URL do projeto Supabase | — (usa arquivo local) |
| `SUPABASE_SERVICE_ROLE_KEY` | Chave service_role (somente servidor) | — (usa arquivo local) |
