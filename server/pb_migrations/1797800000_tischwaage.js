/// <reference path="../pb_data/types.d.ts" />
// Tischwaage: neue Tabelle "spulenkerne" (Gewichte leerer Spulen).
// Vorhandene Tabellen und Daten werden nicht angefasst.
migrate((app) => {
  app.save(new Collection({
    type: "base",
    name: "spulenkerne",
    listRule: "", viewRule: "", createRule: "", updateRule: "", deleteRule: "",
    fields: [
      { type: "text", name: "marke", required: true, max: 80 },
      { type: "text", name: "art", max: 40 },
      { type: "number", name: "gramm" },
      { type: "number", name: "anzahl" },
      { type: "autodate", name: "created", onCreate: true, onUpdate: false },
      { type: "autodate", name: "updated", onCreate: true, onUpdate: true },
    ],
    indexes: ["CREATE INDEX idx_spulenkerne_marke ON spulenkerne (marke)"],
  }));
}, (app) => {
  try { app.delete(app.findCollectionByNameOrId("spulenkerne")); } catch (e) { /* gibt es nicht */ }
});
