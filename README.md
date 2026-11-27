# QR Manager — QR Code dinâmico

Aplicativo local para criar QR Codes dinâmicos: você imprime uma vez e pode trocar o destino depois, sem reimprimir. Inclui tipos prontos (link, WhatsApp, Instagram, Google Review, Wi-Fi, texto e QR virgem), painel de edição, contador de leituras e folha A4 para impressão.

## Como usar

1. Instale o Node.js 18 ou superior.
2. Na pasta do projeto, execute:

```powershell
npm start
```

3. Abra **http://localhost:3000** no navegador.

Não há dependências para instalar (`npm install` não é necessário). Sem variáveis de ambiente, os dados ficam em `data/codes.json`; com Upstash configurado, passam a ser salvos no Redis.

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

## Deploy no Vercel (com Upstash Redis)

O filesystem do Vercel é temporário e somente leitura, então `data/codes.json` não funciona lá. O projeto usa funções serverless (`api/[...path].js`) e salva os QRs no Upstash.

1. Crie um banco Redis gratuito em **https://console.upstash.com/** e copie a URL REST e o token.
2. No Vercel, em **Settings → Environment Variables**, adicione (Production/Preview/Development):

| Variável | Valor |
|---|---|
| `UPSTASH_REDIS_REST_URL` | URL REST do Upstash |
| `UPSTASH_REDIS_REST_TOKEN` | Token REST do Upstash |
| `QR_BASE_URL` | `https://seu-projeto.vercel.app` (ou seu domínio) |

3. Faça o deploy normalmente a partir do repositório GitHub. O `vercel.json` define `outputDirectory: public` e redireciona `/r/:id` para `/api/r/:id`.
4. Teste `/api/config`, crie um QR, recarregue a página e abra o link `/r/ID`.

> QRs criados antes do banco não podem ser recuperados: recrie e reimprima-os com a URL final.

### Tipos de QR

| Tipo | Comportamento |
|---|---|
| Link, WhatsApp, Instagram, Google Review | Dinâmicos — o destino pode ser alterado depois |
| QR virgem | Dinâmico — criado sem destino, ativado depois no painel |
| Wi-Fi e Texto | Estáticos — o conteúdo vai gravado dentro do QR (não é possível alterar depois) |

## Recursos

- Criação com prévia em tempo real e personalização (cores, tamanho, borda, correção de erro e logo).
- Download da imagem em PNG.
- Painel com busca, filtro, edição, ativação/desativação, exclusão e cópia do link.
- Estatísticas: total de QRs, ativos, leituras, média e gráfico dos últimos 7 dias.
- Folha A4 com vários QRs prontos para recortar e imprimir.
- Backup e restauração em JSON.

## Estrutura

```
server.js          Servidor HTTP para uso local (sem dependências)
lib/store.js       Persistência: Upstash Redis ou arquivo local
lib/api.js         Regras da API e do redirecionamento
api/[...path].js   Função serverless do Vercel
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
| `UPSTASH_REDIS_REST_URL` | URL REST do banco Upstash | — (usa arquivo local) |
| `UPSTASH_REDIS_REST_TOKEN` | Token REST do banco Upstash | — (usa arquivo local) |
