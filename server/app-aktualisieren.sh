#!/usr/bin/env bash
# ---------------------------------------------------------------
# Filament-Tracker auf dem PocketBase-Server installieren/aktualisieren
# ---------------------------------------------------------------
# 1. lädt App und Server-Teil in einen Zwischenordner
# 2. Probelauf: startet PocketBase ein zweites Mal mit einer KOPIE der Daten
#    (nur innerhalb des Containers erreichbar) und prüft alle Funktionen
# 3. erst wenn alles klappt: Sicherung, Einspielen, Neustart, Kontrolle
# Geht etwas schief, läuft danach wieder der alte Stand.
#
# Aufruf in der Konsole des PocketBase-Containers:
#   curl -fsSL <GITHUB-URL>/server/app-aktualisieren.sh | bash -s -- <GITHUB-URL>
# Nur den Probelauf machen und nichts ändern: am Ende noch  probe  anhängen
# Zurück zum Stand davor: bash /opt/pocketbase/zurueck.sh
# ---------------------------------------------------------------
set -euo pipefail

main() {
GITHUB_URL="${1:?Bitte die GitHub-Adresse der App angeben, z.B. https://name.github.io/filament}"
GITHUB_URL="${GITHUB_URL%/}"
NUR_PROBE="${2:-}"
PB="${PB_ORDNER:-/opt/pocketbase}"
ECHT=http://127.0.0.1:8080
PROBE=http://127.0.0.1:8099
ALTMIG=pb_migrations/1793500000_filament_tracker.js
NEU="pb_hooks/tischwaage_lib.js pb_hooks/tischwaage.pb.js pb_migrations/1797800000_tischwaage.js"
APP="index.html app.js sw.js manifest.json icon-192.png icon-512.png
     vendor/react.production.min.js vendor/react-dom.production.min.js vendor/html5-qrcode.min.js
     vendor/kaushan-script.woff2 vendor/jsqr.min.js"
TMP="" PROBE_PID="" ANGEHALTEN="" GEAENDERT="" SICHERUNG=""

ende() { echo "ABBRUCH: $*"; exit 1; }
probe_aus() { if [ -n "$PROBE_PID" ]; then kill "$PROBE_PID" 2>/dev/null || true; wait "$PROBE_PID" 2>/dev/null || true; PROBE_PID=""; fi; }
aufraeumen() {
  local code=$?
  trap - EXIT
  probe_aus
  # Mitten im Einspielen abgebrochen: alten Stand zurückholen, PocketBase nie stehen lassen
  if [ -n "$ANGEHALTEN" ]; then alter_stand || true; fi
  if [ -n "$TMP" ]; then rm -rf "$TMP"; fi
  if [ "$code" != 0 ] && [ -z "$GEAENDERT" ]; then echo "Am laufenden Server wurde nichts geändert."; fi
  exit "$code"
}
trap aufraeumen EXIT
trap 'exit 130' INT TERM HUP

warte() {  # $1 = Adresse, bis zu 20 s
  local _
  for _ in $(seq 1 20); do
    if curl -fsS -m 5 "$1/api/health" >/dev/null 2>&1; then return 0; fi
    sleep 1
  done
  return 1
}
# Unbekannte Adressen beantwortet PocketBase mit der App-Seite, deshalb den Inhalt prüfen
funktionen() { curl -fsS -m 10 "$1/api/ft/info" 2>/dev/null | grep -q '"version"'; }
# Ohne "fields=": damit mischt PocketBase die Reihenfolge der Felder bei jeder Abfrage neu
filamente() { curl -fsS -m 30 "$1/api/collections/filamente/records?perPage=500&sort=app_id"; }

alter_stand() {
  echo "Der alte Stand wird zurückgeholt ..."
  systemctl stop pocketbase || true
  # Dateien mit der Endung .aus lädt PocketBase nicht
  if [ -f "$SICHERUNG/vollstaendig" ]; then
    for f in $NEU; do if [ -f "$PB/$f" ]; then mv -f "$PB/$f" "$PB/$f.aus"; fi; done
    for f in $NEU; do if [ -f "$SICHERUNG/$f" ]; then cp -a "$SICHERUNG/$f" "$PB/$f"; fi; done
    rm -rf "$PB/pb_data.zurueck"
    if cp -a "$SICHERUNG/pb_data" "$PB/pb_data.zurueck"; then
      mv "$PB/pb_data" "$SICHERUNG/pb_data_fehlerhaft"
      mv "$PB/pb_data.zurueck" "$PB/pb_data"
    fi
    cp -a "$SICHERUNG/pb_public/." "$PB/pb_public/"
  fi
  ANGEHALTEN=""
  systemctl start pocketbase || true
  if warte "$ECHT"; then echo "PocketBase läuft wieder wie vorher. Bitte die Meldungen oben aufheben."
  else echo "PocketBase läuft nicht. Die Sicherung liegt in $SICHERUNG"; fi
}

# ── Voraussetzungen ──
echo "── 1. Prüfen und laden"
[ -x "$PB/pocketbase" ] || ende "$PB/pocketbase nicht gefunden. Ist das die Konsole des PocketBase-Containers?"
DIENST=$(systemctl cat pocketbase 2>/dev/null) || ende "Dienst pocketbase nicht gefunden."
if grep -Eq -- '--(hooksDir|migrationsDir|publicDir)' <<<"$DIENST"; then ende "PocketBase nutzt andere Ordner als erwartet. Bitte die Ausgabe von 'systemctl cat pocketbase' zeigen."; fi
VERSION=$("$PB/pocketbase" --version | grep -oE '[0-9]+\.[0-9]+(\.[0-9]+)?' | head -1)
echo "  PocketBase $VERSION"
if [ "${VERSION%%.*}" = 0 ] && [ "$(cut -d. -f2 <<<"$VERSION")" -lt 23 ]; then ende "Nötig ist PocketBase 0.23 oder neuer."; fi
curl -fsS -m 5 "$ECHT/api/health" >/dev/null || ende "PocketBase antwortet nicht unter $ECHT"
BELEGT=$(du -sk "$PB/pb_data" | cut -f1)
FREI=$(df -Pk "$PB" | awk 'NR==2 {print $4}')
if [ "$FREI" -lt $((BELEGT * 4 + 102400)) ]; then ende "Zu wenig Speicherplatz: $((FREI / 1024)) MB frei, Daten belegen $((BELEGT / 1024)) MB."; fi
if curl -fsS -m 2 "$PROBE/api/health" >/dev/null 2>&1; then ende "Anschluss 8099 ist schon belegt."; fi

TMP=$(mktemp -d "$PB/probe.XXXXXX")
chmod 700 "$TMP"
mkdir -p "$TMP/pb_public/vendor" "$TMP/pb_hooks" "$TMP/pb_migrations"
Z=$(date +%s)  # umgeht den Zwischenspeicher von GitHub
for f in $APP; do curl -fsSL -m 60 "$GITHUB_URL/$f?$Z" -o "$TMP/pb_public/$f" || ende "$f fehlt auf GitHub."; done
for f in $ALTMIG $NEU; do curl -fsSL -m 60 "$GITHUB_URL/server/$f?$Z" -o "$TMP/$f" || ende "server/$f fehlt auf GitHub."; done
APPV=$(grep -oE 'app\.js\?v=[0-9.]+' "$TMP/pb_public/index.html" | head -1 | cut -d= -f2)
if [ -z "$APPV" ] || ! grep -qF "\"v$APPV\"" "$TMP/pb_public/app.js" || ! grep -qF "filament-v$APPV\"" "$TMP/pb_public/sw.js"; then
  ende "Die Dateien auf GitHub passen nicht zusammen. Hochladen prüfen oder ein paar Minuten warten."
fi
echo "  App v$APPV geladen"

# ── Probelauf mit einer Kopie ──
echo "── 2. Probelauf mit einer Kopie deiner Daten"
cp -a "$PB/pb_data" "$TMP/pb_data"
for f in "$PB"/pb_hooks/* "$PB"/pb_migrations/*; do  # schon vorhandene eigene Dateien mitprüfen
  if [ -f "$f" ] && [ ! -e "$TMP/${f#"$PB"/}" ]; then cp -a "$f" "$TMP/${f#"$PB"/}"; fi
done
"$PB/pocketbase" serve --http=127.0.0.1:8099 --dir="$TMP/pb_data" --hooksDir="$TMP/pb_hooks" \
  --migrationsDir="$TMP/pb_migrations" --publicDir="$TMP/pb_public" >"$TMP/probe.log" 2>&1 </dev/null &
PROBE_PID=$!
pfehler() { echo "  ✗ $1"; echo "     Antwort: $(head -c 600 <<<"${A:-}")"; tail -n 15 "$TMP/probe.log"; ende "Probelauf nicht bestanden."; }
ok() { echo "  ✓ $1"; }
sende() { A=$(curl -sS -m 15 -X POST -H 'Content-Type: application/json' -d "$2" -w ' HTTP%{http_code}' "$PROBE$1" 2>&1) || true; }
spule() { A=$(curl -sS -m 15 "$PROBE/api/ft/waage" 2>&1 | grep -oE "\{[^{}]*\"$1\"[^{}]*\}" | head -1) || true; }
hat() { grep -qF -- "$1" <<<"$A"; }
A=""
warte "$PROBE" || pfehler "PocketBase startet mit dem neuen Server-Teil nicht"
kill -0 "$PROBE_PID" 2>/dev/null || pfehler "Der Probelauf wurde beendet"
funktionen "$PROBE" || pfehler "Die neuen Funktionen werden nicht geladen"
ok "Start mit dem neuen Server-Teil"
VORHER=$(filamente "$PROBE") || pfehler "Filamente nicht lesbar"
S=zzprobe001 F=zzprobefil1
sende /api/collections/filamente/records "{\"app_id\":\"$F\",\"daten\":{\"id\":\"$F\",\"brand\":\"ZZProbe\",\"material\":\"PLA\",\"colorName\":\"Test\",\"colorHex\":\"#112233\",\"fullWeight\":1000,\"notes\":\"\",\"stock\":[{\"id\":\"$S\",\"weight\":1000,\"location\":\"Lager\"}],\"inUse\":[]}}"
hat HTTP200 || pfehler "Filament anlegen"
spule $S; hat '"gramm":1000' || pfehler "Übersicht für die Waage"; ok "Übersicht für die Waage"
sende /api/collections/messungen/records "{\"spool_id\":\"$S\",\"gramm\":777}"; hat HTTP200 || pfehler "Messung senden"
spule $S; hat '"gramm":777' || pfehler "Gewicht wird nicht verrechnet"; ok "Gewicht verrechnen"
sende /api/ft/spule "{\"spool_id\":\"$S\",\"leer\":254,\"tag\":\"zzprobetag\",\"getrocknet\":true}"; hat HTTP200 || pfehler "Leergewicht, Tag, Getrocknet"
spule $S; { hat '"leer":254' && hat '"tag":"zzprobetag"' && ! hat '"getrocknet":0'; } || pfehler "Leergewicht, Tag, Getrocknet"; ok "Leergewicht, Tag, Getrocknet"
sende /api/ft/umlegen "{\"spool_id\":\"$S\",\"ort\":\"ZZRegal\"}"; hat HTTP200 || pfehler "Umlegen"
spule $S; hat '"ort":"ZZRegal"' || pfehler "Umlegen"; ok "Umlegen"
# App speichert eine Notiz und kennt das neue Gewicht noch nicht: beides muss erhalten bleiben
ALT="{\\\"id\\\":\\\"$F\\\",\\\"brand\\\":\\\"ZZProbe\\\",\\\"notes\\\":\\\"NOTIZ\\\",\\\"stock\\\":[{\\\"id\\\":\\\"$S\\\",\\\"weight\\\":1000,\\\"location\\\":\\\"Lager\\\"}],\\\"inUse\\\":[]}"
sende /api/ft/filament "{\"app_id\":\"$F\",\"basis\":\"${ALT/NOTIZ/}\",\"daten\":\"${ALT/NOTIZ/zzneu}\"}"
{ hat HTTP200 && hat zzneu && hat 777; } || pfehler "Speichern aus der App"; ok "Speichern aus der App"
for _ in 1 2; do sende /api/ft/neu "{\"kopie_von\":\"$S\",\"spool_id\":\"zzprobe002\",\"gramm\":500}"; hat HTTP200 || pfehler "Spule kopieren"; done
spule zzprobe002; { hat '"gramm":500' && hat '"leer":254'; } || pfehler "Spule kopieren"
[ "$(curl -sS -m 15 "$PROBE/api/ft/waage" | grep -o '"zzprobe002"' | wc -l)" -eq 1 ] || pfehler "Doppelt Gesendetes wird doppelt angelegt"; ok "Spule kopieren"
sende /api/ft/neu '{"marke":"ZZProbe","material":"PETG","farbe":"Neu","hex":"#445566","start":1000,"gramm":900,"spool_id":"zzprobe003"}'; hat HTTP200 || pfehler "Neue Spule"
spule zzprobe003; hat '"gramm":900' || pfehler "Neue Spule"; ok "Neue Spule"
sende /api/ft/kern '{"marke":"ZZKern","art":"Kunststoff","gramm":236}'; hat HTTP200 || pfehler "Spulenkern"
spule ZZKern; hat '"gramm":236' || pfehler "Spulenkern"; ok "Spulenkern"
sende /api/ft/spule '{"spool_id":"gibtesnicht","leer":1}'; { hat HTTP400 && hat '"fehler"'; } || pfehler "Fehlermeldung bei unbekannter Spule"; ok "Fehlermeldung bei unbekannter Spule"
# Probe-Filamente wieder löschen: danach muss alles andere genau wie vorher sein
for R in $(curl -sS -m 15 "$PROBE/api/collections/filamente/records?perPage=500&filter=(daten.brand='ZZProbe')&fields=id" | grep -oE '"id":"[a-z0-9]{15}"' | cut -d'"' -f4); do
  curl -fsS -m 15 -X DELETE "$PROBE/api/collections/filamente/records/$R" >/dev/null || pfehler "Aufräumen"
done
A=""; [ "$(filamente "$PROBE")" = "$VORHER" ] || pfehler "Vorhandene Spulen haben sich verändert"; ok "Deine vorhandenen Spulen bleiben unverändert"
probe_aus
if [ "$NUR_PROBE" = probe ]; then echo "Probelauf bestanden. Am laufenden Server wurde nichts geändert."; return 0; fi

# ── Einspielen ──
echo "── 3. Sichern und einspielen"
SICHERUNG="$PB/sicherung_$(date +%Y-%m-%d_%H%M%S)"
mkdir -p "$SICHERUNG" "$PB/pb_public/vendor" "$PB/pb_hooks" "$PB/pb_migrations"
chmod 700 "$SICHERUNG"
STAND=$(filamente "$ECHT")
ANGEHALTEN=1 GEAENDERT=1
systemctl stop pocketbase
cp -a "$PB/pb_data" "$PB/pb_public" "$PB/pb_hooks" "$PB/pb_migrations" "$SICHERUNG/"
touch "$SICHERUNG/vollstaendig"
echo "  ✓ Sicherung: $SICHERUNG"
cp -r "$TMP/pb_public/." "$PB/pb_public/"
if [ ! -f "$PB/$ALTMIG" ]; then cp "$TMP/$ALTMIG" "$PB/$ALTMIG"; fi
for f in $NEU; do cp "$TMP/$f" "$PB/$f"; done
systemctl start pocketbase
if ! warte "$ECHT" || ! funktionen "$ECHT"; then
  echo "PocketBase läuft mit dem neuen Server-Teil nicht richtig:"
  tail -n 20 "$PB/errors.log" 2>/dev/null || true
  exit 1  # aufraeumen holt den alten Stand zurück
fi
ANGEHALTEN=""
echo "  ✓ PocketBase läuft mit den neuen Funktionen"
if [ "$(filamente "$ECHT")" = "$STAND" ]; then echo "  ✓ Alle Spulen unverändert"
else echo "  ! Spulen haben sich während des Updates geändert. Hat gerade ein Gerät gespeichert? Sonst bitte melden."; fi

# Rückweg: alte App, neue Funktionen aus. Die Daten bleiben, wie sie dann sind.
# Beim erneuten Einspielen derselben Version bleibt der Rückweg zur Version davor erhalten.
if [ ! -f "$PB/zurueck.sh" ] || ! grep -qF "app.js?v=$APPV\"" "$SICHERUNG/pb_public/index.html"; then
cat >"$PB/zurueck.sh" <<ZURUECK
#!/usr/bin/env bash
systemctl stop pocketbase
for f in pb_hooks/tischwaage_lib.js pb_hooks/tischwaage.pb.js; do
  [ -f "$PB/\$f" ] && mv -f "$PB/\$f" "$PB/\$f.aus"
  [ -f "$SICHERUNG/\$f" ] && cp -a "$SICHERUNG/\$f" "$PB/\$f"
done
cp -a "$SICHERUNG/pb_public/." "$PB/pb_public/"
systemctl start pocketbase
echo "Alte App ist zurück. Deine Daten sind auf dem aktuellen Stand geblieben."
ZURUECK
fi
echo "  Rückweg, falls nötig: bash $PB/zurueck.sh"
IP=$(hostname -I 2>/dev/null | awk '{print $1}') || true
echo "FERTIG. App v$APPV: http://${IP:-SERVER}:8080"
}

# Erst ausführen, wenn das Skript vollständig geladen ist
main "$@" </dev/null
