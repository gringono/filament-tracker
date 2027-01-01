// Filament-Tracker: gemeinsame Funktionen für tischwaage.pb.js.
// Jede Änderung liest und schreibt in einer Transaktion – zwei Geräte gleichzeitig
// können sich dadurch nicht gegenseitig überschreiben.

// ANFANG VEREINEN (dieselben Zeilen stehen in app.jsx – nur gemeinsam ändern)
// Führt zwei Stände eines Filaments zusammen. basis = Stand, von dem beide ausgingen.
// Was nur einer geändert hat, bleibt erhalten; haben beide dasselbe geändert, gilt "meins".
// Ausnahme Gewicht: Da gilt die neuere Messung.
function vereinen(basis, server, meins) {
  const gleich = (a, b) => JSON.stringify(a === undefined ? null : a) === JSON.stringify(b === undefined ? null : b);
  const felder = (b, s, m, gruppen) => {
    const aus = {}, erledigt = {};
    const nimm = (namen, quelle) => namen.forEach((k) => { erledigt[k] = true; if (quelle[k] !== undefined) aus[k] = quelle[k]; });
    Object.keys(m).concat(Object.keys(s)).forEach((k) => {
      if (erledigt[k]) return;
      const g = gruppen.filter((x) => x.indexOf(k) >= 0)[0] || [k];
      const anders = (x) => g.some((n) => !gleich(x[n], b[n]));
      let quelle = anders(m) ? m : s;
      if (g[0] === "weight" && anders(m) && anders(s) && (s.gewogenAm || 0) > (m.gewogenAm || 0)) quelle = s;
      nimm(g, quelle);
    });
    return aus;
  };
  const spulen = (f) => {
    const aus = {};
    ["stock", "inUse"].forEach((liste) => (f[liste] || []).forEach((x) => { aus[x.id] = Object.assign({}, x, { liste_: liste }); }));
    return aus;
  };
  const kopf = (f) => { const k = Object.assign({}, f); delete k.stock; delete k.inUse; return k; };
  const b = spulen(basis), s = spulen(server), m = spulen(meins);
  const aus = felder(kopf(basis), kopf(server), kopf(meins), []);
  aus.stock = []; aus.inUse = [];
  Object.keys(Object.assign({}, m, s)).forEach((id) => {
    if (b[id] && (!m[id] || !s[id])) return; // einer hat die Spule gelöscht
    const x = !s[id] ? Object.assign({}, m[id]) : !m[id] ? Object.assign({}, s[id])
      : felder(b[id] || {}, s[id], m[id], [["liste_", "location", "printer", "slot"], ["weight", "gewogenAm"]]);
    const liste = x.liste_;
    delete x.liste_;
    aus[liste].push(x);
  });
  return aus;
}
// ENDE VEREINEN

function zahl(x) { const n = Math.round(Number(x)); return isFinite(n) ? n : null; }
function text(x, max) { return String(x === undefined || x === null ? "" : x).trim().slice(0, max || 80); }
function neueId() { return Math.random().toString(36).slice(2, 9) + Date.now().toString(36); }

function lies(rec) {
  const t = rec.getString("daten");
  return t ? JSON.parse(t) : null;
}
// Als Text übergeben, damit PocketBase die Reihenfolge der Felder nicht ändert
function schreib(app, rec, f) {
  rec.set("daten", JSON.stringify(f));
  app.save(rec);
}
function alle(app) {
  return app.findAllRecords("filamente").map((rec) => ({ rec: rec, f: lies(rec) })).filter((x) => x.f);
}
function spulenVon(f) { return (f.stock || []).concat(f.inUse || []); }
function finde(liste, test) {
  for (let i = 0; i < liste.length; i++) {
    const s = spulenVon(liste[i].f).filter(test)[0];
    if (s) return { rec: liste[i].rec, f: liste[i].f, s: s };
  }
  return null;
}
function einstellungen(app) {
  const recs = app.findAllRecords("einstellungen").filter((r) => r.getString("name") === "allgemein");
  return (recs.length && lies(recs[0])) || {};
}
// wie einheitenVon/slotNamen in app.jsx
function slotsVon(einst, drucker) {
  let e = (einst.einheiten || {})[drucker];
  if (!Array.isArray(e) || !e.length) {
    if (/indx/i.test(drucker)) e = [{ name: "INDX", slots: 8 }];
    else if (/bambu|h2c|h2d|x1|p1s|p2s/i.test(drucker)) e = [{ name: "A", slots: 4 }, { name: "Ext", slots: 1 }];
    else e = [{ name: "", slots: 1 }];
  }
  let aus = [];
  e.forEach((x) => {
    const n = Math.max(1, x.slots | 0), name = text(x.name);
    if (n === 1) aus.push(name || "1");
    else for (let i = 1; i <= n; i++) aus.push((name.length <= 3 ? name : "") + i);
  });
  return aus;
}
// Arbeit in einer Transaktion, Ergebnis nach außen reichen
function sicher(app, arbeit) {
  let aus = null;
  app.runInTransaction((tx) => { aus = arbeit(tx); });
  return aus;
}
function tagUeberallEntfernen(tx, liste, tag, ausser) {
  liste.forEach((x) => {
    let geaendert = false;
    spulenVon(x.f).forEach((s) => { if (s.tag === tag && s.id !== ausser) { delete s.tag; geaendert = true; } });
    if (geaendert) schreib(tx, x.rec, x.f);
  });
}

function messungVerrechnen(app, id) {
  return sicher(app, (tx) => {
    const m = tx.findRecordById("messungen", id), sid = m.getString("spool_id"), g = zahl(m.getFloat("gramm"));
    const t = finde(alle(tx), (s) => s.id === sid);
    if (!t || g === null) return { ok: false }; // unbekannte Spule: Messung liegen lassen
    t.s.weight = Math.max(0, g);
    t.s.gewogenAm = Date.now();
    schreib(tx, t.rec, t.f);
    tx.delete(m);
    return { ok: true };
  });
}

// body: {app_id, basis, daten} – basis und daten sind JSON-Texte, die Antwort ebenso
function filamentSpeichern(app, body) {
  let basis, daten;
  try { basis = JSON.parse(body.basis); daten = JSON.parse(body.daten); } catch (e) { return { fehler: "Daten unlesbar" }; }
  const appId = text(body.app_id, 50);
  if (!appId || !daten || !basis) return { fehler: "Daten fehlen" };
  return sicher(app, (tx) => {
    const rec = tx.findAllRecords("filamente").filter((r) => r.getString("app_id") === appId)[0];
    if (!rec) return { geloescht: true };
    const neu = vereinen(basis, Object.assign({}, lies(rec), { id: appId }), daten);
    schreib(tx, rec, neu);
    return { daten: JSON.stringify(neu) };
  });
}

function spuleAendern(app, body) {
  return sicher(app, (tx) => {
    const liste = alle(tx), sid = text(body.spool_id, 50), t = finde(liste, (s) => s.id === sid);
    if (!t) return { fehler: "Spule nicht gefunden" };
    const leer = body.leer === undefined ? null : zahl(body.leer);
    if (body.leer !== undefined && (leer === null || leer < 0 || leer > 2000)) return { fehler: "Leergewicht ungültig" };
    const tag = text(body.tag, 64);
    if (tag) { tagUeberallEntfernen(tx, liste, tag, sid); t.s.tag = tag; }
    if (leer !== null) t.s.leer = leer;
    if (body.getrocknet) t.s.getrocknetAm = Date.now();
    schreib(tx, t.rec, t.f);
    return { ok: true };
  });
}

// body: {spool_id, ort} oder {spool_id, drucker, slot}. Liegt im Slot schon eine Spule, geht sie ins Lager.
function umlegen(app, body) {
  return sicher(app, (tx) => {
    const einst = einstellungen(tx), liste = alle(tx), sid = text(body.spool_id, 50), t = finde(liste, (s) => s.id === sid);
    if (!t) return { fehler: "Spule nicht gefunden" };
    const drucker = text(body.drucker), ort = text(body.ort);
    if (!drucker && !ort) return { fehler: "Ziel fehlt" };
    const slots = drucker ? slotsVon(einst, drucker) : [], slot = text(body.slot) || (slots.length === 1 ? slots[0] : "");
    if (drucker && (einst.drucker || []).indexOf(drucker) < 0) return { fehler: "Drucker unbekannt" };
    if (drucker && slots.indexOf(slot) < 0) return { fehler: "Slot unbekannt" };
    liste.forEach((x) => {
      const raus = !drucker ? [] : (x.f.inUse || []).filter((u) => u.id !== sid && u.printer === drucker && (u.slot === slot || slots.length === 1));
      if (!raus.length && x.f !== t.f) return;
      x.f.stock = (x.f.stock || []).filter((s) => s.id !== sid);
      x.f.inUse = (x.f.inUse || []).filter((s) => s.id !== sid && raus.indexOf(s) < 0);
      raus.forEach((u) => { delete u.printer; delete u.slot; u.location = "Lager"; x.f.stock.push(u); });
      if (x.f === t.f) {
        delete t.s.location; delete t.s.printer; delete t.s.slot;
        if (drucker) { t.s.printer = drucker; t.s.slot = slot; x.f.inUse.push(t.s); } else { t.s.location = ort; x.f.stock.push(t.s); }
      }
      schreib(tx, x.rec, x.f);
    });
    return { ok: true };
  });
}

// body: {kopie_von} oder {marke, material, farbe, hex, durchmesser, start}; dazu {gramm, leer, tag, ort}
// Gibt es das Filament schon, kommt nur eine Spule dazu. Ist der Tag schon vergeben, wird nichts doppelt angelegt.
function neueSpule(app, body) {
  return sicher(app, (tx) => {
    const liste = alle(tx), tag = text(body.tag, 64), schon = tag && finde(liste, (s) => s.tag === tag);
    if (schon) return { ok: true, spool_id: schon.s.id, vorhanden: true };
    const wunsch = /^[a-z0-9]{8,40}$/.test(text(body.spool_id, 50)) ? text(body.spool_id, 50) : "";
    if (wunsch && finde(liste, (s) => s.id === wunsch)) return { ok: true, spool_id: wunsch, vorhanden: true };
    const g = zahl(body.gramm), leer = zahl(body.leer);
    let ziel = null, start = zahl(body.start) || 0;
    const s = { id: wunsch || neueId(), location: text(body.ort) || "Lager" };
    if (body.kopie_von) {
      ziel = finde(liste, (x) => x.id === text(body.kopie_von, 50));
      if (!ziel) return { fehler: "Vorlage nicht gefunden" };
      if (ziel.s.leer !== undefined) s.leer = ziel.s.leer;
      if (ziel.s.startWeight) s.startWeight = ziel.s.startWeight;
    } else {
      const marke = text(body.marke), material = text(body.material), farbe = text(body.farbe), klein = (x) => text(x).toLowerCase();
      if (farbe) ziel = liste.filter((x) => klein(x.f.brand) === klein(marke) && klein(x.f.material) === klein(material) && klein(x.f.colorName) === klein(farbe))[0];
      if (!ziel) {
        const hex = /^#[0-9a-f]{6}$/i.test(text(body.hex)) ? text(body.hex) : "";
        const rec = new Record(tx.findCollectionByNameOrId("filamente"));
        ziel = { rec: rec, f: { id: neueId(), addedAt: Date.now(), brand: marke, material: material, colorName: farbe || "Neue Spule", colorHex: hex,
          diameter: Number(body.durchmesser) === 2.85 ? 2.85 : 1.75, fullWeight: start || 1000, stock: [], inUse: [], notes: "" } };
        rec.set("app_id", ziel.f.id);
      } else if (start && start !== (ziel.f.fullWeight || 1000)) s.startWeight = start;
    }
    s.weight = g === null || body.gramm === undefined ? (s.startWeight || ziel.f.fullWeight || 1000) : Math.max(0, g);
    if (body.gramm !== undefined && g !== null) s.gewogenAm = Date.now();
    if (body.leer !== undefined && leer !== null && leer >= 0) s.leer = leer;
    if (tag) s.tag = tag;
    ziel.f.stock = (ziel.f.stock || []).concat([s]);
    schreib(tx, ziel.rec, ziel.f);
    return { ok: true, spool_id: s.id };
  });
}

// Gleicher Hersteller und gleiche Art innerhalb 10 g: Mittelwert. Sonst eigener Eintrag.
function kernSpeichern(app, body) {
  const marke = text(body.marke), art = text(body.art, 40), g = zahl(body.gramm);
  if (!marke || g === null || g < 10 || g > 600) return { fehler: "Marke oder Gewicht ungültig" };
  return sicher(app, (tx) => {
    const da = tx.findAllRecords("spulenkerne")
      .filter((r) => r.getString("marke").toLowerCase() === marke.toLowerCase() && r.getString("art") === art && Math.abs(r.getFloat("gramm") - g) <= 10)
      .sort((a, b) => Math.abs(a.getFloat("gramm") - g) - Math.abs(b.getFloat("gramm") - g))[0];
    const rec = da || new Record(tx.findCollectionByNameOrId("spulenkerne"));
    const n = da ? Math.max(1, da.getFloat("anzahl")) : 0;
    if (!da) { rec.set("marke", marke); rec.set("art", art); }
    rec.set("gramm", da ? Math.round((da.getFloat("gramm") * n + g) / (n + 1) * 10) / 10 : g);
    rec.set("anzahl", n + 1);
    tx.save(rec);
    return { ok: true };
  });
}

function uebersicht(app) {
  const einst = einstellungen(app), spulen = [];
  alle(app).forEach((x) => {
    const f = x.f, hex = Array.isArray(f.colorHex) ? f.colorHex[0] : f.colorHex;
    spulenVon(f).forEach((s) => spulen.push({
      id: s.id, tag: s.tag || "", marke: f.brand || "", farbe: f.colorName || "", material: f.material || "", hex: hex || "",
      gramm: s.weight || 0, start: s.startWeight || f.fullWeight || 1000, leer: s.leer === undefined ? -1 : s.leer,
      ort: s.printer ? "" : (s.location || "Lager"), drucker: s.printer || "", slot: s.slot || "", getrocknet: s.getrocknetAm || 0,
    }));
  });
  return {
    spulen: spulen,
    drucker: (einst.drucker || []).map((d) => ({ name: d, slots: slotsVon(einst, d) })),
    lager: einst.lagerorte || [],
    kerne: app.findAllRecords("spulenkerne").map((r) => ({ marke: r.getString("marke"), art: r.getString("art"), gramm: r.getFloat("gramm"), anzahl: r.getFloat("anzahl") })),
  };
}

module.exports = { vereinen, messungVerrechnen, filamentSpeichern, spuleAendern, umlegen, neueSpule, kernSpeichern, uebersicht };
