/* ============================================================
   SOUNDMARKET — MESSAGGISTICA E NEGOZIAZIONE
   Store conversazioni per utente · Motore NLP a 12 intenti
   Risposte variabili da musicista · Invio foto reale in chat
   Offerte vincolanti con negoziazione · Typing indicator
   Notifiche non lette · Persistenza localStorage completa
   API invariata per compatibilità con app/auth/payments.
   ============================================================ */
'use strict';

const SMChat = (() => {

  const key = (uid) => 'sm.threads.' + uid;
  const timers = new Map();
  const replyQueues = new Map();
  const typingCounts = new Map();

  const setTyping = (threadId, active) => {
    const count = Math.max(0, (typingCounts.get(threadId) || 0) + (active ? 1 : -1));
    if (count) typingCounts.set(threadId, count);
    else typingCounts.delete(threadId);
    document.dispatchEvent(new CustomEvent('sm:typing', {
      detail: { threadId: threadId, on: count > 0 }
    }));
  };

  // SMApp è una const globale lessicale, non una proprietà di window.
  const appFindItem = (sku) =>
    typeof SMApp !== 'undefined' && typeof SMApp.findItem === 'function'
      ? SMApp.findItem(sku) : null;

  const appIsViewingThread = (threadId) =>
    typeof SMApp !== 'undefined' && typeof SMApp.isViewingThread === 'function'
      ? SMApp.isViewingThread(threadId) : false;

  const threads = () => {
    const u = SMAuth.current();
    return u ? SMU.store.get(key(u.id), []) : [];
  };
  const save = (list) => {
    const u = SMAuth.current();
    if (u) SMU.store.set(key(u.id), list);
  };
  const byId = (id) => threads().find(t => t.id === id) || null;
  const bySku = (sku) => threads().find(t => t.sku === sku) || null;
  const unreadTotal = () => threads().reduce((n, t) => n + (t.unread || 0), 0);

  const now = () => Date.now();
  const stamp = () => SMU.fmtTime(now());

  const push = (threadId, msg) => {
    const list = threads();
    const t = list.find(x => x.id === threadId);
    if (!t) return null;
    if (!Array.isArray(t.msgs)) t.msgs = [];
    t.msgs.push(msg);
    t.updatedAt = now();
    save(list);
    return t;
  };

  const markRead = (id) => {
    const list = threads();
    const t = list.find(x => x.id === id);
    if (t && t.unread) { t.unread = 0; save(list); }
  };

  const ensureThread = (item) => {
    const existing = bySku(item.sku);
    if (existing) return existing;
    const t = {
      id: SMU.uid('t'),
      sku: item.sku,
      title: item.title,
      seller: typeof item.seller === 'object' ? item.seller.name : item.seller,
      sellerGender: typeof item.seller === 'object' ? item.seller.gender : 'm',
      img: (Array.isArray(item.images) && item.images[0]) || '',
      category: item.category,
      msgs: [],
      unread: 0,
      createdAt: now(),
      updatedAt: now()
    };
    const list = threads();
    list.unshift(t);
    save(list);
    return t;
  };

  /* ---------- Conversazione demo pre-popolata ---------- */
  const seedDemoThread = (uid) => {
    const item = SMData.ITEMS.find(i => i.sku === 'STR-001');
    if (!item) return;
    const base = now() - 3600000 * 5;
    const t = {
      id: 't-demo-1',
      sku: item.sku,
      title: item.title,
      seller: item.seller.name,
      sellerGender: item.seller.gender,
      img: (Array.isArray(item.images) && item.images[0]) || '',
      category: item.category,
      unread: 1,
      createdAt: base,
      updatedAt: base + 240000,
      msgs: [
        { f: 'me', t: 'Buongiorno. Sono interessato alla Player Stratocaster. È ancora disponibile?', d: SMU.fmtTime(base), ts: base },
        { f: 'them', t: 'Buongiorno! Sì, confermo la disponibilità. Lo strumento è in condizioni eccellenti come da scheda: setup fatto a marzo, pickup Alnico 5 silenziosissimi.', d: SMU.fmtTime(base + 120000), ts: base + 120000 },
        { f: 'them', t: 'Se vuoi ti mando qualche scatto in più del manico e del vano molle, così vedi tutto nel dettaglio.', d: SMU.fmtTime(base + 240000), ts: base + 240000 }
      ]
    };
    SMU.store.set(key(uid), [t]);
  };

  /* ==========================================================
     MOTORE NLP — 12 intenti con risposte da musicista vero
     ========================================================== */
  const norm = (s) => String(s || '').toLowerCase()
    .replace(/[àáâä]/g, 'a').replace(/[èéêë]/g, 'e').replace(/[ìíîï]/g, 'i')
    .replace(/[òóôö]/g, 'o').replace(/[ùúûü]/g, 'u').replace(/['’]/g, ' ');

  const extractAmount = (text) => {
    const t = norm(text);
    const m = t.match(/(?:€\s*)?(\d[\d.,]*)\s*(?:euro|eur|€)/) ||
      t.match(/\b(?:offro|offerta|propongo|a)\s+(\d[\d.,]*)\b/);
    if (!m) return NaN;
    const n = SMU.parseAmount(m[1]);
    return (n >= 5 && n <= 100000) ? n : NaN;
  };

  const INTENTS = [
    { id: 'photos', p: 13, test: t => /(foto|immagin|scatt|vedere meglio|dettagli visivi|gallery|galleria|mandami|inviami|altre immagini)/.test(t) },
    { id: 'discount', p: 12, test: t => /(scont|trattab|prezzo.*trattabil|accett.*prezzo|offert|ribass|limare|venire incontro|ultimo prezzo|quanto puoi scendere|fare uno sconto)/.test(t) },
    { id: 'price', p: 11, test: t => /(quanto costa|costa quanto|quanto viene|prezzo|costo|valore|quanto lo vendi)/.test(t) },
    { id: 'condition', p: 10, test: t => /(condizion|difett|graffi|segni|usur|stato|grading|funzion|problemi|tasti|corde|setup|action|intonazion)/.test(t) },
    { id: 'specs', p: 9, test: t => /(specific|scheda tecnica|caratteristic|legno|pickup|scala|tasti|anno|serie|modello|made in|peso|potenza|valvole|materiale|dimension)/.test(t) },
    { id: 'shipping', p: 8, test: t => /(sped|corrier|consegn|tracking|imball|pacco|ritir|arriva|tempi|giorni|brt|dhl|poste|costi di sped)/.test(t) },
    { id: 'payment', p: 8, test: t => /(pagament|pagare|carta|paypal|bonifico|escrow|protezione|rimborso|garanzia|rate|klarna)/.test(t) },
    { id: 'audio', p: 8, test: t => /(suono|audio|prova|demo|ascoltare|sample|registrazione|timbro|video|sentire)/.test(t) },
    { id: 'accessories', p: 8, test: t => /(custodia|case|astuccio|accessori|inclus|compres|alimentatore|pedale|tracolla|borsa|manuale)/.test(t) },
    { id: 'returns', p: 8, test: t => /(reso|restitu|recesso|annull|rimbor|contestazion)/.test(t) },
    { id: 'testing', p: 7, test: t => /(provare|provarlo|prova dal vivo|venirlo a vedere|vederlo|testarlo|ritiro a mano|ritirarlo io)/.test(t) },
    { id: 'availability', p: 7, test: t => /(disponibil|ancora|venduto|riservato|libero|in vendita|ce l hai)/.test(t) },
    { id: 'location', p: 7, test: t => /(dove|citta|zona|provenienza|spedisci da|vieni a|consegna a mano|distanza)/.test(t) },
    { id: 'bundle', p: 6, test: t => /(bundle|pacchetto|insieme|altri articoli|sconto se prendo|piu cose|due articoli|acquisto multiplo)/.test(t) },
    { id: 'greeting', p: 3, test: t => /^(ciao|salve|buongiorno|buonasera|ehi|hello|hi)\b/.test(t) },
    { id: 'thanks', p: 3, test: t => /(grazie|perfetto|ottimo|gentilissimo|ti ringrazio|alla prossima)/.test(t) }
  ];

  const REPLIES = {
    greeting: [
      'Ciao! Per aiutarti al meglio puoi chiedermi disponibilità, condizioni, dettagli tecnici, foto, spedizione o prezzo. Sono qui.',
      'Buongiorno! Dimmi pure cosa vuoi verificare. Puoi anche scegliere una delle domande rapide sotto la conversazione.'
    ],
    thanks: [
      'Figurati! Se ti serve un altro dettaglio, scegli una domanda rapida o scrivimi cosa vuoi approfondire.',
      'Grazie a te. Resto a disposizione per condizioni, specifiche, foto, spedizione e trattativa.'
    ],
    availability: [
      'Lo stato aggiornato dell’articolo è indicato nella sua scheda. Controlla l’etichetta di disponibilità; se non è chiara, chiedimi pure un altro dettaglio.',
      'Per evitare conferme errate, fai riferimento allo stato mostrato nella scheda dell’annuncio. Posso aiutarti anche con condizioni, foto o spedizione.'
    ],
    condition: [
      'Ti riporto le condizioni dichiarate nell’annuncio. Se vuoi, posso indicarti anche il grading e gli eventuali difetti specificati nella descrizione.'
    ],
    shipping: [
      'Per non indicarti tempi o costi non verificati, consulta le opzioni mostrate nel riepilogo di spedizione durante il checkout. In questa versione del progetto il flusso è dimostrativo.',
      'Le modalità di consegna dipendono dalle opzioni disponibili per l’articolo e sono mostrate nel checkout. Puoi anche chiedere se è possibile il ritiro a mano.'
    ],
    payment: [
      'Il checkout di SoundMarket in questa versione è dimostrativo: non vengono eseguiti pagamenti reali. Non inserire dati di carte o credenziali reali.'
    ],
    audio: [
      'Se nella scheda dell’articolo è presente un player o una demo, puoi ascoltarla direttamente da lì. Per una prova specifica chiedi al venditore un contenuto aggiuntivo.'
    ],
    accessories: [
      'Gli accessori inclusi sono quelli indicati nella descrizione dell’annuncio. Se un accessorio non è citato, chiedi conferma prima di considerarlo compreso.'
    ],
    returns: [
      'Consulta la sezione Termini e condizioni / Rimborsi del progetto. Ricorda che SoundMarket è una demo didattica: le procedure mostrate non attivano resi o rimborsi reali.'
    ],
    testing: [
      'La possibilità di provare o ritirare a mano va concordata con il venditore. Puoi chiedergli la città e un eventuale appuntamento prima di procedere.'
    ],
    bundle: [
      'Puoi consultare gli altri annunci del venditore dal catalogo. Eventuali sconti per acquisti multipli vanno concordati in chat: non vengono applicati automaticamente.'
    ],
    fallback: [
      'Non ho riconosciuto bene la domanda e preferisco non darti un’informazione imprecisa. Usa una delle domande rapide qui sotto: disponibilità, condizioni, difetti, foto, specifiche, accessori, spedizione, prova o prezzo. In alternativa riformula indicando il dettaglio che ti interessa.'
    ]
  };

  const detect = (text) => {
    const t = norm(text);
    let best = null;
    for (const it of INTENTS) if (it.test(t) && (!best || it.p > best.p)) best = it;
    return best ? best.id : 'fallback';
  };

  const discountDecision = (amount, price) => {
    if (!isFinite(amount) || !isFinite(price) || price <= 0) return 'ask';
    const ratio = amount / price;
    if (ratio >= 0.93) return 'accept';
    if (ratio >= 0.80) return 'counter';
    return 'reject';
  };

  const buildReply = (userText, item) => {
    const intent = detect(userText);
    const price = item && isFinite(Number(item.price)) ? Number(item.price) : 0;
    const seller = item && item.seller;
    const city = seller && typeof seller === 'object' && seller.city ? seller.city : '';

    if (intent === 'photos') {
      const srcs = item && Array.isArray(item.images) ? item.images.filter(Boolean).slice(0, 4) : [];
      if (!srcs.length) return { msgs: [{ f: 'them', t: 'Al momento non risultano altre immagini disponibili per questo annuncio. Puoi consultare la galleria nella scheda articolo oppure chiedere al venditore una foto specifica.', d: stamp(), ts: now() }] };
      return { msgs: [
        { f: 'them', t: 'Certo, ti mostro le immagini disponibili nella scheda dell’articolo.', d: stamp(), ts: now() },
        { f: 'them', kind: 'photos', srcs: srcs, t: 'Immagini dell’articolo', d: stamp(), ts: now() + 1 }
      ]};
    }

    if (intent === 'discount') {
      const amount = extractAmount(userText);
      if (!price || !isFinite(amount)) {
        return { msgs: [{ f: 'them', t: 'Il prezzo richiesto è indicato nella scheda. Se vuoi formulare una proposta precisa, premi «Offerta» in alto nella conversazione e inserisci la cifra che vorresti proporre. Così la trattativa viene registrata in modo chiaro.', d: stamp(), ts: now() }] };
      }
      const decision = discountDecision(amount, price);
      if (decision === 'accept') {
        return { msgs: [
          { f: 'them', t: 'La proposta di ' + SMU.fmtMoney(amount) + ' è compatibile con il margine simulato. Puoi procedere dal pulsante di checkout dell’offerta.', d: stamp(), ts: now() },
          { f: 'them', kind: 'offer', from: 'seller', amount: amount, status: 'pending', t: 'Proposta del venditore (demo)', d: stamp(), ts: now() + 1 }
        ]};
      }
      if (decision === 'counter') {
        const counter = SMU.round2(Math.round((amount + price) / 2));
        return { msgs: [
          { f: 'them', t: 'La cifra è un po’ bassa. Nella simulazione posso proporre ' + SMU.fmtMoney(counter) + ' come controfferta.', d: stamp(), ts: now() },
          { f: 'them', kind: 'offer', from: 'seller', amount: counter, status: 'pending', t: 'Controfferta simulata', d: stamp(), ts: now() + 1 }
        ]};
      }
      return { msgs: [{ f: 'them', t: 'La proposta è troppo distante dal prezzo indicato. Puoi formularne un’altra usando il pulsante «Offerta».', d: stamp(), ts: now() }]};
    }

    if (intent === 'price') {
      return { msgs: [{ f: 'them', t: price ? 'Il prezzo indicato per questo articolo è ' + SMU.fmtMoney(price) + '. Eventuali proposte possono essere inviate con il pulsante «Offerta». Il totale finale è mostrato nel riepilogo del checkout.' : 'Il prezzo aggiornato è consultabile nella scheda dell’articolo.', d: stamp(), ts: now() }]};
    }

    if (intent === 'condition') {
      const parts = [];
      if (item && item.grading) parts.push('Grading dichiarato: ' + item.grading + '.');
      const defects = item && item.condition && item.condition.difetti;
      if (defects) parts.push('Difetti indicati: ' + defects + '.');
      if (item && item.desc) parts.push('Descrizione del venditore: ' + item.desc);
      if (!parts.length) parts.push('Per le condizioni fai riferimento al grading, alle fotografie e alla descrizione nella scheda. Per un dubbio specifico, chiedi conferma al venditore.');
      return { msgs: [{ f: 'them', t: parts.join(' '), d: stamp(), ts: now() }]};
    }

    if (intent === 'specs') {
      const specs = item && item.specs && typeof item.specs === 'object' ? Object.entries(item.specs).slice(0, 7) : [];
      const details = specs.map(([name, value]) => name + ': ' + value).join(' · ');
      const intro = item && item.brand ? item.brand + (item.year ? ' · ' + item.year : '') + '. ' : '';
      const description = item && item.desc ? item.desc : '';
      const text = intro + (details ? 'Specifiche: ' + details + '. ' : '') +
        (!details && description ? description : '') +
        (!details && !description ? 'Le specifiche disponibili sono riportate nella scheda dell’articolo.' : '');
      return { msgs: [{ f: 'them', t: text, d: stamp(), ts: now() }]};
    }

    if (intent === 'accessories') {
      const description = item && item.desc ? item.desc : '';
      return { msgs: [{ f: 'them', t: description ? 'Nella descrizione dell’annuncio trovi ciò che è dichiarato in dotazione: ' + description + ' Per accessori non citati, chiedi conferma prima dell’acquisto.' : 'Gli accessori inclusi sono solo quelli indicati nella descrizione dell’annuncio. Per ciò che non è specificato, chiedi conferma al venditore.', d: stamp(), ts: now() }]};
    }

    if (intent === 'location') {
      return { msgs: [{ f: 'them', t: city ? 'La città indicata per il venditore è ' + city + '. Per un ritiro a mano è comunque necessario concordare luogo e orario direttamente in chat.' : 'La città del venditore non è indicata nei dati disponibili. Puoi chiedergli direttamente la zona e concordare un eventuale ritiro a mano.', d: stamp(), ts: now() }]};
    }

    const pool = REPLIES[intent] || REPLIES.fallback;
    return { msgs: [{ f: 'them', t: SMU.pick(pool), d: stamp(), ts: now() }]};
  };

  /* ==========================================================
     INVIO E RISPOSTA AUTOMATICA
     ========================================================== */
  const sendUser = (threadId, text) => {
    const t = push(threadId, { f: 'me', t: text, d: stamp(), ts: now() });
    if (!t) return;
    scheduleBot(threadId, text);
    document.dispatchEvent(new CustomEvent('sm:chat', { detail: { threadId: threadId } }));
  };

  const scheduleBot = (threadId, userText) => {
    const queue = replyQueues.get(threadId) || [];
    queue.push(String(userText || ''));
    replyQueues.set(threadId, queue);
    if (timers.has(threadId)) return;

    setTyping(threadId, true);
    const processNext = () => {
      const pending = replyQueues.get(threadId) || [];
      if (!pending.length) {
        replyQueues.delete(threadId);
        timers.delete(threadId);
        setTyping(threadId, false);
        return;
      }

      const currentText = pending.shift();
      const timer = setTimeout(() => {
        timers.delete(threadId);
        const currentThread = byId(threadId);
        if (currentThread) {
          const item = appFindItem(currentThread.sku);
          const reply = buildReply(currentText, item);
          const list = threads();
          const target = list.find(x => x.id === threadId);
          if (target) {
            if (!Array.isArray(target.msgs)) target.msgs = [];
            reply.msgs.forEach(message => target.msgs.push(message));
            target.updatedAt = now();
            if (!appIsViewingThread(threadId)) target.unread = (target.unread || 0) + 1;
            save(list);
            document.dispatchEvent(new CustomEvent('sm:chat', { detail: { threadId: threadId } }));
          }
        }
        processNext();
      }, 750 + Math.random() * 500);
      timers.set(threadId, timer);
    };

    processNext();
  };

  /* ---------- Offerte vincolanti ---------- */
  const sendOffer = (threadId, amount) => {
    const t = push(threadId, { f: 'me', kind: 'offer', from: 'me', amount: amount, status: 'pending', t: 'Offerta vincolante inviata', d: stamp(), ts: now() });
    if (!t) return;
    document.dispatchEvent(new CustomEvent('sm:chat', { detail: { threadId: threadId } }));
    setTyping(threadId, true);
    const timer = setTimeout(() => {
      const list = threads();
      const th = list.find(x => x.id === threadId);
      if (!th) { setTyping(threadId, false); return; }
      const item = appFindItem(th.sku);
      const price = item ? item.price : amount;
      const mine = [...th.msgs].reverse().find(m => m.kind === 'offer' && m.from === 'me' && m.status === 'pending');
      const decision = discountDecision(amount, price);
      if (decision === 'accept') {
        if (mine) mine.status = 'accepted';
        th.msgs.push({ f: 'them', t: 'Affare fatto. Accetto ' + SMU.fmtMoney(amount) + '. Vai al checkout e finalizziamo, ti spedisco entro domani.', d: stamp(), ts: now() });
      } else if (decision === 'counter') {
        if (mine) mine.status = 'declined';
        const counter = SMU.round2(Math.round((amount + price) / 2));
        th.msgs.push({ f: 'them', t: 'Quella cifra è troppo bassa, ci rimetto. Posso fare ' + SMU.fmtMoney(counter) + ': è davvero il massimo che posso scendere.', d: stamp(), ts: now() });
        th.msgs.push({ f: 'them', kind: 'offer', from: 'seller', amount: counter, status: 'pending', t: 'Controfferta del venditore', d: stamp(), ts: now() + 1 });
      } else {
        if (mine) mine.status = 'declined';
        th.msgs.push({ f: 'them', t: 'Mi dispiace, ' + SMU.fmtMoney(amount) + ' non è fattibile. Il prezzo resta ' + SMU.fmtMoney(price) + ', che è già competitivo per queste condizioni.', d: stamp(), ts: now() });
      }
      th.updatedAt = now();
      if (!appIsViewingThread(threadId)) th.unread = (th.unread || 0) + 1;
      save(list);
      document.dispatchEvent(new CustomEvent('sm:chat', { detail: { threadId: threadId } }));
      setTyping(threadId, false);
    }, 1100 + Math.random() * 500);
  };

  const respondSellerOffer = (threadId, msgTs, action) => {
    const list = threads();
    const th = list.find(x => x.id === threadId);
    if (!th) return null;
    const offer = th.msgs.find(m => m.kind === 'offer' && m.ts === msgTs);
    if (!offer || offer.status !== 'pending') return null;
    if (action === 'accept') {
      offer.status = 'accepted';
      th.msgs.push({ f: 'me', t: 'Perfetto, accetto ' + SMU.fmtMoney(offer.amount) + '. Procedo al checkout.', d: stamp(), ts: now() });
      th.msgs.push({ f: 'sys', t: 'Offerta accettata a ' + SMU.fmtMoney(offer.amount) + '. Checkout disponibile con importo concordato.', d: stamp(), ts: now() + 1 });
    } else {
      offer.status = 'declined';
      th.msgs.push({ f: 'me', t: 'Ti ringrazio ma preferisco non accettare questa proposta.', d: stamp(), ts: now() });
      th.msgs.push({ f: 'them', t: 'Nessun problema, capisco. Se cambi idea sono qui, lo strumento resta disponibile.', d: stamp(), ts: now() + 1 });
    }
    th.updatedAt = now();
    save(list);
    document.dispatchEvent(new CustomEvent('sm:chat', { detail: { threadId: threadId } }));
    return action === 'accept' ? offer : null;
  };

  const systemMsg = (threadId, text) => {
    push(threadId, { f: 'sys', t: text, d: stamp(), ts: now() });
    document.dispatchEvent(new CustomEvent('sm:chat', { detail: { threadId: threadId } }));
  };

  return {
    threads: threads,
    byId: byId,
    bySku: bySku,
    unreadTotal: unreadTotal,
    ensureThread: ensureThread,
    markRead: markRead,
    sendUser: sendUser,
    sendOffer: sendOffer,
    respondSellerOffer: respondSellerOffer,
    systemMsg: systemMsg,
    seedDemoThread: seedDemoThread,
    push: push
  };
})();