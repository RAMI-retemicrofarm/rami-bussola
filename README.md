# Bussola

La Bussola di RAMI APS, la rete agroecologica: per orientarsi nella vita dell'associazione, seguire i cantieri dei
gruppi di lavoro e tenere la segreteria.

## Com'è fatta

- **`motore/`**: due progetti Google Apps Script in TypeScript, uniti con esbuild e caricati con clasp.
  - Il motore legge i Fogli, pubblica i dati su Cloudflare KV, manda la posta e tiene la pagina della segreteria.
  - La porta di servizio riceve le azioni firmate che arrivano dal sito.
- **`sito/`**: la vetrina su Cloudflare Pages. Le pagine si compongono in una Pages Function, con Hono e JSX, dai
  dati di KV.
- **`condiviso/`**: ciò che lega i due runtime, cioè le chiavi di KV e i tipi dei dati pubblicati.
- **`copia/`**: la copia di sicurezza fuori da Google.

Niente database: i dati stanno nei Fogli di Google, e su Cloudflare va solo ciò che le pagine mostrano.

## Comandi

Serve Node nella versione di `.nvmrc`.

```bash
npm install
npm run lint && npm run typecheck && npm test
npm run build
npm run e2e
```

`npm run e2e` scrive nel KV locale il valore del motore, unisce la vetrina e la serve con `wrangler pages dev`
su `http://localhost:8788`. In locale Cloudflare Access non c'è, e il sito non chiede il JWT.

## Licenza

MIT, vedi `LICENSE`, salvo le parti di terzi qui sotto, che tengono la loro licenza.

### Licenze di terzi

- **I caratteri** in `sito/public/static/caratteri/`, presi da Fontsource 5.3.0 in WOFF2 e solo con l'alfabeto
  latino, hanno la SIL Open Font License 1.1 e la tengono anche qui. Il testo di ognuna sta accanto al suo file:
  - Young Serif, © 2023 The Young Serif Project Authors: `young-serif-OFL.txt`;
  - Figtree, © 2022 The Figtree Project Authors: `figtree-OFL.txt`;
  - DM Mono, © 2020 The DM Mono Project Authors: `dm-mono-OFL.txt`.
- **Le icone** in `sito/src/renderer.tsx` sono disegnate per la Bussola sulla falsariga di
  [Lucide](https://lucide.dev); quella della persona ricalca `user-round`. Lucide ha questa licenza (nel suo file
  segue la licenza MIT di Feather, che vale solo per le icone prese da Feather: `user-round` non è fra quelle):

  ```text
  ISC License

  Copyright (c) 2026 Lucide Icons and Contributors

  Permission to use, copy, modify, and/or distribute this software for any
  purpose with or without fee is hereby granted, provided that the above
  copyright notice and this permission notice appear in all copies.

  THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES
  WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF
  MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR
  ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES
  WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN
  ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF
  OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.
  ```
