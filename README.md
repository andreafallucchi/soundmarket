# SoundMarket — Marketplace musicale verticale

**Progetto individuale didattico** · Classe 5G Informatica · A.S. 2026/2027  
**Autore:** Andrea Fallucchi

SoundMarket è un prototipo web di marketplace verticale dedicato a strumenti musicali, vinili, CD, hardware e accessori. Il progetto permette di esplorare un catalogo, creare annunci, allegare fotografie, consultare le schede prodotto e sperimentare alcuni flussi tipici di un marketplace.

> **Avvertenza importante — ambiente dimostrativo.** SoundMarket non è un servizio commerciale. Registrazione, profili, pagamenti, escrow, ordini, contestazioni, spedizioni, tracking e ricevute sono simulati o implementati solo in parte. Non vengono effettuati addebiti, trasferimenti o spedizioni reali. Non inserire password riutilizzate, dati finanziari reali o informazioni personali sensibili.

## Indice

1. [Funzionalità](#1-funzionalità)
2. [Stack e architettura](#2-stack-e-architettura)
3. [Fotografie degli annunci: sincronizzazione cloud](#3-fotografie-degli-annunci-sincronizzazione-cloud)
4. [Configurazione Supabase](#4-configurazione-supabase)
5. [Avvio in locale](#5-avvio-in-locale)
6. [Pubblicazione su GitHub Pages](#6-pubblicazione-su-github-pages)
7. [Verifica con due browser](#7-verifica-con-due-browser)
8. [Progressive Web App e modalità offline](#8-progressive-web-app-e-modalità-offline)
9. [Sicurezza, privacy e limiti noti](#9-sicurezza-privacy-e-limiti-noti)
10. [Struttura del repository](#10-struttura-del-repository)
11. [Documentazione](#11-documentazione)
12. [Risoluzione dei problemi](#12-risoluzione-dei-problemi)

---

## 1. Funzionalità

Il prototipo comprende:

- **Catalogo musicale:** articoli di esempio organizzati per categoria, schede di dettaglio e filtri.
- **Annunci personalizzati:** inserimento di titolo, marca, categoria, prezzo, anno, condizione, descrizione e fotografie.
- **Fotografie condivise:** gli annunci creati dagli utenti possono salvare le immagini in Supabase Storage e rendere disponibili gli URL agli altri browser.
- **Account dimostrativi:** registrazione e accesso gestiti lato client, con profili conservati nel browser.
- **Preferiti, carrello e archivio personale:** funzionalità di consultazione e organizzazione locale.
- **Trattative e messaggistica:** interfacce dimostrative; la persistenza cloud dei messaggi non equivale ancora a una chat multiutente completa.
- **Ordini e pagamenti dimostrativi:** flussi interattivi, ricevute di prova, stati ordine e tracking simulati.
- **Ricerca e schede tecniche:** campi specifici del settore musicale, come brand, anno, grading e caratteristiche dell'articolo.

Le funzioni elencate non devono essere interpretate come servizi commerciali o garanzie di autenticità, pagamento, spedizione o protezione dell'acquirente.

## 2. Stack e architettura

| Livello | Tecnologia | Ruolo |
|---|---|---|
| Interfaccia | HTML5 | Struttura delle schermate |
| Presentazione | CSS3 | Layout responsive e componenti visuali |
| Logica client | JavaScript Vanilla | Navigazione, stato, form e flussi applicativi |
| Persistenza locale | `localStorage` | Profilo demo, preferenze, bozze, carrello e cache locale |
| Database cloud | Supabase PostgreSQL | Catalogo e dati condivisi previsti dal prototipo |
| File media | Supabase Storage | Archiviazione delle fotografie degli annunci |
| Aggiornamenti | Supabase Realtime + polling | Aggiornamento del catalogo, con polling di riserva |
| Hosting | GitHub Pages | Pubblicazione dei file statici |
| Installabilità | Web App Manifest + Service Worker | Installazione e cache della shell applicativa |

L'applicazione è una web app statica: il browser carica i file dal repository pubblicato. Supabase è un servizio esterno e richiede una configurazione valida e policy del database coerenti con il client.

La registrazione attuale è locale e dimostrativa: **non è Supabase Auth**. Un indirizzo e-mail memorizzato nel browser non costituisce un'identità verificata e non può essere usato da solo come confine di sicurezza in un marketplace reale.

## 3. Fotografie degli annunci: sincronizzazione cloud

### Perché prima non vedevi le foto degli altri utenti

La versione precedente memorizzava le fotografie come Data URL nell'archivio locale del browser, mentre la sincronizzazione cloud dell'annuncio trasferiva i soli dati testuali e commerciali. Il record era quindi presente in Supabase, ma il file immagine non veniva condiviso. Un Data URL o un URL `blob:` creato in un browser non è un riferimento pubblico persistente da utilizzare da un altro dispositivo.

### Flusso corretto

1. Il browser ridimensiona e comprime la fotografia in JPEG.
2. Quando è disponibile la connessione Supabase, il client converte il Data URL in un `Blob`.
3. Il file viene caricato nel bucket `listing-images`, in un percorso univoco sotto `listings/<SKU>/`.
4. L'applicazione ricava l'URL pubblico tramite `getPublicUrl()`.
5. Gli URL vengono salvati nella colonna JSONB `articoli.immagini`.
6. Gli altri browser recuperano la colonna `immagini` durante la sincronizzazione e utilizzano gli stessi URL nella galleria del prodotto.

Le fotografie caricate sono limitate a sei per annuncio e a 5 MB per file dopo la compressione. Il bucket è pubblico per consentire la visualizzazione delle immagini negli annunci: chiunque conosca l'URL può scaricare il file. Non caricare immagini private o sensibili.

### Modifica al database

La migrazione è inclusa nel repository:

```text
supabase/migrations/20261211_01_listing_images.sql
```

La migrazione aggiunge `articoli.immagini` come `jsonb`, crea o aggiorna il bucket pubblico `listing-images` con limite e tipi MIME ammessi e definisce una policy di caricamento dimostrativa.

**Eseguire la migrazione prima di pubblicare il nuovo codice.** La tabella `public.articoli` e il progetto Supabase di base devono già esistere.

## 4. Configurazione Supabase

### 4.1 Verificare il progetto collegato

Il client presente in `js/supabase-config.js` utilizza il progetto Supabase configurato nel codice:

```text
Project URL: https://seeumrqtapqnidgqdtmo.supabase.co
Bucket immagini: listing-images
```

Nel pannello Supabase verifica che il Project URL corrisponda esattamente al progetto corretto. La chiave nel codice è una **publishable key** destinata al client: non è una chiave `service_role` e non deve essere sostituita con una chiave segreta.

### 4.2 Applicare la migrazione

1. Apri il progetto corretto nella dashboard Supabase.
2. Apri **SQL Editor**.
3. Scegli **New query**.
4. Apri nel repository `supabase/migrations/20261211_01_listing_images.sql`.
5. Copia l'intero contenuto e incollalo nell'editor SQL.
6. Premi **Run**.
7. Controlla in **Database → Tables → articoli** che sia presente la colonna `immagini` di tipo `jsonb`.
8. Apri **Storage → Buckets** e verifica che esista `listing-images` e che risulti pubblico.

La policy SQL inclusa concede l'upload agli utenti `anon` e `authenticated` nel prefisso `listings/`. È una soluzione **solo dimostrativa** perché il login del prototipo non produce un JWT Supabase Auth e non consente di identificare in modo affidabile il proprietario del file. Il bucket pubblico rende i file leggibili da chi conosce l'URL.

Non disabilitare globalmente RLS e non inserire mai una chiave `service_role` nel JavaScript del browser. Le policy esistenti sulle tabelle `articoli` e `utenti` devono continuare a consentire solo le operazioni strettamente necessarie al prototipo; verifica le policy già presenti prima di modificarle.

### 4.3 Sicurezza richiesta per un servizio reale

Prima di un eventuale uso commerciale occorre sostituire l'autenticazione locale con **Supabase Auth**, associare ogni record a `auth.uid()` e applicare policy RLS per proprietario e ruolo. Per fotografie non pubbliche occorre un bucket privato e URL firmati o download autenticati. Occorrono inoltre protezioni anti-abuso, validazione server-side, limiti di frequenza, moderazione, gestione della cancellazione dei file e una verifica completa dei permessi su tutte le tabelle.

## 5. Avvio in locale

Non aprire `index.html` con doppio clic (`file://`). Usa un server HTTP locale.

### Metodo A — Visual Studio Code

1. Estrai lo ZIP.
2. Apri la cartella `soundmarket-main` in Visual Studio Code.
3. Installa l'estensione **Live Server**, se non è già presente.
4. Fai clic su **Go Live**.
5. Il browser aprirà l'applicazione su un indirizzo locale, per esempio `http://127.0.0.1:5500`.

### Metodo B — Python

Apri il terminale nella cartella che contiene `index.html` ed esegui:

```bash
python -m http.server 8000
```

Apri quindi `http://localhost:8000`.

## 6. Pubblicazione su GitHub Pages

Repository di riferimento: [andreafallucchi/soundmarket](https://github.com/andreafallucchi/soundmarket)

1. Scarica o estrai la versione aggiornata del progetto.
2. Apri il repository GitHub e seleziona **Add file → Upload files** (oppure usa Git in locale).
3. Carica il contenuto della cartella del progetto nella root del repository: `index.html` deve rimanere direttamente nella root.
4. Mantieni le cartelle `assets/`, `css/`, `js/` e `supabase/`, oltre a `manifest.webmanifest` e `service-worker.js`.
5. Sostituisci `README.md` e `Fallucchi_Andrea_SoundMarket.pdf` con le nuove versioni incluse.
6. Scrivi un messaggio di commit, ad esempio `Fix shared listing images and update documentation`.
7. Premi **Commit changes** sul branch `main`.
8. Nel repository apri **Settings → Pages**.
9. In **Build and deployment**, seleziona la pubblicazione da branch, scegli `main` e `/ (root)`, quindi salva. Se il repository è già configurato diversamente, mantieni una configurazione funzionante e verifica che la root pubblicata contenga `index.html`.
10. Attendi il completamento della pubblicazione e apri `https://andreafallucchi.github.io/soundmarket/`.
11. Dopo l'aggiornamento, esegui un hard refresh (Ctrl+F5) o svuota la cache del sito se il browser continua a mostrare vecchi file.

Con GitHub Pages il contenuto del repository e il sito sono pubblici. Non caricare backup di browser, credenziali, chiavi segrete o dati personali nel repository.

## 7. Verifica con due browser

Per confermare che il difetto delle fotografie sia stato corretto:

1. Apri SoundMarket nel Browser A e registra un account dimostrativo con un'e-mail di test.
2. Pubblica un annuncio di prova con una fotografia non sensibile.
3. Apri Supabase → **Storage → listing-images** e controlla che sia apparso un file con percorso `listings/<SKU>/...`.
4. Apri **Database → Table Editor → articoli** e verifica che la riga dell'annuncio abbia `immagini` valorizzato con un array di URL HTTPS.
5. Apri SoundMarket nel Browser B, usando una finestra anonima o un profilo browser separato, e ricarica la pagina.
6. Cerca l'annuncio e apri la scheda prodotto: la fotografia deve provenire dall'URL Supabase condiviso, non da `blob:` o da una Data URL locale.
7. Apri l'URL pubblico della fotografia in una nuova scheda: deve essere visualizzata senza richiedere il login dell'app demo.

**Risultato atteso:** l'annuncio e la fotografia sono visibili anche in Browser B. Il test va eseguito dopo aver applicato la migrazione SQL e con il progetto Supabase raggiungibile.

## 8. Progressive Web App e modalità offline

Il repository include:

- `manifest.webmanifest` per nome, icone, colori e modalità di apertura installabile;
- `service-worker.js` per la cache della shell applicativa e il caricamento di base quando la rete non è disponibile;
- icone locali `assets/icon-192.png` e `assets/icon-512.png`.

La cache offline riguarda i file statici dell'applicazione. Non rende offline Supabase, le immagini non ancora scaricate, le librerie CDN o le operazioni cloud. Il Service Worker usa una strategia network-first per le navigazioni e cache-first con aggiornamento di rete per gli asset same-origin.

## 9. Sicurezza, privacy e limiti noti

- **Autenticazione locale:** gli account sono memorizzati nel browser; non sono account Supabase Auth. L'hash password incluso nel prototipo è didattico e non è adatto a proteggere credenziali reali.
- **Identità cloud:** l'app associa il profilo locale alla tabella `utenti` tramite e-mail; questa associazione non è una prova di identità.
- **Upload immagini:** la policy di migrazione consente upload anonimi nel prefisso `listings/`. È deliberatamente permissiva per rendere possibile la demo, ma non isola i file per proprietario.
- **Bucket pubblico:** chiunque abbia un URL può scaricare il file; non caricare immagini private.
- **Pulizia file:** la demo non implementa una procedura server-side completa per rimuovere in sicurezza i file Storage non più referenziati.
- **Pagamenti e ricevute:** sono simulazioni locali. Non collegano gateway di pagamento e non producono documenti fiscali.
- **Escrow, ordini e tracking:** gli stati sono scenari dimostrativi e non corrispondono a movimenti reali di denaro o spedizioni.
- **Chat e notifiche:** alcune parti sono locali o parzialmente sincronizzate; non sono ancora una messaggistica multiutente completa con autorizzazioni per conversazione.
- **Dati di esempio:** il catalogo seed, le recensioni, i profili e alcune immagini sono contenuti dimostrativi. Non attestano autenticità, condizione o provenienza di oggetti reali.

Per rendere il prodotto realmente pubblico servono analisi privacy/GDPR, termini redatti per il servizio effettivo, autenticazione robusta, policy RLS testate, controlli server-side, logging, rate limiting, backup e integrazioni contrattualizzate per pagamenti e spedizioni.

## 10. Struttura del repository

```text
soundmarket-main/
├── index.html
├── README.md
├── Fallucchi_Andrea_SoundMarket.pdf
├── Fallucchi_Andrea_diagramma_SoundMarket.jpeg
├── manifest.webmanifest
├── service-worker.js
├── assets/
│   ├── Fallucchi_Andrea_diagramma_SoundMarket.jpeg
│   ├── icon-192.png
│   ├── icon-512.png
│   └── soundmarket-social.png
├── css/
│   ├── style.css
│   └── payments.css
├── js/
│   ├── app.js
│   ├── auth.js
│   ├── chat.js
│   ├── checkout.js
│   ├── data.js
│   ├── icons.js
│   ├── payments.js
│   ├── supabase-config.js
│   └── utils.js
└── supabase/
    └── migrations/
        └── 20261211_01_listing_images.sql
```

## 11. Documentazione

| File | Contenuto |
|---|---|
| `Fallucchi_Andrea_SoundMarket.pdf` | Relazione tecnica aggiornata: requisiti, architettura effettiva, modello E/R, implementazione, Storage, test e limiti |
| `Fallucchi_Andrea_diagramma_SoundMarket.jpeg` | Diagramma concettuale E/R originale |
| `supabase/migrations/20261211_01_listing_images.sql` | Migrazione per il supporto delle fotografie condivise |

## 12. Risoluzione dei problemi

| Problema | Controllo / soluzione |
|---|---|
| Annuncio visibile ma foto assente | Verificare che il file esista nel bucket `listing-images` e che `articoli.immagini` contenga URL HTTPS. |
| Errore durante upload | Verificare bucket, policy `INSERT`, formato immagine, limite 5 MB e connessione al progetto corretto. |
| Colonna `immagini` inesistente | Eseguire la migrazione SQL inclusa nella repository. |
| URL immagine non raggiungibile | Verificare che il bucket `listing-images` sia pubblico e che il percorso corrisponda a un oggetto presente. |
| Annunci non sincronizzati | Verificare le policy e i permessi di lettura/scrittura delle tabelle `articoli` e `utenti`, la console del browser e il pannello cloud con `Ctrl+Alt+C`. |
| Vecchia versione dell'app caricata | Eseguire Ctrl+F5 oppure cancellare i dati/cache del sito per aggiornare il Service Worker. |
| Avvio diretto di `index.html` non funzionante | Avviare un server locale HTTP con Live Server o `python -m http.server 8000`. |

---

*Progetto sviluppato a fini didattici nell'ambito del percorso di Informatica e Telecomunicazioni. La documentazione distingue il modello concettuale progettato dalle funzionalità effettivamente implementate nel prototipo.*
