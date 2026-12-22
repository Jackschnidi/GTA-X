# ElDorado

Futuristisches Third-Person-Open-World-Spiel im Browser. Die Stadt ElDorado ist
fiktiv, spielt im Jahr 2090 und ist von Zürich inspiriert. Alle Namen, Figuren,
Logos, Karten und Assets sind erfunden oder prozedural erzeugt.

**Stand: Meilenstein 3** – Rendering, Spielfigur, Testgelände, Fahren und
Fliegen mit Rapier im Web Worker sowie die Stadt Zürich 2090 (Gebäude, Fluss,
See, Brücken, Wahrzeichen, Läden, Fussgänger, Boden- und Luftverkehr,
Helikopter, Flugzeuge, Waffen). Details und Meilensteinplan: [PLAN.md](PLAN.md).

## Schnellstart

```bash
npm install
npm run dev       # http://localhost:3000
npm run build     # Typprüfung + Produktionsbuild in dist/
npm run preview   # Produktionsbuild lokal anzeigen
```

Der Build nutzt relative Pfade (`base: './'`) und läuft als statische Seite auf
jedem Webspace, z. B. GitHub Pages oder Netlify.

## Steuerung (Meilenstein 3)

| Eingabe | Aktion |
| --- | --- |
| Klick auf die Seite | Maus einfangen (Pointer Lock) |
| W A S D / Pfeiltasten | Laufen |
| Shift | Rennen |
| Leertaste | Springen |
| Maus | Kamera drehen |
| Mausrad | Kamera-Zoom |
| E | Einsteigen / Aussteigen (beim Auto, bis 4,9 m Abstand) oder Laden öffnen / schliessen |
| Linksklick (bei Pointer Lock) | Schiessen (mit Waffe ausgerüstet) |
| 1 / 2 / 3 | Grafikstufe Niedrig / Mittel / Hoch |
| Esc | Maus freigeben, Pause |

**Im Auto:** W Gas, S Bremse / Rückwärts, A D lenken, Leertaste Handbremse
(Drift), Shift Boost.

**Im Flug:** Maus = Flugrichtung (Lenkrad nicht nötig), W Schub vor, S Schub
zurück, A D Rolle, Shift Boost, F Flugmodus ein/aus. Landen: sinken, bis der
Abstand zum Boden ≤ 2,8 m ist, dann F. In der Luft heisst es „Sinken zum
Landen“; F landet nur in Bodennähe.

Gamepad (linkes Stick = Laufen, rechter Stick = Kamera, A = Springen, RB/RT =
Rennen) wird über die Gamepad-API gelesen; frei belegbare Tasten folgen in
Meilenstein 5.

## Grafikstufen und URL-Parameter

- `?quality=low|medium|high` überschreibt die automatische Erkennung.
- `?webgl=1` erzwingt den WebGL2-Pfad.
- `?webgpu=1` überspringt den WebGPU-Präsentationstest und versucht WebGPU direkt.

Der Renderer startet mit `WebGPURenderer`. Fehlt WebGPU, schlägt die
Initialisierung fehl oder kann WebGPU kein Bild auf die Canvas bringen
(Präsentationstest mit einem 8×8-Pixel-Testbild), wird automatisch auf WebGL2
umgeschaltet. Das HUD zeigt das aktive Backend.

## Fahren und Fliegen (Meilenstein 2)

- **Physik-Worker:** Rapier 3D 0.21 (WASM) läuft in `PhysicsWorker.ts`, feste
  60-Hz-Schritte, der Hauptthread interpoliert die Zustände mit einem Frame
  Verzögerung (`PhysicsClient.ts`). Der Worker startet beim Klick auf „Spielen“.
- **Welt im Worker:** Statische Kollisionsquader aus den Stadtgebäuden (ca. 247
  Boxen), Zellraster 128 m, unsichtbare Weltgrenzen bei ±600 m (320 m hoch,
  auch für Flüge). Auto-Reset, wenn das Auto unter y = −40 fällt.
- **Auto:** `DynamicRayCastVehicleController` mit Federung, Heckantrieb,
  geschwindigkeitsabhängigem Lenkwinkel, Abtrieb, Handbremse (senkt den
  Hinterradgrip → Drift) und Boost. Das Modell ist prozedural (Karosserie,
  Kanzel, Räder mit Federweg/Lenkung/Rundlauf, Düsenflammen im Flug).
- **Flugmodus:** Schub vor/zurück, Luftwiderstand, Ausrichtung per Slerp zur
  Kamera-Blickrichtung (Maus), Startschub beim Abheben, Boost. Kein
  Senkrechtstart: erst Fahrt aufbauen, dann F.
- **Testgelände (M1/M2):** Ringstrasse, Schanzen, Kisten, Bäume und Felsen
  wurden durch die Stadt ersetzt; die Kollisionslogik bleibt.

## Stadt Zürich 2090 (Meilenstein 3)

- **Geometrie:** Zürich-inspiriert. Limmat als Kurve durch die Stadt, Zürichsee
  im Süden, Stadtgebiet ±380/±450 m, Zürich HB im Zentrum bei (−12, −25).
  Flaches Stadtgebiet (0 m), eingeschnittene Limmat/See (−0,8 m), Hügel
  (Uetliberg, Zürichberg, Käferberg), Randgebirge, Vegetation ausserhalb.
- **Strassen:** ca. 30 Strassen plus Brücken, mit Bürgersteigen und Plätzen.
- **Gebäude:** 225 Gebäude in 156 Blöcken, Canvas-Fenster-Texturen (alt/modern),
  Hochhäuser mit Neonringen.
- **Wahrzeichen:** HB, Grossmünster, Fraumünster, St. Peter, Landesmuseum,
  Prime Tower, ETH, Uetliberg-Turm, Bellevue, Paradeplatz, Lindenhof.
- **Läden (8):** Kiosk HB, Waffenkammer, Arsenal Altstadt, Neon & Faden,
  Sternen-Grill, Limmat-Döner, Kiosk Bellevue, Kiosk Niederdorf. E öffnet das
  Laden-Panel (eigenes DOM, Spiel läuft weiter). Geld startet bei 250 CHF;
  kaufbare Effekte: Tempo, Waffe, Munition, Akzentfarbe, Rucksack-Items.
- **Waffen:** Plasma-Pistole (Projektil-Pool 24, Mündungs-/Einschlagsblitze),
  Linksklick feuert bei Pointer Lock; HUD zeigt Waffe und Munition.
- **Fussgänger:** 90 NPCs mit Laufanimation, Knockout 7 s.
- **Verkehr:** 40 Bodenautos, 15 Flugautos, 4 Helikopter, 2 Flugzeuge
  (Instancing, hitTest mit Knockout).
- **Spawns:** Spieler (−2, 0, 46), Auto (−6.3, 0.77, 34).

## Projektstruktur

```
src/core/config.ts            Weltkonstanten, Grafikstufen, Auto-Erkennung
src/core/Renderer.ts          WebGPURenderer, Präsentationstest, WebGL2-Fallback
src/core/Game.ts              Spielschleife, Verdrahtung, dynamische Auflösung, Stadt-API
src/core/Input.ts             Tastatur, Maus, Gamepad, consumeFire
src/core/Stats.ts             FPS, Framezeit, Draw Calls, Dreiecke, Messfenster
src/world/noise.ts            deterministisches Rauschen (fBm, PRNG)
src/world/terrainHeight.ts    flache Stadt, Wasser, Hügel, Randgebirge
src/world/cityLayout.ts       Stadtgeometrie (Fluss, See, Strassen, Brücken, Gebäude, Wahrzeichen, Shops, Loops, Spawns)
src/world/City.ts             Stadt-Optik (gemergte Meshes, Strassen, Gebäude mit Canvas-Fenster-Texturen, Wahrzeichen)
src/world/TestTerrain.ts      Boden-Mesh 256 Segmente, Wasser, Vegetation, Kollision (boxes = allColliders())
src/world/Sky.ts              Himmelskuppel, Sonne, Licht, Nebel
src/world/trackLayout.ts      CAR_SPAWN (aus cityLayout)
src/actors/NpcSystem.ts       90 Fussgänger, Instancing, Laufanimation, Knockout
src/actors/TrafficSystem.ts   Boden-/Luftautos, Helikopter, Flugzeuge
src/shop/ShopSystem.ts         Kioske, Laden-Panel (DOM), Geld, Effekte
src/shop/WeaponSystem.ts       Projektil-Pool, Mündungs-/Einschlagsblitze
src/physics/protocol.ts       Nachrichten und Fahrzeug-Spezifikation
src/physics/PhysicsWorker.ts  Rapier-Welt und Fahrzeug/Flug im Web Worker
src/physics/PhysicsClient.ts  Worker-Start, Eingaben, Interpolation
src/vehicle/VehicleModel.ts   prozedurales Fahrzeugmodell
src/vehicle/VehicleSystem.ts  Ein-/Aussteigen, Flugmodus, Kamera, HUD-Daten
src/player/Player.ts          prozedurale Spielfigur + kinematischer Controller (speedMultiplier, accentMat, gun)
src/player/ThirdPersonCamera.ts  Orbit-Kamera mit Geländeschutz
src/ui/Hud.ts                 Statistik, Start-/Pause-Overlay, Grafikstufen, Wallet
```

## Test-API

Im Browser stellt `window.__eldorado` Mess- und Steuerfunktionen bereit:

```js
__eldorado.snapshot()          // Zustand: FPS, Draw Calls, Dreiecke, Backend, Spieler, Physik, Wallet …
await __eldorado.sample(5)     // 5-Sekunden-Messung: fpsAvg, fpsP1Low, msAvg, msP99, Calls, Dreiecke
__eldorado.setQuality('medium')
__eldorado.setAutoResolution(false)
__eldorado.press('KeyW', true) // Taste halten/loslassen
__eldorado.teleport(x, z)
__eldorado.start()             // Start ohne Klick
// Fahrzeug (M2)
__eldorado.vehicle()           // Modus, Position, Tempo, Räder, grounded, clearance, Drehzahl …
__eldorado.enterCar() / exitCar()
__eldorado.setVehicleMode('car' | 'flight', force?)
__eldorado.forceVehicleInput({ throttle, steer, handbrake, boost, lookYaw, lookPitch } | null)
__eldorado.teleportCar(x, y, z, yaw) / resetCar()
// Stadt (M3)
__eldorado.city()             // {buildings, blocks, colliders, npcs, cars, airCars, helis, planes, shops, shopOpen}
__eldorado.wallet()            // {money, weapon, ammo, weaponName}
__eldorado.fire()             // einen Schuss abfeuern
__eldorado.look(yaw, pitch)   // Kamerarichtung setzen
```

## Gemessene Werte (Meilenstein 1)

Testumgebung: Cloud-Browser (Chromium 158, 1024×659 Fenster, virtualisierte
Intel-UHD-Grafik, 4 Kerne), Dev-Server.

| Stufe | Backend | Draw Calls | Dreiecke | Renderauflösung | FPS (Messung) |
| --- | --- | --- | --- | --- | --- |
| Niedrig | WebGL2 | 40 | 91 489 | 1024×659, danach dynamisch 614×395 (60 %) | 11–19 |
| Mittel | WebGL2 | 72 | 112 145 | 1024×659 (100 %) | 3,5–9 |
| Mittel | WebGPU | 72 | 112 145 | 1024×659 (100 %, Skalierung 1,0) | 59,8 (1-%-Low 59,5) |
| Hoch | WebGPU | 72 | 125 045 | 1024×659 (100 %, Skalierung 1,0) | 59,8 (1-%-Low 59,5) |

## Gemessene Werte (Meilenstein 2)

Testumgebung: Cloud-Browser (Chromium 158, virtualisierte Intel-UHD-Grafik,
4 Kerne), Dev-Server, 1024×659, dynamische Auflösung aus, sofern nicht anders
angegeben. Steuerung über echte Tastendrücke (E, F) und `forceVehicleInput`.

**Physik-Worker (Rapier 0.21.0):** Init 53–70 ms, feste Schritte mit
60,0–60,3 Zuständen pro Sekunde über 4 s (WebGPU-Messung); bei WebGL2-Überlast
(3 FPS Hauptthread) 56–62. Auto setzt auf: y = 0,766 m, 4 Räder mit Kontakt.

**Fahrgefühl (Niedrig, WebGL2):**

| Messung | Ergebnis |
| --- | --- |
| Beschleunigung (Vollgas) | 0,5 s 21 km/h · 1,5 s 45 · 2,3 s 65 · 3,1 s 78 · 3,9 s 89 · 4,7 s 94 km/h |
| Beschleunigung mit Boost | 0,5 s 29 km/h (ohne 21) |
| Bremsen | 24 km/h → 0 in ca. 1,2 s, danach Rückwärts bis −13 km/h |
| Vollgas 5 s geradeaus | verlässt die Fahrfläche, klettert auf Randberge, landet (grounded, clearance 0,13 m) |
| Schanze bei 64 km/h | abheben am Schanzenfuss, max. y = 2,87 m, in der Luft clearance 2,07 m bei 55 km/h |
| Schanze mit Boost (39 km/h) | ca. 1,0–1,4 s in der Luft, Landung bei x = 9,9 |
| Lenkung voll bei 52 km/h | +127° in 0,9 s, danach 74 km/h, 4 Räder mit Kontakt (Kurvenradius ca. 12 m) |
| Handbremse + Lenkung bei 55 km/h | +47° nach 0,45 s (61 km/h), +95° nach 0,6 s (53 km/h), +170° nach 0,75 s (17 km/h) → Dreher, dann Stillstand |

**Fliegen (Niedrig, WebGL2):**

| Messung | Ergebnis |
| --- | --- |
| Abheben (F bei Stillstand) | Flugmodus, Startschub, y steigt; 2 s mit lookPitch 0,25 → y = 12,3 m bei 90 km/h |
| Steigflug lookPitch 0,55 | nach 1,8 s y = 40 m, 100+ km/h |
| Reiseflug | 119–131 km/h (0,8–1,0 Schub); Boost bis 88 m/s (317 km/h) ausgelegt |
| Weltgrenze im Flug | bei y = 58 m gegen die Wand bei z = 185 gestoppt: 88 km/h → 0, bleibt an der Grenze stehen |
| Landung | Sinken mit lookPitch −0,55; bei clearance 1,47 m F → Automodus, 1,5 s später grounded, clearance 0,42 m |
| Aussteigen | E bei 8 km/h auf Hang: Auto bleibt mit Handbremse stehen, Spieler 1,8 m daneben, grounded |

**Leistung (1024×659, dynamische Auflösung aus):**

| Zustand | Stufe | Backend | Draw Calls (Ø / max) | Dreiecke | FPS (Messung) |
| --- | --- | --- | --- | --- | --- |
| Spielfigur am Auto | Mittel | WebGL2 | 157 | 127 425 | 2,2 |
| Fahren | Niedrig | WebGL2 | 48,8 / 56 | 94 785 | 3,4 |
| Fliegen | Niedrig | WebGL2 | 50,6 / 57 | 94 980 | 3,6 |
| Fahren | Niedrig | WebGPU | 47,2 / 49 | 94 619 | 55,8 (1-%-Low 20,0) |
| Fliegen | Niedrig | WebGPU | 47,0 / 48 | 94 617 | 54,3 (1-%-Low 20,0) |

Wichtig zur Einordnung:

- Die WebGL2-Werte stammen aus der virtualisierten Intel-UHD-Grafik des
  Cloud-Browsers und schwanken stark (in dieser Messreihe nur 2–4 FPS, in
  Meilenstein 1 bis 19 FPS). Sie sind **nicht** repräsentativ und messen hier
  vor allem den Hauptthread/Compositor der Cloud-VM, nicht die Fahrzeuglogik:
  Der Physik-Worker lief mit 56–62 Schritten pro Sekunde weiter.
- Die WebGPU-Messung lief mit 60-FPS-Deckel, aber der Cloud-Browser zeigte den
  WebGPU-Canvas nicht an (auch ein minimaler WebGPU-Test blieb schwarz). Die
  WebGPU-FPS sind daher kein Nachweis für das 60-FPS-Ziel.
- Die Budgets für Draw Calls (< 500) und Dreiecke (< 1 Mio.) werden auf allen
  Stufen deutlich eingehalten (Niedrig: ca. 50 Calls, ca. 95 000 Dreiecke).
- Das 60-FPS-Ziel auf 1080p mit Intel Iris Xe ist auf echter Hardware noch zu
  bestätigen (offener Punkt).
- Download (Produktionsbuild): `index` 902,7 kB JS (249,6 kB gzip), Worker mit
  Rapier 4 343,9 kB (1 598 kB gzip), CSS 4,5 kB → zusammen ca. 5,1 MB roh bzw.
  1,9 MB gzip, weit unter 50 MB. Bereit nach 3,05 s im Cloud-Browser
  (DOM geladen nach 0,65 s, Worker geladen nach 0,32 s), keine Konsolenfehler.

Screenshots: `screenshots/m2-foot-car.png`, `screenshots/m2-driving.png`,
`screenshots/m2-airroad.png`, `screenshots/m2-flight.png`.

## Gemessene Werte (Meilenstein 3)

Testumgebung: Cloud-Browser (Chromium, 1024×659, WebGL2, low, dynamische
Auflösung aus). Bereit nach 8,3 s; Physik-Worker 64 ms; 4 Räder Kontakt;
Spieler (−2,0,46) und Auto (−6.3,0.77,34) grounded.

**Draw Calls / Dreiecke:**

| Zustand | Stufe | Backend | Draw Calls | Dreiecke |
| --- | --- | --- | --- | --- |
| Start-Blick (Bahnhofstrasse → HB) | Niedrig | WebGL2 | 92 | 213 277 |
| Flug über die Stadt | Niedrig | WebGL2 | 70 | 210 075 |
| Zu Fuss | Niedrig | WebGL2 | 92 | 213 277 |
| Zu Fuss | Mittel | WebGL2 | 109 | 288 665 |
| Zu Fuss | Hoch | WebGL2 | 109 | 308 285 |

Alle unter 500 Draw Calls / 1 Mio. Dreiecke.

**FPS (Cloud-WebGL2, virtualisiert, nicht repräsentativ):**

| Zustand | Stufe | Backend | FPS (Messung) |
| --- | --- | --- | --- |
| Zu Fuss | Niedrig | WebGL2 | 1,8 (460,4 ms, 1,9 1-%-Low, 8 Frames) |
| Flug | Niedrig | WebGL2 | 2,5 (358,3 ms, 8 Frames) |

**Steuerung geprüft:**

| Messung | Ergebnis |
| --- | --- |
| Auto gegen HB-Wand | stoppt bei z = 4,1 (4,1 km/h → 0 in 0,5 s) |
| Flug | schwebt bei 176,9 m |
| Laden (Kiosk HB) | Prompt „E – Kiosk HB öffnen“, Panel öffnet (Spiel läuft weiter) |
| Kauf Energydrink | Geld 244 CHF, Meldung „Gekauft: Energydrink – Tempo +25 % für 25 s“; Tempo mit Boost 5,75 m/s (4,6 × 1,25) |
| Waffenkammer | Kauf Plasma-Pistole + Munition → Geld 64 CHF, 48 Schuss; 3 Schüsse → 45 Schuss; HUD „Plasma-Pistole · 45“ |

**Produktionsbuild M3:** `dist/index-B8Y3imJe.js` 948,21 kB (265,17 kB gzip),
`dist/assets/PhysicsWorker-DtwTjebR.js` 4 354,45 kB, CSS 4,54 kB; gesamt
5,1 MB. Keine Konsolenfehler.

Screenshots: `screenshots/m3-start.png`, `m3-river.png`, `m3-kiosk.png`,
`m3-shop.png`, `m3-shop-weapons.png`, `m3-armed.png`, `m3-aerial.png`,
`m3-hb.png`, `m3-hb-air.png`.

## Nächste Schritte

Meilenstein 4: Verkehr, Fussgänger, Trams. Siehe [PLAN.md](PLAN.md).
Offen: echte Hardware-Messung (60 FPS / 1080p) durch den Nutzer; Maussteuerung
im Auto/Flug und Gamepad prüfen (nicht getestet).
