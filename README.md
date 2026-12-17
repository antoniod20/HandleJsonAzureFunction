# Toolkit

[![Test](https://github.com/antoniod20/HandleJsonAzureFunction/actions/workflows/test.yml/badge.svg)](https://github.com/antoniod20/HandleJsonAzureFunction/actions/workflows/test.yml)

**👉 [antoniod20.github.io/HandleJsonAzureFunction](https://antoniod20.github.io/HandleJsonAzureFunction/)**

Raccolta di piccoli strumenti che girano interamente nel browser. La homepage elenca gli strumenti disponibili:

- **[AppSettings ⇄ Azure Env](#appsettings--azure-env)**: paginetta stile WinMerge per passare dagli `appsettings.json` / `local.settings.json` di una Azure Function alle variabili d'ambiente da impostare su Azure, e viceversa.
- **[Unisci PDF](#unisci-pdf)**: unisce più PDF in un unico file.

## AppSettings ⇄ Azure Env

![Tab Merge: base, aggiornamenti, blacklist, risultato con le righe evidenziate e lista delle modifiche](screenshot.jpg)

### Converti
- **JSON → Env**: `appsettings.json` o `local.settings.json` diventano le variabili per l'*Advanced edit* del portale Azure (`[{ "name", "value", "slotSetting" }]`) oppure righe `KEY=VALUE`. Le sezioni annidate vengono appiattite con `__` (o `:`, solo Windows), gli array con l'indice (`AllowedHosts__0`).
  Da `local.settings.json` vengono presi `Values` e `ConnectionStrings`; queste ultime diventano `ConnectionStrings__<nome>`, che `GetConnectionString` in .NET legge normalmente.
- **Env → JSON**: il contrario. Accetta l'array del portale, un oggetto piatto o righe `KEY=VALUE`. Avvisa quando una chiave è sia valore sia sezione (`Logging` e `Logging__Level`), cosa impossibile in JSON, e quando ci sono chiavi duplicate.
- **Ripristina tipi**: nel JSON rimette `true`/`false` e i numeri, ma solo se il valore resta identico (`1.10`, `007` o `1e5` restano stringhe).

### Merge
- Unisce una **Base** (es. le variabili attuali su Azure) con degli **Aggiornamenti**: i valori diversi vengono sovrascritti, le chiavi nuove aggiunte, le altre mantenute (incluso `slotSetting`). Entrambi i pannelli accettano qualsiasi formato supportato. Il confronto delle chiavi ignora maiuscole/minuscole e tratta `:` come `__`, come fa .NET.
- **Blacklist**: chiavi che il merge non tocca mai, né modificandole né aggiungendole (per esempio per non portare in produzione `AzureWebJobsStorage=UseDevelopmentStorage=true`). Una chiave per riga, `*` come jolly (`WEBSITE_*`), `#` per i commenti. Un nome protegge anche le sue sottochiavi: `Database` protegge `Database__ConnectionString`.
- Il **Risultato** evidenzia le righe modificate e aggiunte rispetto alla base. Nella lista **Modifiche** ogni voce ha una spunta: togliendola la modifica non viene applicata. Il pulsante 🔒 accanto a ogni voce aggiunge quella chiave alla blacklist e ricalcola subito il merge. Le chiavi bloccate dalla blacklist sono elencate a parte, con il pulsante 🔓 per sbloccarle: toglie dalla blacklist la riga con quel nome esatto, mentre jolly e sezioni (es. `WEBSITE_*`) vanno modificati a mano perché proteggono anche altre chiavi.

Tutti gli output hanno le chiavi in ordine alfabetico. Formato, separatore, ultimo tab e blacklist vengono ricordati nel browser solo se si accetta il banner del consenso; il testo incollato mai.

## Unisci PDF

- Carica più PDF con *Scegli file…* o trascinandoli nella pagina.
- Riordinali con le frecce ↑ ↓ e togli quelli che non servono con ✕. I file non leggibili (danneggiati o protetti da password) vengono segnalati ed esclusi.
- *Unisci e scarica* crea un unico PDF con tutte le pagine nell'ordine della lista e lo scarica con il nome scelto.

Usa [pdf-lib](https://pdf-lib.js.org/) 1.17.1 (licenza MIT), copiata in `vendor/` perché la CSP non permette di caricare script da CDN.

## Privacy e sicurezza

Tutto avviene nel browser: nessun server, nessun dato inviato altrove. Ogni pagina ha una Content-Security-Policy che vieta qualsiasi connessione verso l'esterno e permette di eseguire solo i file del sito stesso.

- **Nessun cookie** e nessuno strumento di statistica o pubblicità.
- **Nessuna risorsa di terze parti**: niente Google Fonts né CDN. I testi usano i font di sistema (Segoe UI, Consolas…), pdf-lib è in `vendor/`, e la CSP blocca comunque ogni richiesta esterna, font compresi.
- **Consenso**: le preferenze del convertitore finiscono nel `localStorage` solo dopo aver premuto *Accetta* nel banner; *Rifiuta* (o la revoca dalla pagina privacy) cancella quanto salvato. Viene rimossa solo la chiave del sito, perché su GitHub Pages tutti i progetti dello stesso account condividono l'origine.
- **[Informativa privacy](privacy.html)** (artt. 13-14 GDPR): spiega che l'unico trattamento è quello di GitHub Pages come hosting (indirizzo IP nei log), descrive lo storage locale e permette di cambiare la scelta.

## Struttura

| File | Contenuto |
|---|---|
| `index.html` | homepage del toolkit |
| `style.css` | stile comune (tema chiaro/scuro automatico) e layout del convertitore |
| `toolkit.css` | stile della homepage e dell'unione PDF |
| `appsettings.html` | markup del convertitore AppSettings ⇄ Azure Env |
| `core.js` | logica di conversione e merge, senza DOM: usata dalla pagina e dai test |
| `app.js` | interfaccia del convertitore |
| `pdf-merge.html`, `pdf-merge.js` | unione PDF |
| `consent.js` | banner e gestione del consenso allo storage locale |
| `privacy.html`, `privacy.js` | informativa privacy e modifica del consenso |
| `vendor/` | pdf-lib con la sua licenza |
| `tests/` | test con il test runner di Node |

## Sviluppo

Test (Node 20 o superiore, nessuna dipendenza da installare), eseguiti anche da GitHub Actions a ogni push:

```bash
node --test
```

Per provare la pagina in locale serve un server statico, per esempio:

```bash
python -m http.server 8000
```

Il sito è pubblicato con GitHub Pages dal branch `main`, cartella `/ (root)`.
