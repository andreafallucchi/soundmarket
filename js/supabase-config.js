/* ============================================================
   SOUNDMARKET — CLOUD LAYER (Supabase) · modalità silenziosa
   Account demo locale + sincronizzazione catalogo cloud.
   Foto degli annunci utente in Supabase Storage; Wikipedia è solo fallback
   per il catalogo dimostrativo privo di fotografie caricate.
   Nessun badge/overlay: pannello con Ctrl+Alt+C / SMCloud.open().
   Nessuna variabile globale const/let: zero conflitti.
   ============================================================ */
(function () {
  'use strict';

  /* ── CONFIG ────────────────────────────────────────────── */
  var SB_URL = 'https://seeumrqtapqnidgqdtmo.supabase.co';
  var SB_KEY = 'sb_publishable_QrWD8lvLk6yUbxQ_hr7npw_D9dDtZx9';
  var SB_DASH = 'https://supabase.com/dashboard/project/seeumrqtapqnidgqdtmo/settings/api-keys';
  var STORAGE_BUCKET = 'listing-images';
  // Un solo endpoint canonico: il precedente fallback conteneva un project-ref errato.
  var ENDPOINTS = [SB_URL];
  var CAT_FALLBACK = {
    'Chitarre Elettriche': 'Electric guitar',
    'Chitarre Acustiche': 'Acoustic guitar',
    'Bassi': 'Bass guitar',
    'CD': 'Compact disc',
    'Vinili': 'Phonograph record',
    'Pedali Effetto': 'Effects unit',
    'Amplificatori': 'Guitar amplifier',
    'Microfoni': 'Microphone',
    'Archi': 'Violin',
    'Batterie': 'Drum kit',
    'Tastiere': 'Synthesizer'
  };

  var LS_KEY = 'sm.sb.key';
  var LS_URL = 'sm.sb.url';
  var LS_MAP = 'sm.sb.map';
  var LS_IMG = 'sm.sb.img';
  var LS_NOTIFIED = 'sm.sb.notified';
  var client = null;
  var state = { status: 'offline', log: [], counts: {}, lastSync: null };
  var map = load(LS_MAP, { sku: {}, thread: {}, order: {}, user: {}, seller: {} });
  var imgCache = load(LS_IMG, {});
  var syncTimer = null, retryTimer = null, pollTimer = null;
  var ui = {};

  function load(k, fb) {
    // Per gli annunci usa l'API di storage dell'app: gestisce anche il fallback
    // in memoria quando localStorage è pieno o non disponibile.
    if (k === 'sm.userItems' && typeof SMU !== 'undefined' && SMU.store) {
      return SMU.store.get(k, fb);
    }
    try {
      var v = JSON.parse(localStorage.getItem(k));
      return v == null ? fb : v;
    } catch (e) {
      return fb;
    }
  }
  function save(k, v) {
    if (k === 'sm.userItems' && typeof SMU !== 'undefined' && SMU.store) {
      SMU.store.set(k, v);
      return;
    }
    try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {}
  }
  function now() { return Date.now(); }
  function withTimeout(p, ms) {
    return new Promise(function (res, rej) {
      var t = setTimeout(function () { rej(new Error('Timeout di rete')); }, ms);
      p.then(function (v) { clearTimeout(t); res(v); }, function (e) { clearTimeout(t); rej(e); });
    });
  }
  function log(msg, kind) {
    state.log.unshift({ t: new Date().toLocaleTimeString('it-IT'), m: msg, k: kind || 'info' });
    if (state.log.length > 40) state.log.pop();
    renderLog();
  }
  function toast(msg, type) {
    if (typeof SMU !== 'undefined' && SMU.toast) { SMU.toast(msg, { type: type || 'info' }); return; }
    var d = document.createElement('div');
    d.className = 'smc-toast smc-toast-' + (type || 'info');
    d.textContent = msg;
    document.body.appendChild(d);
    setTimeout(function () { d.classList.add('out'); setTimeout(function () { d.remove(); }, 350); }, 4200);
  }

  /* ── NORMALIZZAZIONE ────────────────────────────────────── */
  function clean(v) { return String(v == null ? '' : v).trim().replace(/^["']+|["']+$/g, ''); }
  function normUrl(v) {
    v = clean(v).replace(/\s+/g, '');
    var m = v.match(/dashboard\/project\/([a-z0-9]+)/i);
    if (m) return 'https://' + m[1].toLowerCase() + '.supabase.co';
    m = v.match(/^https?:\/\/([a-z0-9-]+)\.supabase\.(co|in)/i);
    if (m) return 'https://' + m[1].toLowerCase() + '.supabase.' + m[2].toLowerCase();
    if (/^[a-z0-9]{20}$/i.test(v)) return 'https://' + v.toLowerCase() + '.supabase.co';
    return v.replace(/\/+$/, '');
  }
  function normKey(v) { return clean(v).replace(/\s+/g, ''); }
  function netHint(e) {
    var m = (e && e.message) || String(e);
    if (/failed to fetch|networkerror|load failed|timeout|err_/i.test(m)) {
      return 'Endpoint non raggiungibile: verifica la connessione internet oppure ricopia "Project URL" dal menu Copy della dashboard e premi "Incolla URL".';
    }
    if (/invalid api key|jwt|401/i.test(m)) return 'Chiave non valida: ricopia la "Publishable key" dal menu Copy della dashboard e premi "Incolla chiave".';
    if (/relation|does not exist|42P01/i.test(m)) return 'Tabelle mancanti: esegui lo script SQL di creazione tabelle nell\'SQL Editor della dashboard.';
    return m;
  }

  /* ── FOTO REALI: API Wikipedia (cache + fallback categoria) */
  function wikiImg(term) {
    var u = 'https://en.wikipedia.org/w/api.php?action=query&generator=search&gsrsearch=' +
      encodeURIComponent(term) + '&gsrlimit=1&prop=pageimages&piprop=original|thumbnail&pithumbsize=900&format=json&origin=*';
    return withTimeout(fetch(u).then(function (r) { return r.json(); }), 7000).then(function (j) {
      var pages = j && j.query && j.query.pages;
      if (!pages) return null;
      var p = pages[Object.keys(pages)[0]];
      return (p && p.original && p.original.source) || (p && p.thumbnail && p.thumbnail.source) || null;
    }).catch(function () { return null; });
  }
  function coreTitle(t) {
    return String(t || '').replace(/\(.*?\)/g, ' ').replace(/[—–]/g, ' ')
      .replace(/\b(19|20)\d{2}\b/g, ' ').replace(/\s+/g, ' ').trim();
  }
  function resolveImage(row) {
    if (imgCache[row.sku]) return Promise.resolve(imgCache[row.sku]);
    var cat = row.categoria || '';
    var fallback = CAT_FALLBACK[cat] || (/violoncello|cello/i.test(row.titolo || '') ? 'Cello' : 'Electric guitar');
    var terms = [
      ((row.brand || '') + ' ' + coreTitle(row.titolo)).trim(),
      coreTitle(row.titolo),
      fallback
    ];
    function step(i) {
      if (i >= terms.length || !terms[i]) return Promise.resolve(null);
      return wikiImg(terms[i]).then(function (url) {
        if (url) { imgCache[row.sku] = url; save(LS_IMG, imgCache); return url; }
        return step(i + 1);
      });
    }
    return step(0);
  }

  // Le immagini caricate dagli utenti vengono persistite nel bucket condiviso,
  // non come URL blob/data locali al browser del venditore.
  function readStoredImages(value) {
    if (typeof value === 'string') {
      try { value = JSON.parse(value); } catch (e) { value = []; }
    }
    if (!Array.isArray(value)) return [];
    return value.map(function (entry) {
      if (typeof entry === 'string') return entry;
      return entry && (entry.url || entry.publicUrl || entry.u) || '';
    }).filter(function (url) { return /^https:\/\//i.test(String(url || '')); }).slice(0, 6);
  }
  function resolveImages(row) {
    var saved = readStoredImages(row.immagini || row.images || row.image_urls);
    if (saved.length) return Promise.resolve(saved);
    return resolveImage(row).then(function (url) {
      if (url) return [url];
      var cat = row.categoria || 'Vinili';
      return [typeof SMData !== 'undefined' && SMData.art ? SMData.art(cat, row.titolo || 'Articolo') : ''];
    });
  }
  function imageDataUrlToBlob(dataUrl) {
    var match = /^data:(image\/(?:jpeg|jpg|png|webp));base64,([a-z0-9+/=]+)$/i.exec(String(dataUrl || ''));
    if (!match) throw new Error('Formato immagine locale non valido. Ricaricare la fotografia.');
    var mime = match[1].toLowerCase().replace('image/jpg', 'image/jpeg');
    var binary = atob(match[2]);
    var bytes = new Uint8Array(binary.length);
    for (var i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    var blob = new Blob([bytes], { type: mime });
    if (!blob.size || blob.size > 5 * 1024 * 1024) throw new Error('Ogni fotografia deve essere inferiore a 5 MB dopo la compressione.');
    return blob;
  }
  function safePathPart(value) {
    return String(value || 'listing').replace(/[^a-z0-9_-]/gi, '-').slice(0, 80) || 'listing';
  }
  function uploadOneImage(source, sku, index) {
    if (/^https:\/\//i.test(String(source || ''))) return Promise.resolve(source);
    if (!/^data:image\//i.test(String(source || ''))) return Promise.resolve(null);
    if (!client || !client.storage) return Promise.reject(new Error('Supabase Storage non è ancora disponibile.'));
    var blob;
    try { blob = imageDataUrlToBlob(source); } catch (e) { return Promise.reject(e); }
    var ext = blob.type === 'image/png' ? 'png' : blob.type === 'image/webp' ? 'webp' : 'jpg';
    var nonce = (window.crypto && crypto.randomUUID) ? crypto.randomUUID() : (Date.now().toString(36) + Math.random().toString(36).slice(2, 10));
    var path = 'listings/' + safePathPart(sku) + '/' + nonce + '-' + index + '.' + ext;
    return client.storage.from(STORAGE_BUCKET).upload(path, blob, {
      cacheControl: '31536000', contentType: blob.type, upsert: false
    }).then(function (result) {
      if (result.error) throw result.error;
      var publicResult = client.storage.from(STORAGE_BUCKET).getPublicUrl(path);
      var publicUrl = publicResult && publicResult.data && publicResult.data.publicUrl;
      if (!publicUrl) throw new Error('Supabase non ha restituito l’URL pubblico della fotografia.');
      return publicUrl;
    });
  }
  function uploadListingImages(images, sku) {
    var list = Array.isArray(images) ? images.slice(0, 6) : [];
    return Promise.all(list.map(function (source, index) { return uploadOneImage(source, sku, index); }))
      .then(function (urls) { return urls.filter(Boolean); });
  }

  /* ── STILI (solo pannello e toast, nessun badge) ────────── */
  var css = '' +
    ':root{--smc-teal:#0F4C5C;--smc-teal-d:#0A3540;--smc-teal-x:#062A33;--smc-amber:#E8B04B;--smc-ink:#EAF2F4;--smc-mut:#8FB0B8;--smc-ok:#3ECF8E;--smc-warn:#F5A623;--smc-err:#FF6B6B;--smc-info:#5BC0EB;}' +
    '.smc-dot{width:9px;height:9px;border-radius:50%;background:var(--smc-err);flex:0 0 auto;}' +
    '.smc-overlay{position:fixed;inset:0;z-index:9999;background:rgba(6,26,32,.62);backdrop-filter:blur(6px);display:flex;align-items:center;justify-content:center;padding:16px;animation:smc-fade .22s ease;}' +
    '@keyframes smc-fade{from{opacity:0;}to{opacity:1;}}' +
    '.smc-panel{width:min(480px,100%);max-height:min(88vh,760px);display:flex;flex-direction:column;background:linear-gradient(160deg,#0d3d4a 0%,var(--smc-teal-x) 60%,#041d24 100%);border:1px solid rgba(232,176,75,.28);border-radius:18px;color:var(--smc-ink);font:400 14px/1.55 Inter,system-ui,sans-serif;box-shadow:0 30px 80px rgba(0,0,0,.5);overflow:hidden;animation:smc-up .26s cubic-bezier(.2,.9,.3,1.2);}' +
    '@keyframes smc-up{from{transform:translateY(18px);opacity:0;}to{transform:none;opacity:1;}}' +
    '.smc-head{display:flex;align-items:center;justify-content:space-between;padding:18px 20px 14px;border-bottom:1px solid rgba(232,176,75,.18);background:radial-gradient(120% 140% at 0% 0%,rgba(232,176,75,.14),transparent 55%);}' +
    '.smc-title{font:800 17px/1.2 "Plus Jakarta Sans",Inter,sans-serif;letter-spacing:.01em;}' +
    '.smc-title small{display:block;font:600 10px/1.6 Inter,sans-serif;letter-spacing:.22em;color:var(--smc-amber);text-transform:uppercase;}' +
    '.smc-x{background:none;border:0;color:var(--smc-mut);font-size:20px;cursor:pointer;padding:4px 8px;border-radius:8px;}' +
    '.smc-x:hover{color:var(--smc-ink);background:rgba(255,255,255,.07);}' +
    '.smc-body{padding:16px 20px 20px;overflow-y:auto;}' +
    '.smc-body::-webkit-scrollbar,.smc-log::-webkit-scrollbar{width:8px;}' +
    '.smc-body::-webkit-scrollbar-track,.smc-log::-webkit-scrollbar-track{background:rgba(255,255,255,.04);border-radius:8px;}' +
    '.smc-body::-webkit-scrollbar-thumb,.smc-log::-webkit-scrollbar-thumb{background:linear-gradient(var(--smc-teal),var(--smc-amber));border-radius:8px;}' +
    '.smc-body::-webkit-scrollbar-thumb:hover,.smc-log::-webkit-scrollbar-thumb:hover{background:var(--smc-amber);}' +
    '.smc-status{display:flex;align-items:center;gap:10px;padding:11px 14px;border-radius:12px;background:rgba(255,255,255,.05);border:1px solid rgba(255,255,255,.08);margin-bottom:14px;font-weight:600;}' +
    '.smc-grid{display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin-bottom:14px;}' +
    '.smc-cell{padding:10px 8px;border-radius:11px;background:rgba(255,255,255,.045);border:1px solid rgba(255,255,255,.07);text-align:center;transition:border-color .15s;}' +
    '.smc-cell:hover{border-color:rgba(232,176,75,.4);}' +
    '.smc-cell b{display:block;font:800 19px/1.2 "Plus Jakarta Sans",Inter,sans-serif;color:var(--smc-amber);}' +
    '.smc-cell span{font:600 9.5px/1.4 Inter,sans-serif;letter-spacing:.14em;text-transform:uppercase;color:var(--smc-mut);}' +
    '.smc-actions{display:flex;flex-wrap:wrap;gap:8px;margin-bottom:14px;}' +
    '.smc-btn{flex:1 1 auto;padding:10px 14px;border-radius:10px;border:1px solid rgba(232,176,75,.4);background:linear-gradient(135deg,rgba(232,176,75,.16),rgba(232,176,75,.05));color:var(--smc-ink);font:700 12.5px/1 Inter,sans-serif;cursor:pointer;transition:transform .15s,background .15s;text-align:center;text-decoration:none;display:inline-block;box-sizing:border-box;}' +
    '.smc-btn:hover{transform:translateY(-1px);background:linear-gradient(135deg,rgba(232,176,75,.3),rgba(232,176,75,.12));}' +
    '.smc-btn:active{transform:translateY(0);}' +
    '.smc-btn.primary{background:linear-gradient(135deg,var(--smc-amber),#d99a2b);color:#241a05;border-color:transparent;}' +
    '.smc-btn.ghost{border-color:rgba(255,255,255,.16);background:rgba(255,255,255,.04);color:var(--smc-mut);}' +
    '.smc-log{max-height:170px;overflow-y:auto;border-radius:11px;background:rgba(0,0,0,.28);border:1px solid rgba(255,255,255,.07);padding:10px 12px;font:500 11.5px/1.7 ui-monospace,Consolas,monospace;}' +
    '.smc-log p{margin:0;color:var(--smc-mut);white-space:pre-wrap;}' +
    '.smc-log p b{color:#6fc3d4;font-weight:600;}' +
    '.smc-log p.ok b{color:var(--smc-ok);} .smc-log p.err b{color:var(--smc-err);} .smc-log p.warn b{color:var(--smc-warn);}' +
    '.smc-field{margin-bottom:12px;}' +
    '.smc-field label{display:block;font:700 10.5px/1.6 Inter,sans-serif;letter-spacing:.16em;text-transform:uppercase;color:var(--smc-amber);margin-bottom:5px;}' +
    '.smc-field input{width:100%;box-sizing:border-box;padding:11px 13px;border-radius:10px;border:1px solid rgba(255,255,255,.16);background:rgba(0,0,0,.3);color:var(--smc-ink);font:500 13px/1.4 ui-monospace,Consolas,monospace;outline:none;transition:border-color .15s,box-shadow .15s;}' +
    '.smc-field input:focus{border-color:var(--smc-amber);box-shadow:0 0 0 3px rgba(232,176,75,.18);}' +
    '.smc-recover{border:1px solid rgba(91,192,235,.35);background:linear-gradient(135deg,rgba(91,192,235,.12),rgba(15,76,92,.25));border-radius:12px;padding:12px 14px;margin-bottom:14px;}' +
    '.smc-recover h4{margin:0 0 6px;font:800 12.5px/1.3 "Plus Jakarta Sans",Inter,sans-serif;color:var(--smc-info);letter-spacing:.02em;}' +
    '.smc-steps{margin:0 0 10px;padding-left:18px;font-size:12.5px;color:var(--smc-ink);}' +
    '.smc-steps li{margin-bottom:4px;}' +
    '.smc-steps code{background:rgba(0,0,0,.35);padding:1px 5px;border-radius:5px;color:var(--smc-amber);font-size:11.5px;}' +
    '.smc-toast{position:fixed;left:50%;bottom:24px;transform:translateX(-50%);z-index:10000;padding:12px 20px;border-radius:12px;background:var(--smc-teal-d);color:var(--smc-ink);border:1px solid rgba(232,176,75,.4);font:600 13px/1.4 Inter,sans-serif;box-shadow:0 14px 40px rgba(0,0,0,.4);animation:smc-up .25s ease;max-width:min(92vw,480px);text-align:center;}' +
    '.smc-toast-success{border-color:var(--smc-ok);} .smc-toast-error{border-color:var(--smc-err);} .smc-toast-warning{border-color:var(--smc-warn);}' +
    '.smc-toast.out{opacity:0;transition:opacity .3s;}' +
    '@media(max-width:520px){.smc-grid{grid-template-columns:repeat(2,1fr);}}';
  var st = document.createElement('style'); st.textContent = css; document.head.appendChild(st);

  /* ── SDK LOADER (doppio CDN, graceful) ──────────────────── */
  function loadSDK() {
    if (window.supabase && window.supabase.createClient) return Promise.resolve();
    var urls = [
      'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2',
      'https://unpkg.com/@supabase/supabase-js@2/dist/umd/supabase.min.js'
    ];
    return new Promise(function (res, rej) {
      var i = 0;
      (function next() {
        if (window.supabase && window.supabase.createClient) return res();
        if (i >= urls.length) return rej(new Error('SDK non raggiungibile'));
        var s = document.createElement('script');
        s.src = urls[i++];
        s.onload = function () { (window.supabase && window.supabase.createClient) ? res() : next(); };
        s.onerror = next;
        document.head.appendChild(s);
      })();
    });
  }

  /* ── UTENTI CLOUD ───────────────────────────────────────── */
  function me() { 
    try { 
      if (typeof SMAuth === 'undefined') return null;
      var u = SMAuth.current ? SMAuth.current() : null;
      if (!u) return null;
      // Accetta sia oggetti che stringhe
      return {
        email: u.email || (typeof u === 'string' ? u : null),
        name: u.name || u.nome || (typeof u === 'string' ? u : 'Utente')
      };
    } catch (e) { 
      return null; 
    } 
  }
  
  // Crea/recupera un profilo cloud associato all'account locale dimostrativo.
  function ensureUser() {
    var u = me();
    var email = u && u.email ? u.email : null;
    var name = u && u.name ? u.name : 'Utente';
    
    // Non creare profili cloud fittizi: la pubblicazione richiede un account locale.
    if (!email) {
      log('Sincronizzazione sospesa: accedere a un account prima di pubblicare.', 'warn');
      return Promise.resolve(null);
    }
    email = String(email).trim().toLowerCase();
    if (map.user[email]) return Promise.resolve(map.user[email]);
    
    return client.from('utenti').select('id').eq('email', email).maybeSingle().then(function (r) {
      if (r.data && r.data.id) { 
        map.user[email] = r.data.id; 
        save(LS_MAP, map); 
        return r.data.id; 
      }
      // Crea nuovo utente cloud
      return client.from('utenti').insert({ 
        email: email, 
        nome: name, 
        cognome: '', 
        ruolo: 'venditore' 
      }).select('id').single()
        .then(function (ins) { 
          if (ins.data) { 
            map.user[email] = ins.data.id; 
            save(LS_MAP, map); 
            log('Utente cloud creato: ' + name + ' (' + email + ')', 'ok');
            return ins.data.id; 
          } 
          return null; 
        });
    }).catch(function (err) { 
      log('Errore ensureUser: ' + err.message, 'err');
      return null; 
    });
  }
  
  function articleId(sku) {
    if (map.sku[sku]) return Promise.resolve(map.sku[sku]);
    return client.from('articoli').select('id').eq('sku', sku).maybeSingle().then(function (r) {
      if (r.data) { map.sku[sku] = r.data.id; save(LS_MAP, map); return r.data.id; }
      return null;
    }).catch(function () { return null; });
  }

  /* ── SEED (catalogo reale SoundMarket) ──────────────────── */
  var SELLERS = [
    ['Marco_R', 'marco_r'], ['Giulia_V', 'giulia_v'], ['VinileLover', 'vinilelover'], ['GuitarHero88', 'guitarhero88'],
    ['BassMan_Funk', 'bassman_funk'], ['SynthWave', 'synthwave'], ['StudioPro', 'studiopro'], ['FolkSinger', 'folksinger']
  ];
  var SEED = [
    ['STR-001', 'Chitarre Elettriche', 'Fender Player Stratocaster MIM 2019 Sunburst', 'Fender', 2019, 'Eccellente', 649.00, 'Marco_R', 'Player Series Messico, corpo ontano, manico acero Modern C, tre pickup Player Alnico 5. Setup professionale, custodia imbottita inclusa.'],
    ['STR-002', 'Chitarre Elettriche', 'Gibson Les Paul Standard 60s Bourbon Burst', 'Gibson', 2020, 'Near Mint', 2190.00, 'GuitarHero88', 'Top acero fiammato AAA, Burstbucker 61R/61T, manico Slim Taper. Custodia rigida e certificato di autenticità.'],
    ['STR-003', 'Chitarre Elettriche', 'Ibanez RG550 Genesis Collection Purple Neon', 'Ibanez', 2019, 'Eccellente', 879.00, 'GuitarHero88', 'Genesis giapponese, ponte Edge a doppia bloccatura, configurazione HSH DiMarzio. Astuccio originale.'],
    ['STR-004', 'Chitarre Elettriche', 'Fender American Professional II Telecaster MN', 'Fender', 2021, 'Near Mint', 1590.00, 'Marco_R', 'Pickup V-Mod II, manico Deep C con rolled edges, ponte 3 sellette in ottone. Custodia rigida Elite.'],
    ['STR-005', 'Chitarre Elettriche', 'PRS SE Custom 24 Eriza Verde', 'PRS', 2022, 'Eccellente', 749.00, 'Giulia_V', 'SE Custom 24 coreana, top acero fiammato, pickup 85/15 S con coil tap. Gig bag premium inclusa.'],
    ['BAS-004', 'Bassi', 'Fender Precision Bass 1974 Sunburst', 'Fender', 1974, 'Buono', 1350.00, 'BassMan_Funk', 'Precision originale 1974, corpo frassino, manico acero, split single-coil originale. Scala 34", 20 tasti vintage.'],
    ['CD-002', 'CD', 'Depeche Mode — Violator (Original 1990)', 'Mute', 1990, 'Mint', 22.50, 'SynthWave', 'CD originale Mute CD STUMM 64, prima edizione 1990. Booklet e retrocopertina integri.'],
    ['CD-003', 'CD', 'Amy Winehouse — Back to Black (Deluxe)', 'Island', 2007, 'Mint', 16.90, 'Giulia_V', 'Edizione Deluxe con bonus disc di remix e B-side. Digipak originale senza usura.'],
    ['PED-001', 'Pedali Effetto', 'Boss DD-7 Digital Delay', 'Boss', 2015, 'Molto Buono', 119.00, 'GuitarHero88', 'Delay digitale 40s, modalità Analog/Modulate/Reverse/Tap Tempo. Scatola e manuale originali.'],
    ['PED-002', 'Pedali Effetto', 'Ibanez TS9 Tube Screamer (RI Japan)', 'Ibanez', 2018, 'Eccellente', 149.00, 'GuitarHero88', 'Riedizione giapponese con chip JRC4558D originale, true bypass modificato pro. Scatola originale.'],
    ['PED-003', 'Pedali Effetto', 'Electro-Harmonix Big Muff Pi NYC', 'Electro-Harmonix', 2016, 'Buono', 89.00, 'GuitarHero88', 'Fuzz NYC reissue, sustain infinito, transistor originali verificati. Grafica usurata, circuito impeccabile.'],
    ['PED-004', 'Pedali Effetto', 'Strymon BigSky Multidimensional Reverb', 'Strymon', 2021, 'Near Mint', 429.00, 'SynthWave', '12 algoritmi di riverbero, MIDI in/out/thru, 300 preset. Alimentatore originale incluso.'],
    ['AMP-001', 'Amplificatori', 'Marshall DSL40CR Combo', 'Marshall', 2020, 'Eccellente', 649.00, 'Marco_R', 'Combo valvolare 40W, finale EL34, due canali, riverbero digitale, Celestion V-Type 12". Cover inclusa.'],
    ['AMP-002', 'Amplificatori', 'Fender Blues Junior IV', 'Fender', 2021, 'Molto Buono', 579.00, 'Giulia_V', 'Combo 15W EL84, Celestion A-Type 12", riverbero a molla reale, Fat switch. Cover Fender inclusa.'],
    ['AMP-003', 'Amplificatori', 'Vox AC30C2 Combo', 'Vox', 2018, 'Eccellente', 1090.00, 'Marco_R', '30W EL84, canali Normal e Top Boost, 2x12 Celestion G12M Greenback. Tremolo e riverbero a molla.'],
    ['MIC-001', 'Microfoni', 'Shure SM7B Cardioid Dynamic', 'Shure', 2020, 'Near Mint', 359.00, 'StudioPro', 'Riferimento broadcast e rock. Low-cut e presence boost commutabili. Windscreen A7WS e yoke inclusi.'],
    ['MIC-002', 'Microfoni', 'Neumann U87 Ai Studio Set Nickel', 'Neumann', 2014, 'Eccellente', 2790.00, 'StudioPro', 'Tre pattern commutabili, pad -10dB. Sospensione EA87, scatola legno originale.'],
    ['MIC-003', 'Microfoni', 'Shure SM58 LC Vocal Dynamic', 'Shure', 2019, 'Molto Buono', 89.00, 'StudioPro', 'Il microfono da live più venduto al mondo. Griglia antischiacciamento intatta. Clip inclusa.'],
    ['ARC-001', 'Archi', 'Violino Stentor Student II 4/4 Completo', 'Stentor', 2021, 'Buono', 219.00, 'FolkSinger', 'Top abete massello, fondo acero fiammato, piroli ebano. Arco crine, pece e custodia sagomata.'],
    ['ARC-002', 'Archi', 'Violoncello Cremona SC-100 4/4', 'Cremona', 2018, 'Molto Buono', 649.00, 'FolkSinger', 'Setup liutaio 2023, ponticello Aubert, corde Larsen Soloist. Archetto brasilwood e custodia con ruote.']
  ];
  function seedIfEmpty(force) {
    return client.from('articoli').select('id', { count: 'exact', head: true }).then(function (r) {
      if (!force && (r.count || 0) > 0) { log('Catalogo cloud già popolato (' + r.count + ' articoli).', 'ok'); return null; }
      log('Seed del catalogo cloud in corso…', 'warn');
      var chain = Promise.resolve();
      SELLERS.forEach(function (s) {
        chain = chain.then(function () {
          return client.from('utenti').select('id').eq('email', s[1] + '@soundmarket.local').maybeSingle().then(function (q) {
            if (q.data) { map.seller[s[0]] = q.data.id; return null; }
            return client.from('utenti').insert({ email: s[1] + '@soundmarket.local', nome: s[0], cognome: '', ruolo: 'venditore' }).select('id').single()
              .then(function (i) { if (i.data) map.seller[s[0]] = i.data.id; });
          });
        });
      });
      return chain.then(function () {
        save(LS_MAP, map);
        var rows = SEED.map(function (a) {
          return { sku: a[0], categoria: a[1], titolo: a[2], brand: a[3], anno: a[4], grading: a[5], prezzo: a[6], descrizione: a[8], id_venditore: map.seller[a[7]] || null };
        });
        return client.from('articoli').upsert(rows, { onConflict: 'sku' });
      }).then(function (res) {
        if (res && res.error) throw res.error;
        log('Seed completato: ' + SEED.length + ' articoli pubblicati nel cloud.', 'ok');
        return pullItems();
      });
    });
  }

  /* ── PULL: articoli cloud e fotografie condivise ─────────── */
  function pullItems() {
    return client.from('articoli').select('*').order('id').then(function (r) {
      if (r.error) throw r.error;
      var localItems = load('sm.userItems', []);
      var localBySku = {};
      localItems.forEach(function (item) { localBySku[item.sku] = item; });
      var seedSkus = {};
      (typeof SMData !== 'undefined' ? SMData.ITEMS : []).forEach(function (item) { seedSkus[item.sku] = true; });
      var sellers = {};
      return client.from('utenti').select('id,nome,email').then(function (u) {
        if (u.error) throw u.error;
        (u.data || []).forEach(function (user) {
          sellers[user.id] = { name: user.nome || 'Venditore', email: user.email || '' };
        });
        var rows = r.data || [];
        rows.forEach(function (row) { if (row.sku) map.sku[row.sku] = row.id; });
        save(LS_MAP, map);
        var added = 0, updated = 0;
        var jobs = rows.map(function (row) {
          if (!row.sku || seedSkus[row.sku]) return Promise.resolve(false);
          var owner = sellers[row.id_venditore] || { name: 'Venditore cloud', email: '' };
          return resolveImages(row).then(function (images) {
            var cloudItem = {
              sku: row.sku,
              category: row.categoria || 'Vinili',
              title: row.titolo || 'Articolo senza titolo',
              brand: row.brand || '',
              year: row.anno || null,
              grading: row.grading || 'Buono',
              price: Number(row.prezzo) || 0,
              size: 'M',
              seller: { name: owner.name, city: 'Cloud', rating: 5, sales: 0, response: '1 h', verified: false, reviews: [] },
              sellerEmail: owner.email,
              desc: row.descrizione || '',
              specs: { Brand: row.brand || '—', Grading: row.grading || '—', Anno: row.anno ? String(row.anno) : '—' },
              condition: { estetica: 90, meccanica: 95, elettronica: 98, difetti: 'Nessun difetto dichiarato oltre a quanto descritto' },
              images: images,
              audioProfile: typeof SMData !== 'undefined' ? SMData.audioProfile(row.categoria || 'Vinili') : null,
              createdAt: row.created_at ? Date.parse(row.created_at) : now(),
              verified: false,
              seed: false,
              cloud: true
            };
            var existing = localBySku[row.sku];
            if (existing && !existing.cloud) return false; // non sovrascrivere una bozza locale non ancora sincronizzata
            if (existing) {
              Object.assign(existing, cloudItem);
              updated++;
            } else {
              localItems.push(cloudItem);
              localBySku[row.sku] = cloudItem;
              added++;
            }
            return true;
          });
        });
        return Promise.all(jobs).then(function () {
          if (added || updated) {
            save('sm.userItems', localItems);
            log('Catalogo cloud aggiornato: ' + added + ' nuove inserzioni, ' + updated + ' aggiornate (foto condivise incluse).', 'ok');
            rerender();
          }
          return added + updated;
        });
      });
    });
  }

function rerender() { try { if (typeof SMApp !== 'undefined' && SMApp.renderAll) SMApp.renderAll(); } catch (e) {} }
  /* ── PULL: ordini → notifica al venditore ───────────────── */
  function pullOrders() {
    var u = me(); if (!u) return Promise.resolve(0);
    return client.from('ordini').select('*').order('id').then(function (r) {
      if (r.error) throw r.error;
      var notified = load(LS_NOTIFIED, []); var hits = 0;
      var mine = {};
      (typeof SMData !== 'undefined' ? SMData.ITEMS : []).concat(load('sm.userItems', [])).forEach(function (i) {
        var sn = typeof i.seller === 'object' ? i.seller.name : i.seller;
        if (sn === u.name || (i.sellerEmail && i.sellerEmail === u.email)) mine[i.sku] = i;
      });
      (r.data || []).forEach(function (o) {
        var sku = null;
        for (var s in map.sku) if (map.sku[s] === o.id_articolo) sku = s;
        if (!sku || !mine[sku] || notified.indexOf(o.id) >= 0) return;
        notified.push(o.id); hits++;
        var msg = o.stato === 'annullato'
          ? 'Contestazione accolta: ordine ' + o.id + ' rimborsato (€ ' + Number(o.totale).toFixed(2) + ').'
          : 'Vendita! Il tuo articolo «' + mine[sku].title + '» è stato acquistato. € ' + Number(o.totale).toFixed(2) + ' in escrow.';
        toast(msg, o.stato === 'annullato' ? 'warning' : 'success');
        log(msg, o.stato === 'annullato' ? 'warn' : 'ok');
      });
      save(LS_NOTIFIED, notified);
      return hits;
    });
  }

  /* ── WRITE-THROUGH: locale → cloud ──────────────────────── */
  function syncKey(key, value, previous) {
    if (!client) return Promise.resolve();
    if (key === 'sm.userItems') return syncItems(value || [], previous || []);
    if (key.indexOf('sm.threads.') === 0) return syncThreads(value || []);
    if (/orders|ordini/i.test(key)) return syncOrders(value || []);
    if (/fav|prefer/i.test(key)) return syncFavs(value || []);
    return Promise.resolve();
  }
  
  // Le inserzioni condivise includono ora gli URL persistenti nel bucket listing-images.
  function syncItems(list, previous) {
    list = Array.isArray(list) ? list : [];
    previous = Array.isArray(previous) ? previous : [];

    var activeUser = me();
    if (!activeUser || !activeUser.email) {
      log('Sincronizzazione sospesa: nessuna sessione utente attiva.', 'warn');
      return Promise.resolve({ saved: 0, removed: 0, pending: true });
    }

    var email = String(activeUser.email).trim().toLowerCase();
    var owned = list.filter(function (item) {
      return item && item.sku && !item.seed && item.sellerEmail &&
        String(item.sellerEmail).trim().toLowerCase() === email;
    });

    log(
      'Sincronizzazione annunci: ' + owned.length +
      ' annunci associati all’account ' + email + '.',
      owned.length ? 'info' : 'warn'
    );

    // Se il sito viene usato mentre la connessione è ancora in avvio,
    // non scartare l'annuncio: afterConnect riproverà la sincronizzazione.
    if (!client || !client.storage) {
      log('Cloud non ancora pronto: annunci mantenuti in locale e messi in attesa della connessione.', 'warn');
      return Promise.resolve({ saved: 0, removed: 0, pending: true });
    }

    return ensureUser().then(function (uid) {
      if (!uid) throw new Error('Profilo venditore cloud non disponibile.');

      var chain = Promise.resolve();
      var savedCount = 0;

      owned.forEach(function (item) {
        chain = chain.then(function () {
          var sourceImages = Array.isArray(item.images) ? item.images : [];

          log(
            'Annuncio ' + item.sku + ': caricamento di ' + sourceImages.length + ' foto su Storage.',
            'info'
          );

          return uploadListingImages(sourceImages, item.sku).then(function (imageUrls) {
            if (sourceImages.length !== imageUrls.length) {
              throw new Error(
                'Caricamento foto incompleto per ' + item.sku +
                ': ' + imageUrls.length + ' di ' + sourceImages.length + ' foto trasferite.'
              );
            }

            // Gli URL permanenti vengono salvati sia nell'annuncio cloud
            // sia nella copia locale, così gli altri browser vedono le foto.
            item.images = imageUrls;

            var row = {
              sku: item.sku,
              categoria: item.category,
              titolo: item.title,
              brand: item.brand || '',
              anno: item.year || null,
              grading: item.grading || '',
              prezzo: Number(item.price) || 0,
              descrizione: item.desc || '',
              id_venditore: uid,
              immagini: imageUrls
            };

            return client.from('articoli')
              .select('id,id_venditore')
              .eq('sku', item.sku)
              .maybeSingle()
              .then(function (found) {
                if (found.error) throw found.error;

                var write;
                if (found.data) {
                  if (String(found.data.id_venditore || '') !== String(uid)) {
                    throw new Error('Codice annuncio già associato a un altro venditore: ' + item.sku + '.');
                  }
                  write = client.from('articoli')
                    .update(row)
                    .eq('id', found.data.id)
                    .eq('id_venditore', uid)
                    .select('id')
                    .single();
                } else {
                  write = client.from('articoli').insert(row).select('id').single();
                }

                return write.then(function (result) {
                  if (result.error) throw result.error;
                  if (result.data && result.data.id) map.sku[item.sku] = result.data.id;
                  savedCount++;
                  log('Annuncio ' + item.sku + ' salvato nel database con ' + imageUrls.length + ' foto.', 'ok');
                });
              });
          }).catch(function (error) {
            var detail = error && error.message ? error.message : String(error);
            log('Errore sync articolo ' + item.sku + ': ' + detail, 'err');
            throw error;
          });
        });
      });

      return chain.then(function () {
        try {
          save('sm.userItems', list);
        } catch (e) {
          log('Impossibile aggiornare la cache locale delle inserzioni: ' + e.message, 'warn');
        }

        save(LS_MAP, map);

        var currentSkus = {};
        owned.forEach(function (item) { currentSkus[item.sku] = true; });

        var removed = previous.filter(function (item) {
          return item && item.sku && !item.seed && item.sellerEmail &&
            String(item.sellerEmail).trim().toLowerCase() === email &&
            !currentSkus[item.sku];
        });

        var deletionChain = Promise.resolve();
        removed.forEach(function (item) {
          deletionChain = deletionChain.then(function () {
            return client.from('articoli')
              .delete()
              .eq('sku', item.sku)
              .eq('id_venditore', uid)
              .then(function (result) {
                if (result.error) throw result.error;
                delete map.sku[item.sku];
              });
          });
        });

        return deletionChain.then(function () {
          save(LS_MAP, map);
          if (savedCount || removed.length) {
            log('Cloud sincronizzato: ' + savedCount + ' inserzioni aggiornate, ' + removed.length + ' rimosse.', 'ok');
          }
          return { saved: savedCount, removed: removed.length, pending: false };
        });
      });
    });
  }

  function syncThreads(list) {
    return ensureUser().then(function (uid) {
      if (!uid) return null;
      var chain = Promise.resolve();
      list.forEach(function (t) {
        chain = chain.then(function () {
          return articleId(t.sku).then(function (aid) {
            if (!aid) return null;
            var accepted = (t.msgs || []).some(function (m) { return m.kind === 'offer' && m.status === 'accepted'; });
            var row = { id_articolo: aid, id_acquirente: uid, stato: accepted ? 'accettata' : 'aperta' };
            var p = map.thread[t.id]
              ? client.from('trattative').update(row).eq('id', map.thread[t.id])
              : client.from('trattative').insert(row).select('id').single().then(function (r) { if (r.data) map.thread[t.id] = r.data.id; });
            return Promise.resolve(p).then(function () {
              save(LS_MAP, map);
              var tid = map.thread[t.id]; if (!tid) return null;
              var lastKey = 'sm.sb.msglast.' + t.id;
              var last = load(lastKey, 0);
              var fresh = (t.msgs || []).filter(function (m) { return (m.ts || 0) > last && m.t; });
              if (!fresh.length) return null;
              var rows = fresh.map(function (m) {
                return { id_trattativa: tid, mittente: m.f === 'me' ? uid : null, testo: m.t + (m.kind === 'offer' ? ' [offerta € ' + Number(m.amount).toFixed(2) + ' — ' + m.status + ']' : '') };
              });
              return client.from('messaggi').insert(rows).then(function () {
                save(lastKey, Math.max.apply(null, fresh.map(function (m) { return m.ts || 0; })));
                log('Sync: ' + rows.length + ' messaggi della trattativa ' + t.sku + ' → cloud.', 'ok');
              });
            });
          });
        });
      });
      return chain;
    });
  }
  function syncOrders(list) {
    return ensureUser().then(function (uid) {
      if (!uid) return null;
      var chain = Promise.resolve(); var n = 0;
      list.forEach(function (o) {
        chain = chain.then(function () {
          return articleId(o.sku).then(function (aid) {
            if (!aid) return null;
            var stato = o.refundedAt ? 'annullato' : (o.confirmedAt ? 'consegnato' : 'in_lavorazione');
            var row = { id_articolo: aid, id_acquirente: uid, totale: Number(o.total) || 0, stato: stato };
            var p = map.order[o.id]
              ? client.from('ordini').update({ stato: stato }).eq('id', map.order[o.id])
              : client.from('ordini').insert(row).select('id').single().then(function (r) { if (r.data) { map.order[o.id] = r.data.id; n++; } });
            return Promise.resolve(p).then(function () { save(LS_MAP, map); });
          });
        });
      });
      return chain.then(function () { if (n) { log('Sync: ' + n + ' ordini registrati nel cloud (escrow).', 'ok'); toast('Ordine registrato nel database cloud: il venditore lo vedrà in tempo reale.', 'success'); } });
    });
  }
  function syncFavs(list) {
    return ensureUser().then(function (uid) {
      if (!uid) return null;
      var skus = list.map(function (x) { return typeof x === 'string' ? x : (x && x.sku); }).filter(Boolean);
      var chain = Promise.resolve(); var ids = [];
      skus.forEach(function (s) { chain = chain.then(function () { return articleId(s).then(function (id) { if (id) ids.push(id); }); }); });
      return chain.then(function () {
        return client.from('preferiti').delete().eq('id_utente', uid).then(function () {
          if (!ids.length) return null;
          return client.from('preferiti').insert(ids.map(function (id) { return { id_utente: uid, id_articolo: id }; }));
        });
      }).then(function () { log('Sync: lista preferiti (' + skus.length + ') → tabella N:M cloud.', 'ok'); });
    });
  }
  function hookStore() {
    if (typeof SMU === 'undefined' || !SMU.store || SMU.store.__cloudHooked) return;
    var origSet = SMU.store.set.bind(SMU.store);
    var origGet = SMU.store.get.bind(SMU.store);
    SMU.store.set = function (k, v) {
      var previous = k === 'sm.userItems' ? origGet(k, []) : null;
      var r = origSet(k, v);
      if (
  client &&
  typeof k === 'string' &&
  k !== 'sm.userItems' &&
  k.indexOf('sm.') === 0 &&
  k.indexOf('sm.sb.') !== 0 &&
  k.indexOf('sm.photo') !== 0
) {
        clearTimeout(syncTimer);
        syncTimer = setTimeout(function () {
          setStatus('sync');
          syncKey(k, v, previous).then(function () {
            setStatus('online'); state.lastSync = now(); refreshCounts();
          }).catch(function (e) {
            setStatus('offline');
            log('Sync fallita (' + k + '): ' + netHint(e), 'err');
            if (k === 'sm.userItems') toast('Annuncio salvato nel browser, ma non ancora condiviso. Verifica la connessione Supabase e Storage.', 'warning');
            queueRetry(k, v, previous);
          });
        }, 450);
      }
      return r;
    };
    SMU.store.__cloudHooked = true;
  }
  var pending = [];
  function queueRetry(k, v, previous) {
    // Mantiene un solo tentativo pendente per chiave: per gli annunci
    // è sempre preferibile riprovare l'ultima lista completa.
    var existing = -1;
    for (var i = 0; i < pending.length; i++) {
      if (pending[i][0] === k) { existing = i; break; }
    }
    var job = [k, v, previous];
    if (existing >= 0) pending[existing] = job;
    else pending.push(job);
    clearTimeout(retryTimer);
    retryTimer = setTimeout(flushRetry, 15000);
  }
  function flushRetry() {
    if (!client || !pending.length) return;
    var job = pending.shift();
    setStatus('sync');
    syncKey(job[0], job[1], job[2]).then(function () {
      state.lastSync = now();
      setStatus('online');
      refreshCounts();
      if (pending.length) { clearTimeout(retryTimer); retryTimer = setTimeout(flushRetry, 1500); }
    }).catch(function (error) {
      setStatus('offline');
      log('Nuovo tentativo di sincronizzazione non riuscito: ' + netHint(error), 'warn');
      pending.push(job);
      clearTimeout(retryTimer);
      retryTimer = setTimeout(flushRetry, 15000);
    });
  }

  /* ── REALTIME + POLLING FALLBACK ────────────────────────── */
  function subscribe() {
    try {
      client.channel('sm-live')
        .on('postgres_changes', { event: '*', schema: 'public', table: 'articoli' }, function () { debouncePull(); })
        .on('postgres_changes', { event: '*', schema: 'public', table: 'ordini' }, function () { pullOrders().catch(function () {}); refreshCounts(); })
        .subscribe(function (s) {
          if (s === 'SUBSCRIBED') log('Realtime attivo: articoli e ordini live tra dispositivi.', 'ok');
          if (s === 'CHANNEL_ERROR' || s === 'TIMED_OUT') startPolling();
        });
    } catch (e) { startPolling(); }
    startPolling(45000);
  }
  var pullT = null;
  function debouncePull() { clearTimeout(pullT); pullT = setTimeout(function () { pullItems().then(function () { refreshCounts(); }).catch(function () {}); }, 600); }
  function startPolling(ms) {
    clearInterval(pollTimer);
    pollTimer = setInterval(function () {
      if (!client) return;
      pullItems().then(function () { return pullOrders(); }).then(function () { refreshCounts(); }).catch(function () {});
    }, ms || 25000);
  }

  /* ── COUNTS / STATUS / UI (solo pannello) ───────────────── */
  function refreshCounts() {
    if (!client) return Promise.resolve();
    var tables = ['utenti', 'articoli', 'trattative', 'messaggi', 'ordini', 'preferiti'];
    return Promise.all(tables.map(function (t) {
      return client.from(t).select('*', { count: 'exact', head: true }).then(function (r) { state.counts[t] = r.count || 0; }).catch(function () { state.counts[t] = '—'; });
    })).then(renderCounts);
  }
  function setStatus(s) { state.status = s; renderStatus(); }
  function renderStatus() {
    if (!ui.status) return;
    var txt = state.status === 'online' ? 'Connesso a Supabase · sync live attiva' : (state.status === 'sync' ? 'Sincronizzazione in corso…' : 'Non connesso');
    ui.status.innerHTML = '<span class="smc-dot" style="background:' + (state.status === 'online' ? 'var(--smc-ok)' : state.status === 'sync' ? 'var(--smc-warn)' : 'var(--smc-err)') + '"></span>' + txt + (state.lastSync ? ' · ultimo sync ' + new Date(state.lastSync).toLocaleTimeString('it-IT') : '');
  }
  function renderCounts() {
    if (!ui.grid) return;
    var labels = { utenti: 'Utenti', articoli: 'Articoli', trattative: 'Trattative', messaggi: 'Messaggi', ordini: 'Ordini', preferiti: 'Preferiti' };
    ui.grid.innerHTML = Object.keys(labels).map(function (k) {
      return '<div class="smc-cell"><b>' + (state.counts[k] != null ? state.counts[k] : '—') + '</b><span>' + labels[k] + '</span></div>';
    }).join('');
  }
  function renderLog() {
    if (!ui.log) return;
    ui.log.innerHTML = state.log.map(function (l) {
      return '<p class="' + l.k + '"><b>' + l.t + '</b>  ' + l.m.replace(/</g, '&lt;') + '</p>';
    }).join('') || '<p><b>—</b>  In attesa di eventi…</p>';
    ui.log.scrollTop = 0;
  }

  /* ── APPUNTI (graceful) ─────────────────────────────────── */
  function readClip(cb) {
    if (navigator.clipboard && navigator.clipboard.readText) navigator.clipboard.readText().then(cb).catch(function () { cb(null); });
    else cb(null);
  }
  function copyText(t, okMsg) {
    function ok() { toast(okMsg, 'success'); log(okMsg, 'ok'); }
    function fb() {
      var ta = document.createElement('textarea');
      ta.value = t; ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.select();
      try { document.execCommand('copy'); ok(); } catch (e) { toast('Copia non riuscita dal browser.', 'error'); }
      ta.remove();
    }
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(t).then(ok).catch(fb);
    else fb();
  }

  /* ── PANNELLO CLOUD (Ctrl+Alt+C / SMCloud.open()) ───────── */
  function openPanel() {
    if (ui.overlay) { closePanel(); return; }
    ui.overlay = document.createElement('div');
    ui.overlay.className = 'smc-overlay';
    ui.overlay.innerHTML =
      '<div class="smc-panel" role="dialog" aria-label="Pannello database cloud">' +
      '<div class="smc-head"><div class="smc-title"><small>SoundMarket · Supabase</small>Database Cloud</div><button class="smc-x" aria-label="Chiudi">×</button></div>' +
      '<div class="smc-body">' +
      '<div class="smc-status"></div>' +
      '<div class="smc-grid"></div>' +
      '<div class="smc-actions">' +
      '<button class="smc-btn primary" data-a="sync">Sincronizza ora</button>' +
      '<button class="smc-btn" data-a="seed">Pubblica catalogo seed</button>' +
      '<button class="smc-btn" data-a="copykey">Copia chiave (ricrea txt)</button>' +
      '<button class="smc-btn ghost" data-a="key">Cambia chiave</button>' +
      '</div>' +
      '<div class="smc-log"></div>' +
      '</div></div>';
    document.body.appendChild(ui.overlay);
    ui.status = ui.overlay.querySelector('.smc-status');
    ui.grid = ui.overlay.querySelector('.smc-grid');
    ui.log = ui.overlay.querySelector('.smc-log');
    renderStatus(); renderCounts(); renderLog();
    ui.overlay.querySelector('.smc-x').addEventListener('click', closePanel);
    ui.overlay.addEventListener('click', function (e) { if (e.target === ui.overlay) closePanel(); });
    ui.overlay.querySelector('[data-a="sync"]').addEventListener('click', function () {
      setStatus('sync');
      pullItems().then(function () { return pullOrders(); }).then(function () { return window.SMCloud.syncItems(load('sm.userItems', [])); })
        .then(function () { return refreshCounts(); })
        .then(function () { setStatus('online'); state.lastSync = now(); renderStatus(); toast('Sincronizzazione completata.', 'success'); })
        .catch(function (e) { setStatus('offline'); log('Sync manuale fallita: ' + netHint(e), 'err'); });
    });
    ui.overlay.querySelector('[data-a="seed"]').addEventListener('click', function () {
      seedIfEmpty(true).then(refreshCounts).catch(function (e) { log('Seed fallito: ' + netHint(e), 'err'); });
    });
    ui.overlay.querySelector('[data-a="copykey"]').addEventListener('click', function () {
      var k = SB_KEY || localStorage.getItem(LS_KEY) || '';
      if (!k) { toast('Nessuna chiave salvata da copiare.', 'warning'); return; }
      copyText(SB_URL + '\n' + k, 'URL e chiave copiati: incollali in un nuovo file txt.');
    });
    ui.overlay.querySelector('[data-a="key"]').addEventListener('click', function () {
      localStorage.removeItem(LS_KEY); localStorage.removeItem(LS_URL); location.reload();
    });
    document.addEventListener('keydown', escClose);
  }
  function escClose(e) { if (e.key === 'Escape') closePanel(); }
  function closePanel() {
    if (ui.overlay) { ui.overlay.remove(); ui.overlay = null; ui.status = ui.grid = ui.log = null; }
    document.removeEventListener('keydown', escClose);
  }

  /* ── PANNELLO CONNESSIONE (ultima risorsa) ──────────────── */
  function connectPanel() {
    if (document.querySelector('.smc-overlay')) return;
    var ov = document.createElement('div');
    ov.className = 'smc-overlay';
    ov.innerHTML =
      '<div class="smc-panel" role="dialog" aria-label="Connessione al database cloud">' +
      '<div class="smc-head"><div class="smc-title"><small>Connessione manuale</small>Connetti il Cloud</div><button class="smc-x" aria-label="Chiudi">×</button></div>' +
      '<div class="smc-body">' +
      '<div class="smc-recover">' +
      '<h4>Recupero guidato (30 secondi, niente file txt)</h4>' +
      '<ol class="smc-steps">' +
      '<li>Premi <b>Apri dashboard Supabase</b> qui sotto.</li>' +
      '<li>Premi <code>Copy</code> accanto all\'URL del progetto: clicca <code>Project URL</code>, torna qui e premi <b>Incolla URL</b>.</li>' +
      '<li>Ri premi <code>Copy</code>: clicca <code>Publishable key</code>, torna qui e premi <b>Incolla chiave</b>.</li>' +
      '<li>Premi <b>Connetti e sincronizza</b>.</li>' +
      '</ol>' +
      '<a class="smc-btn primary" style="width:100%" href="' + SB_DASH + '" target="_blank" rel="noopener">Apri dashboard Supabase ↗</a>' +
      '</div>' +
      '<div class="smc-field"><label>Project URL</label><input id="smcUrl" value="' + SB_URL + '"></div>' +
      '<div class="smc-field"><label>Publishable key</label><input id="smcKey" value="' + (SB_KEY || '') + '" autocomplete="off"></div>' +
      '<div class="smc-actions">' +
      '<button class="smc-btn" id="smcPasteUrl">Incolla URL</button>' +
      '<button class="smc-btn" id="smcPaste">Incolla chiave</button>' +
      '<button class="smc-btn primary" id="smcGo">Connetti e sincronizza</button>' +
      '</div>' +
      '<div class="smc-log" id="smcCLog"><p><b>—</b>  In attesa di URL e chiave…</p></div>' +
      '</div></div>';
    document.body.appendChild(ov);
    var urlInput = ov.querySelector('#smcUrl');
    var keyInput = ov.querySelector('#smcKey');
    var lg = ov.querySelector('#smcCLog');
    ov.querySelector('.smc-x').addEventListener('click', function () { ov.remove(); });
    ov.querySelector('#smcPasteUrl').addEventListener('click', function () {
      readClip(function (t) {
        if (t == null) { urlInput.focus(); lg.innerHTML = '<p class="warn"><b>…</b>  Appunti non leggibili: premi Ctrl+V nel campo URL.</p>'; return; }
        var n = normUrl(t);
        if (!n) { lg.innerHTML = '<p class="warn"><b>…</b>  Appunti vuoti: copia prima "Project URL" dal menu Copy.</p>'; return; }
        urlInput.value = n;
        lg.innerHTML = '<p class="ok"><b>ok</b>  URL normalizzato: ' + n.replace(/</g, '&lt;') + '</p>';
      });
    });
    ov.querySelector('#smcPaste').addEventListener('click', function () {
      readClip(function (t) {
        if (t == null) { keyInput.focus(); lg.innerHTML = '<p class="warn"><b>…</b>  Appunti non leggibili: premi Ctrl+V nel campo chiave.</p>'; return; }
        var n = normKey(t);
        if (!n) { lg.innerHTML = '<p class="warn"><b>…</b>  Appunti vuoti: copia prima "Publishable key" dal menu Copy.</p>'; return; }
        keyInput.value = n;
        lg.innerHTML = '<p class="ok"><b>ok</b>  Chiave incollata: premi Connetti e sincronizza.</p>';
      });
    });
    ov.querySelector('#smcGo').addEventListener('click', function () {
      var u = normUrl(urlInput.value);
      var k = normKey(keyInput.value);
      if (!/^https:\/\/[a-z0-9-]+\.supabase\.(co|in)$/i.test(u)) {
        lg.innerHTML = '<p class="err"><b>errore</b>  URL non valido: deve essere https://&lt;progetto&gt;.supabase.co. Usa "Incolla URL".</p>';
        return;
      }
      if (!k || (k.indexOf('sb_publishable_') !== 0 && k.indexOf('eyJ') !== 0)) {
        lg.innerHTML = '<p class="err"><b>errore</b>  La chiave deve iniziare con sb_publishable_ oppure eyJ. Usa "Incolla chiave".</p>';
        return;
      }
      urlInput.value = u; keyInput.value = k;
      SB_KEY = k;
      localStorage.setItem(LS_KEY, k);
      lg.innerHTML = '<p class="warn"><b>…</b>  Connessione in corso…</p>';
      boot(true, u).then(function () { ov.remove(); }).catch(function (e) {
        lg.innerHTML = '<p class="err"><b>errore</b>  ' + netHint(e).replace(/</g, '&lt;') + '</p>';
      });
    });
    keyInput.addEventListener('keydown', function (e) { if (e.key === 'Enter') ov.querySelector('#smcGo').click(); });
  }

  /* ── BOOT con fallback endpoint ─────────────────────────── */
  function afterConnect() {
    setStatus('online');
    log('Connessione a Supabase riuscita (' + SB_URL + '). Database relazionale cloud attivo.', 'ok');
    hookStore();
    return seedIfEmpty(false).then(function () {
      return pullItems();
    }).then(function () {
      // Un errore nel caricamento immagini non deve essere interpretato come
      // indisponibilità dell'intero database: la connessione resta attiva.
      return syncItems(load('sm.userItems', [])).catch(function (error) {
        log('Annunci locali non ancora sincronizzati: ' + netHint(error), 'err');
        toast('Connessione al database attiva, ma uno o più annunci non sono stati sincronizzati. Controlla Storage e la migrazione immagini.', 'warning');
        queueRetry('sm.userItems', load('sm.userItems', []), []);
        return null;
      });
    }).then(function () {
      return pullOrders();
    }).then(function () {
      subscribe();
      return refreshCounts();
    }).then(function () {
      state.lastSync = now(); renderStatus();
    });
  }
  function boot(fromPanel, overrideUrl) {
    var cands = [];
    [overrideUrl, SB_URL, localStorage.getItem(LS_URL)].concat(ENDPOINTS).forEach(function (u) {
      var n = u ? normUrl(u) : '';
      if (n && cands.indexOf(n) < 0) cands.push(n);
    });
    var lastErr = null;
    function attempt(i) {
      if (i >= cands.length) return Promise.reject(lastErr || new Error('Nessun endpoint raggiungibile'));
      SB_URL = cands[i];
      return loadSDK().then(function () {
        client = window.supabase.createClient(SB_URL, SB_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
        window.supabaseClient = client;
        return withTimeout(client.from('articoli').select('id', { count: 'exact', head: true }), 12000);
      }).then(function (r) {
        if (r.error) throw new Error(r.error.message);
        localStorage.setItem(LS_URL, SB_URL);
        return afterConnect();
      }).catch(function (e) {
        lastErr = e;
        log('Endpoint ' + SB_URL.replace('https://', '') + ' non risposto: provo il successivo…', 'warn');
        return attempt(i + 1);
      });
    }
    return attempt(0);
  }

  function init() {
    document.addEventListener('keydown', function (e) {
      if (e.ctrlKey && e.altKey && (e.key === 'c' || e.key === 'C')) { e.preventDefault(); openPanel(); }
    });
    SB_KEY = SB_KEY || localStorage.getItem(LS_KEY) || '';
    if (!SB_KEY) { setStatus('offline'); connectPanel(); return; }
    boot(false).catch(function (e) {
      setStatus('offline');
      log('Avvio cloud fallito: ' + netHint(e), 'err');
      startPolling(30000);
      connectPanel();
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();

  window.SMCloud = {
    get client() { return client; },
    get state() { return state; },
    sync: function () { return pullItems().then(function () { return window.SMCloud.syncItems(load('sm.userItems', [])); }).then(function () { return pullOrders(); }).then(refreshCounts); },
    uploadImages: uploadListingImages,
    syncItems: function (list, previous) {
      var items = Array.isArray(list) ? list : load('sm.userItems', []);
      var before = Array.isArray(previous) ? previous : [];
      return syncItems(items, before).catch(function (error) {
        queueRetry('sm.userItems', items, before);
        throw error;
      });
    },
    seed: function () { return seedIfEmpty(true).then(refreshCounts); },
    open: openPanel
  };
})();
