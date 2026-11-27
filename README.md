# QR Manager — QR Code dinâmico

Aplicativo local para criar QR Codes dinâmicos: você imprime uma vez e pode trocar o destino depois, sem reimprimir. Inclui tipos prontos (link, WhatsApp, Instagram, Google Review, Wi-Fi, texto e QR virgem), painel de edição, contador de leituras e folha A4 para impressão.

## Como usar

1. Instale o Node.js 18 ou superior.
2. Na pasta do projeto, execute:

```powershell
npm start
```

3. Abra **http://localhost:3000** no navegador.

Não há dependências para instalar (`npm install` não é necessário). Os dados ficam salvos em `data/codes.json`.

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
server.js          Servidor HTTP e API (sem dependências)
public/index.html  Interface
public/styles.css  Estilos
public/app.js      Lógica da interface e geração dos QRs
public/qrcode.js   Biblioteca QR Code Generator (MIT, Kazuhiko Arase)
data/codes.json    Dados salvos automaticamente (criado ao usar)
```

## Variáveis de ambiente

| Variável | Descrição | Padrão |
|---|---|---|
| `PORT` | Porta do servidor | `3000` |
| `PUBLIC_BASE_URL` | URL pública usada nos QRs (ex.: `https://qr.seudominio.com`) | Detectada automaticamente pela requisição |
