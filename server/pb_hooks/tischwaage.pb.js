/// <reference path="../pb_data/types.d.ts" />
// Filament-Tracker: Server-Teil für App und Waagen. Liegt in /opt/pocketbase/pb_hooks.
// Die eigentliche Arbeit steht in tischwaage_lib.js. Jede Funktion hier läuft für sich allein,
// deshalb wird die Bibliothek jedes Mal neu geladen.
// Entfernen: beide Dateien löschen und PocketBase neu starten – die App arbeitet dann wie vorher.

// Messung einer Waage sofort verrechnen, auch wenn keine App offen ist.
// Klappt das nicht, bleibt die Messung liegen und die App übernimmt sie wie bisher.
onRecordAfterCreateSuccess((e) => {
  e.next();
  try {
    require(`${__hooks}/tischwaage_lib.js`).messungVerrechnen(e.app, e.record.id);
  } catch (err) {
    console.log("Messung nicht verrechnet: " + err);
  }
}, "messungen");

routerAdd("GET", "/api/ft/info", (e) => {
  return e.json(200, { version: 1 });
});

// Alles, was die Tischwaage zum Anzeigen braucht, in einer kurzen Antwort
routerAdd("GET", "/api/ft/waage", (e) => {
  return e.json(200, require(`${__hooks}/tischwaage_lib.js`).uebersicht(e.app));
});

// App speichert ein Filament: Änderungen werden zusammengeführt statt überschrieben
routerAdd("POST", "/api/ft/filament", (e) => {
  const a = require(`${__hooks}/tischwaage_lib.js`).filamentSpeichern(e.app, e.requestInfo().body);
  return e.json(a.fehler ? 400 : 200, a);
});

// Tischwaage: Leergewicht, Tag-Nummer, getrocknet
routerAdd("POST", "/api/ft/spule", (e) => {
  const a = require(`${__hooks}/tischwaage_lib.js`).spuleAendern(e.app, e.requestInfo().body);
  return e.json(a.fehler ? 400 : 200, a);
});

// Tischwaage: Spule umlegen
routerAdd("POST", "/api/ft/umlegen", (e) => {
  const a = require(`${__hooks}/tischwaage_lib.js`).umlegen(e.app, e.requestInfo().body);
  return e.json(a.fehler ? 400 : 200, a);
});

// Tischwaage: neue Spule anlegen oder vorhandene kopieren
routerAdd("POST", "/api/ft/neu", (e) => {
  const a = require(`${__hooks}/tischwaage_lib.js`).neueSpule(e.app, e.requestInfo().body);
  return e.json(a.fehler ? 400 : 200, a);
});

// Leere Spule gewogen
routerAdd("POST", "/api/ft/kern", (e) => {
  const a = require(`${__hooks}/tischwaage_lib.js`).kernSpeichern(e.app, e.requestInfo().body);
  return e.json(a.fehler ? 400 : 200, a);
});
