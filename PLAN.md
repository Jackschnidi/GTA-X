# ElDorado – Plan, Architektur und Risiken

ElDorado ist ein originales Third-Person-Open-World-Spiel im Browser. Die Stadt ist
eine komplett neu gebaute, fiktive futuristische Metropole im Jahr 2090: grosses
Raster aus Neon-Strassen, farbige Hochhäuser und Wohnblöcke, Plätze, Parks,
Flughafen im Südosten, Zug-Gleisrunde um die Stadt und Fussgänger auf Gehsteigen.
Alle Namen, Figuren, Logos, Karten und Assets sind erfunden oder prozedural erzeugt.

## 0. Aktueller Meilenstein: Komplette futuristische Stadt & Gameplay

- [x] Städtelayout ohne Zürich-Bezug neu gebaut (Rasterstrassen, 64 Blöcke, 339 Gebäude).
- [x] Farbige Gebäude, Neonbänder, Gehsteige, Zebrastreifen, Ampeln, Parks und zwei Plätze.
- [x] Flughafen mit Terminal, Kontrollturm, Hangars, Landebahn und Helipads.
- [x] Zug fährt nur auf der Gleisrunde rund um die Stadt; Gleise und Zug teilen den Pfad.
- [x] Verkehr: Autos nur auf Strassen, Flugautos/Helis/Flugzeuge in der Luft.
- [x] Jedes Fahrzeug ist einstiegbar: Auto, Flugauto, Helikopter, Flugzeug (auch geparkt am Flughafen).
- [x] Flugmodus mit senkrechtem Start, Schwebehilfe und Landung.
- [x] Waffenladen mit Pistole (2 Schüsse), Gewehr (1 Schuss) und Munition.
- [x] NPCs: 3 Schläge, 2 Pistolenschüsse oder 1 Gewehrschuss; tot fallen und nach 5 s despawnen; wehren sich oder fliehen.
- [x] Spieler verliert Leben durch Autos, Schläge und Polizeischüsse.
- [x] Polizei mit GTA-Fahndungssystem: 1–5 Sterne, kumulative Verbrechen, Polizei rückt an, Sterne sinken nach ungesehener Flucht.
- [x] Kollisionen und Modelle auf gemeinsamen Daten geprüft (Gebäude, Wahrzeichen, Flughafen, Shops, Gleise).

## 1. Technik-Stack

| Baustein | Wahl | Grund |
| --- | --- | --- |
| Sprache | TypeScript strict, Vite | schneller Build, statisches Hosting möglich |
| Rendering | Three.js `WebGPURenderer` (`three/webgpu`), automatischer Fallback auf WebGL2 | ein Codepfad für beide Backends, TSL-Materialien |
| Physik | Rapier 3D (WASM) in einem Web Worker | Hauptthread bleibt frei für Rendering |
| Speichern | IndexedDB | kein Server nötig |
| Assets | prozedural (Geometrie, Canvas-Texturen, WebAudio-Synthese) | kleiner Download, keine Lizenzfragen |
| Hosting | statisch (`base: './'`), z. B. GitHub Pages | kein Server nötig |

## 2. Architektur

```
index.html            HUD-Markup, Canvas
src/main.ts           Einstieg: Game erzeugen, starten
src/core/
  config.ts           Weltkonstanten, Grafikstufen (Niedrig/Mittel/Hoch), Auto-Erkennung
  Game.ts             Spielschleife, Verdrahtung aller Systeme, dynamische Auflösung, Stadt-API
  Renderer.ts         WebGPURenderer + Fallback, Schatten, Tone-Mapping
  Input.ts            Tastatur, Maus (Pointer Lock), Gamepad; frei belegbare Aktionen; consumeFire
  Stats.ts            FPS, Framezeit, Draw Calls, Dreiecke; Messfenster für Tests
  Settings.ts         Qualitätsstufe, Keybindings, Speichern (ab M5)
src/world/
  noise.ts            deterministisches Rauschen (Value Noise, fBm, PRNG)
  terrainHeight.ts    flache Stadt, Wasser, Hügel, Randgebirge
  cityLayout.ts       Stadtgeometrie (Fluss, See, Strassen, Brücken, Gebäude, Wahrzeichen, Shops, Loops, Spawns)
  City.ts             Stadt-Optik (gemergte Meshes, Strassen, Gebäude mit Canvas-Fenster-Texturen, Wahrzeichen)
  TestTerrain.ts      Boden-Mesh 256 Segmente, Wasser, Vegetation, Kollision (boxes = allColliders())
  trackLayout.ts      CAR_SPAWN (aus cityLayout)
  Sky.ts              Himmelskuppel, Sonne, Licht, Nebel
src/actors/
  NpcSystem.ts        90 Fussgänger, Instancing, Laufanimation, Knockout
  TrafficSystem.ts    40 Bodenautos, 15 Flugautos, 4 Helikopter, 2 Flugzeuge
src/shop/
  ShopSystem.ts       Kioske, Laden-Panel (DOM), Geld, Effekte
  WeaponSystem.ts     Projektil-Pool 24, Mündungs-/Einschlagsblitze
src/player/
  Player.ts           Spielfigur (prozedurales Modell, Animation, Bewegung, speedMultiplier, accentMat, gun)
  ThirdPersonCamera.ts Federarm-Kamera mit Kollisionsschutz
src/physics/
  protocol.ts         Nachrichten und Fahrzeug-Spezifikation
  PhysicsWorker.ts    Rapier-Welt, Fahrzeug (Raycast-Federung), Flug im Web Worker
  PhysicsClient.ts    Worker-Start, Eingaben, Interpolation
src/vehicle/
  VehicleModel.ts     prozedurales Fahrzeugmodell
  VehicleSystem.ts    Ein-/Aussteigen, Flugmodus, Kamera-Führung, HUD-Daten
src/ui/
  Hud.ts              Statistikanzeige, Start-/Pause-Overlay, Qualitätswahl, Wallet
```

Datenfluss pro Frame:

1. `Input` sammelt Tastatur/Maus/Gamepad.
2. `Player.update` berechnet Bewegung (M1: kinematischer Controller auf dem
   Höhenfeld; ab M2: Rapier-Worker für Fahrzeuge, ab M3 auch für die Spielfigur).
3. `VehicleSystem.update` sendet die Fahrzeugeingaben an den Physik-Worker und
   interpoliert den zuletzt empfangenen Zustand für die Anzeige (M2).
4. `NpcSystem`, `TrafficSystem`, `ShopSystem`, `WeaponSystem` aktualisieren
   Fussgänger, Verkehr, Läden und Projektile (M3).
5. `ThirdPersonCamera` folgt der Spielfigur oder dem Fahrzeug.
6. `renderer.render(scene, camera)`; danach werden Draw Calls und Dreiecke aus
   `renderer.info` gelesen.
7. `Stats` und `Hud` aktualisieren die Anzeige; die dynamische Auflösung regelt
   die Renderauflösung zwischen `minRenderScale` und 1.0.

### Rendering-Strategie

- **Ein Backend, ein Materialmodell:** `WebGPURenderer` mit `forceWebGL: false`.
  Vor dem Start prüft ein kleiner Präsentationstest (8×8-Pixel-Canvas, rot
  clearen, per `drawImage` zurücklesen), ob WebGPU in der Umgebung überhaupt
  ein Bild auf die Canvas bringt. Schlägt der Test fehl oder schlägt die
  Initialisierung fehl, wird auf einer frischen Canvas der Renderer mit
  `forceWebGL: true` erzeugt. Das HUD zeigt das aktive Backend.
  Diagnose: `?webgl=1` erzwingt WebGL2, `?webgpu=1` überspringt den Test.
- **Materialien:** PBR (`MeshStandardMaterial`) mit Vertex Colors und wenigen
  Canvas-Texturen. Instancing für Bäume, Felsen, Kisten, Laternen usw.
- **Culling:** Frustum Culling pro Objekt (Three.js-Standard), Occlusion Culling
  für Stadtblöcke ab M3 (Zonen-Sichtbarkeit + Portal-/Block-Culling).
- **LOD:** Bäume/Stadtblöcke mit 2–3 Stufen (Instanced LOD-Gruppen), ab M3.
- **Texturen:** prozedurale Canvas-Texturen; KTX2/CompressedTexture nur, wo es
  wirklich Grösse spart (ab M3/M6). KTX2-Dateien werden mit `toktx` erzeugt und
  in `public/textures/` abgelegt (Quelle und Erzeugung in `CREDITS.md`).
- **Object Pooling:** Kisten, Partikel, Neon-Zeichen, Drohnen, Projektile.
- **Dynamische Auflösung:** Render-Skalierung 0.6–1.0, Ziel 60 FPS.

### Grafikstufen

| Einstellung | Niedrig | Mittel | Hoch |
| --- | --- | --- | --- |
| Pixel-Ratio-Limit | 1.0 | 1.0 | 1.5 |
| MSAA | aus | an | an |
| Schatten | aus | 2048 | 2048 |
| Sichtweite | 420 m | 900 m | 1300 m |
| Bäume / Felsen | 120 / 50 | 220 / 90 | 340 / 140 |
| Dynamische Auflösung (min.) | 0.6 | 0.65 | 0.7 |

Auto-Erkennung: Mobilgerät, ≤ 4 GB RAM oder ≤ 4 Kerne → Niedrig. Desktop mit
viel RAM/Kernen und diskreter GPU (WebGPU-Adapterinfo) → Hoch. Sonst Mittel.
`?quality=low|medium|high` überschreibt die Erkennung.

## 3. Meilensteine

### M1 – Renderer, Kamera, Spielfigur, Testgelände, FPS-/Draw-Call-Anzeige
- WebGPURenderer mit WebGL2-Fallback, PBR-Testgelände (Hügel, See, Bäume, Felsen),\n  Kisten-Parcours mit Kollision, prozedurale Spielfigur mit Lauf-/Sprunganimation,\n  Third-Person-Kamera, HUD mit FPS, Framezeit, Draw Calls, Dreiecken, Backend,\n  Qualitätsstufe, Renderauflösung. Dynamische Auflösung aktiv.
- *Fertig, wenn:* Build und Typprüfung fehlerfrei, im Browser lauffähig,\n  Screenshot geprüft, Messwerte dokumentiert.

### M2 – Fahren und Fliegen
- Rapier-Worker (Starre Körper, Fahrzeug-Raycast-Federung, feste 60-Hz-Schritte).\n- Bodenfahrzeug mit gutem Fahrgefühl (Beschleunigung, Grip, Drift, Federung),\n  Flugmodus (Schub, Nick/Roll, Luftwiderstand), Kollisionen, Ein-/Aussteigen,\n  Kamerawechsel.
- *Fertig, wenn:* Fahren und Fliegen im Browser getestet, Messwerte dokumentiert.

### M3 – Stadtgenerator und Chunk-Streaming
- Deterministischer Generator: See, Fluss, Brücken, Uferpromenade, Altstadt mit\n  Gassen/Zunfthäusern/Kirchtürmen, modernes Viertel mit begrünten Hochhäusern und\n  Industriebauten, Hausberg mit Aussichtsturm, grosser Bahnhof.
- Chunks (z. B. 64 m) mit LOD, Instancing, Objekt-Pools, asynchronem Aufbau,\n  Kollisionsdaten an den Physik-Worker. Beleuchtung via Backdrop/Vertex-Farben.
- *Fertig, wenn:* 60 FPS auf \"Niedrig\" im Stadtzentrum (gemessen), Draw Calls\n  < 500, Dreiecke < 1 Mio., Streaming ohne Ruckler.

**Status M3:** Umgesetzt und geprüft (Build, Typprüfung, Produktionsbuild,\nBrowser-Tests, Messwerte in README.md). Stadt Zürich 2090: 225 Gebäude in 156\nBlöcken, 10 Wahrzeichen, 8 Läden, 90 Fussgänger, 40 Bodenautos, 15 Flugautos,\n4 Helikopter, 2 Flugzeuge, 247 Kollisionsboxen. Draw Calls 70–109, Dreiecke\n210k–309k (unter Budget). Offen: 60-FPS-Nachweis auf echter Hardware;\nChunk-Streaming/LOD noch nicht implementiert (Stadt als Ganzes geladen);\nNPC-Interaktion und Trams folgen in M4.

### M4 – Verkehr, Fussgänger, Trams
- Fussgänger auf Gehwegen (Instancing, einfache Zustandsautomaten), Autos auf\n  Fahrspuren mit Spurwechsel und Ausweichen, blau-weisse Schwebetrams auf\n  festen Linien mit Haltestellen.
- *Fertig, wenn:* Verkehr und Trams sichtbar und stabil, kein Einbruch der\n  Messwerte.

### M5 – Missionen, Gadgets, UI, Speichern
- Holo-Armband (Menü, Karte, Navigation), Geld, Fahrzeug-Upgrades.
- Gadgets: Jetpack, Hoverboard, Greifhaken, eigene Drohne, Lieferdrohnen,\n  Autopilot, Lufttaxis. Sicherheitsdrohnen reagieren auf Regelverstösse.
- 5 Story-Missionen plus Rennen, Kurierfahrten, Verfolgungen.
- Speichern in IndexedDB, frei belegbare Tasten, Gamepad.
- *Fertig, wenn:* alle Missionen spielbar, Speichern/Laden getestet.

### M6 – Grafik-Feinschliff, Sound, Optimierung
- Tag-Nacht-Zyklus, Wetter (Regen, Nebel), Wasserreflexionen, Bloom, Neon und\n  Hologramme in der Nacht; teure Effekte abschaltbar.
- Sound per WebAudio (Motor, Umgebung, Effekte, Musik) mit Synthese.
- Profiling, LOD-Feintuning, KTX2, Download- und Ladezeitprüfung.
- *Fertig, wenn:* alle Leistungsziele gemessen und dokumentiert.

## 4. Leistungsziele und Budgets

| Ziel | Wert | Massnahme |
| --- | --- | --- |
| Bildrate | 60 FPS bei 1080p auf integrierter Grafik (Intel Iris Xe), 8 GB RAM | Instancing, LOD, wenig Draw Calls, dynamische Auflösung, billige Materialien |
| Erster Download | < 50 MB | prozedurale Assets, kein externes Modell/Textur-Paket |
| Spielbar nach | < 10 s bei 50 Mbit/s | kleines Startchunk, asynchrones Nachladen |
| Draw Calls | < 500 auf \"Niedrig\" | InstancedMesh, zusammengefasste Geometrien |
| Dreiecke | < 1 Mio. pro Frame auf \"Niedrig\" | LOD, Zonen-Culling, Sichtweite |

Messung: `window.__eldorado.sample(sekunden)` misst FPS (Durchschnitt, 1-%-Low),\nFramezeit und Draw Calls über ein Zeitfenster. Das HUD zeigt die gleichen Werte.

## 5. Risiken und Gegenmassnahmen

| Risiko | Wirkung | Gegenmassnahme |
| --- | --- | --- |
| WebGPU in Zielbrowsern unterschiedlich stabil | Absturz, schwarzes Bild | Präsentationstest + WebGL2-Fallback bei Init- oder Präsentationsfehler; Backend im HUD sichtbar |
| WebGPURenderer-API ändert sich rasch | Buildfehler | Version festnageln (`three` 0.188), schmale Renderer-Kapsel |
| Integrierte GPU erreicht 60 FPS nicht | Ziel verfehlt | Qualitätsstufe \"Niedrig\", dynamische Auflösung, Instancing, LOD, Effekte abschaltbar |
| Rapier-WASM im Worker (Grösse, Init) | lange Ladezeit | `rapier3d-compat`, Worker erst ab M2, lazy geladen; Start ohne Physik-Worker möglich |
| Physik-Kopie zwischen Worker und Hauptthread | Ruckler | feste Zeitschritte, Interpolation, nur wenige dynamische Körper |
| Stadtgenerator zu langsam beim Chunk-Aufbau | Ruckler | deterministische Seeds, Inkremen­telles Aufbauen über mehrere Frames, Pools |
| Kollisionsdaten der Stadt zu gross | RAM, Ladezeit | pro Chunk einfache Boxen/Ground-Height, nur nahe Chunks aktiv |
| Headless-Testumgebung nutzt Software-GPU | Messwerte nicht repräsentativ | Messwerte als Software-Rendering kennzeichnen; Budgets über Draw Calls/Dreiecke prüfen |
| Umfang (6 Meilensteine) | unfertige Funktionen | jeder Meilenstein endet lauffähig; nichts als fertig melden, was fehlt |

## 6. Steuerung (M1/M2/M3)

| Eingabe | Aktion |
| --- | --- |
| Klick auf die Seite | Maus einfangen (Pointer Lock) |
| W A S D / Pfeiltasten | Laufen bzw. Gas / Bremse / Lenken |
| Shift | Rennen bzw. Boost |
| Leertaste | Springen bzw. Handbremse |
| Maus | Kamera drehen bzw. Flugrichtung |
| Mausrad | Kamera-Zoom |
| E | Ein- / Aussteigen bzw. Laden öffnen / schliessen |
| Linksklick (bei Pointer Lock) | Schiessen (mit Waffe) |
| F | Flugmodus ein / aus (Landen nur bei Abstand ≤ 2,8 m) |
| 1 / 2 / 3 | Grafikstufe Niedrig / Mittel / Hoch |
| Esc | Maus freigeben, Pause |

## 7. Stand

- **M1:** umgesetzt und geprüft (Build, Typprüfung, Browser-Tests, Messwerte in\n  README.md). Offen: Nachweis von 60 FPS bei 1080p auf einem echten Gerät mit\n  Intel Iris Xe, Sichtprüfung des WebGPU-Pfads (im Cloud-Browser nicht\n  darstellbar).
- **M2:** umgesetzt und geprüft (Build, Typprüfung, Produktionsbuild im Browser,\n  Messwerte in README.md). Fahrzeug und Flug im Rapier-Worker (60 Hz),\n  Ringstrasse, zwei Schanzen, Ein-/Aussteigen, Landung, Weltgrenzen. Offen:\n  60-FPS-Nachweis auf echter Hardware; WebGL2-FPS im Cloud-Browser sind nicht\n  aussagekräftig; echte Maussteuerung im Flug und Gamepad für Fahrzeuge sind\n  nur über die Test-API bzw. gar nicht geprüft; Flug ohne Kollision mit dem\n  Terrain in Bodennähe (Auto-Reset unter y = −40); andere Spieler-/Fahrzeug-\n  Kollisionen als Auto gegen Welt/Kisten/Schanzen gibt es noch nicht (folgt mit\n  der Spielfigur in Rapier ab M3).
- **M3:** umgesetzt und geprüft (Build, Typprüfung, Produktionsbuild,\n  Browser-Tests, Messwerte in README.md). Stadt Zürich 2090 mit 225 Gebäuden,\n  10 Wahrzeichen, 8 Läden, 90 Fussgänger, 40 Bodenautos, 15 Flugautos,\n  4 Helikopter, 2 Flugzeuge, 247 Kollisionsboxen. Draw Calls 70–109, Dreiecke\n  210k–309k (unter Budget). Offen: 60-FPS-Nachweis auf echter Hardware;\n  Chunk-Streaming/LOD noch nicht implementiert (Stadt als Ganzes geladen);\n  NPC-Interaktion und Trams folgen in M4; Maussteuerung im Auto/Flug und\n  Gamepad nicht geprüft.
- **M4–M6:** geplant.

## Neue Anforderungen (M4 – Infrastruktur & Fahrzeuge)

- Züge: nur auf Schienen, bis Kartenrand, verschwinden in Tunneln (kein Drehen auf der Karte).
- Grosser Flughafen: Flugzeuge und Helikopter landen, starten, stehen.
- Einsteigen in jedes Auto, Helikopter, Flugzeug und damit fahren/fliegen.
- Autos landen nicht am Flughafen; fahren langsam auf Strassen; normale Autos können in die Luft starten.
- Auto passt sich im Fahrmodus an Schräglagen an (schräg hochfahren).
- Brücken und Strassen: gute Hitboxen.

### M4a (umgesetzt): Züge linear + Tunnel, Auto-Nicken auf Steigungen
### M4b (offen): Flughafen, Fahrzeug-Einstieg (Heli/Flugzeug), Auto-Abheben, Brücken-Hitboxen verfeinern

### M4c (umgesetzt): Stadt auf Boden, echte Gebäude-Hitboxen, Spawn im Freien
- GLB-Vertices pro Gebäude um Offset (Geländehöhe minus Gebäudebasis) angehoben → jedes Gebäude sitzt auf dem Gelände.
- Kollisionsboxen aus DXF mit `bottom = terrain_height(center)`, `top = bottom + h` (realBuildings.ts, 4054 Gebäude).
- `BUILDINGS = REAL_BUILDINGS` in cityLayout.ts; `BuildingDef.bottom?: number`.
- Spawn auf offene Strasse gesetzt (80, -190); keine Startposition im Gebäude.
- Echte OSM-Strassendaten weiterhin nicht abrufbar (Overpass blockiert); prozedurales Strassennetz bleibt.

## Neue Anforderungen (M7 – Komplett-Neubau, kein Zürich)

- Kein Zürich-Bezug mehr; komplette prozedurale futuristische Open-World-Stadt, bunt.
- Hauptfigur: normaler Mensch (kein Roboter).
- Schwebende und fahrende Autos; überall einsteigen (Autos, Flugzeuge, Helikopter).
- Züge nur auf Gleisen; Gleise rund um die Stadt; futuristischer Zug.
- Flughafen vorhanden.
- Strassen nicht durch Gebäude; Autos nur auf Strassen oder in der Luft; alle Autos können fahren und fliegen; Start/Landung senkrecht oder gleitend.
- Waffenladen (Waffen + Munition); Personen sterben nach 3 Schlägen oder 2 Pistolenschüssen / 1 Gewehrschuss; tot zu Boden, Despawn nach Sekunden; Angriff → Wehr oder Flucht.
- Autos haben Hitboxen; können Personen überfahren; Personen laufen nur auf Zebrastreifen (mit Ampeln) oder Gehsteig.
- Spieler nimmt Schaden bei Anfahrt/Beschuss.
- Polizei mit GTA-Sterne-System (online recherchiert).
- Eigene Ideen erlaubt.

### Status M7 (teilweise umgesetzt)
- [x] Zürich-GLB entfernt; prozedurale futuristische Stadt (City.ts + cityLayout.ts) mit bunten Farbpaletten.
- [x] Hauptfigur als Mensch (Player.buildModel).
- [x] Gebäude gerendert + Hitboxen (prozedural, allColliders).
- [x] Spawn auf offener Strasse.
- [x] Kampf/Schaden: NPCs haben HP, sterben nach 3 Schlaegen/2 Pistolenschuessen/1 Gewehrschuss, fallen und despawnen; Angriff -> Flucht oder Gegenwehr; Spieler nimmt Schaden (Gegenwehr, Auto-Anfahrt); Respawn bei Tod. Punch mit Q.
- [ ] Fussgänger-KI (Zebrastreifen/Ampeln/Gehsteig) (offen).
- [ ] Zuggleise rund um die Stadt (offen, bestehende Tracks anpassen).
- [ ] Waffenladen-Erweiterung (offen).
- [ ] Physik-Worker in Deploy (offen, Deployment-Problem).

## Neue Anforderungen (M8 – Nachtclub, Werkstatt, Fahrgefuehl, Minimap)

- [x] Nachtclub „Vanilla Unicorn" steckt jetzt in einem bestehenden Altstadt-Gebäude (`CLUB_SITE` in cityLayout, aus BUILDINGS herausgenommen und als begehbares Zunfthaus gebaut, Front auf der Bauflucht). Eingang ist eine begehbare Türnische mit Portal: Hineinlaufen betritt den Club (Dresscode: nicht Standard-Outfit), Hinauslaufen durch das Südportal führt zurück. Holo-Einhorn-Schild, Warteschlange, 2 Türsteher-Roboter.
- [x] Innenraum wird wirklich gerendert (Chunk hängt in der Szene; Kamera wird im Raum gehalten, Hemisphärenlicht + 5 Punktlichter). Geprüft per Screenshot: Tanzfläche, Gäste, Bühne, Lichtkegel sichtbar, ~144 Draw Calls innen.
- [x] Innen-Chunk `src/club/ClubSystem.ts` wird erst beim Betreten gebaut (y = 300): Haupthalle, Bühne mit 4 Tänzern (Skelett-Hierarchien, jugendfreie Kostüme), Bar, Sitznischen, DJ-Kanzel mit Beat-Visualizer, VIP-Galerie mit Glasboden + Treppe, 5 PointLights, Rauch, Lichtkegel (nur ab Mittel), Spiegelkugel, 24 Gäste per Instancing mit 3 LODs.
- [x] Gameplay: Holo-Armband, Waffen am Eingang gesperrt, Bar-Getränke (Sprint-/Sprung-Buff), Tanz-Rhythmusspiel (A/S/D im Takt), Drohnenrennen (7 Ringe), Quest-Kette (Kurier 640/540, Prototyp -420/420, Lufttaxi-Verfolgung 15 s), Randale → nach 2 Schlägen 3 Sicherheitsdrohnen + Fahndung, Ruf + Geld in IndexedDB (`eldorado-club`).
- [x] Audio `src/club/ClubAudio.ts` (Web Audio, Lowpass beim Betreten).
- [x] Tuning-Shop ist jetzt begehbare Werkstatt „Turbo-Schmiede" (`src/shop/WorkshopSystem.ts`, eigener Innenraum bei y = 300, Vorschau-Auto): Lackierung, Spoiler (Dezent/GT), Breitbau-Karosserie, Motor- und Turbostufen (Leistung an Physik-Worker). Speicherung in localStorage (`eldorado-workshop`).
- [x] Fahrzeug bleibt am Boden nicht mehr schräg stehen (Rolle/Nicken wird bei Radkontakt auf Fahrtrichtung ausgerichtet).
- [x] Flug: Kamera beim Flugzeug weiter weg (34 m; Heli 19 m; Flugauto 13 m). A/D lenkt das Flugzeug, die Maus schwenkt nur die Kamera; das Fahrzeug dreht sich nicht mehr mit der Kamera.
- [x] Polizei: tiefere Trefferchance (max. 42 %, im Fahrzeug nur 30 % davon) und keine Treffer durch Gebäude (Sichtlinien-Test).
- [x] Steuerungs-Panel nur im Menü sichtbar; Mini-Karte unten rechts (Strassenraster, Flughafen, Tankstellen, Tuning, Waffen, Mode, Kiosk, Club, Spielerpfeil).
- [x] Mini-Karte: Gebäude als farbige Rechtecke, Park-/Platz-Flächen, Flughafen, Tankstellen/Läden/Club, Standortpfeil mit Blickrichtung, Koordinaten und Innenraum-Hinweis (Club/Werkstatt).
- [x] Bar: zwei Alkoholsorten (Blaubeer-Wodka 18 CHF, Feuer-Rum 20 CHF), je 60 s unterschiedlicher Betrunken-Effekt: Schwanken (Schritt weicht seitlich aus, Kamera kippt) bzw. Drehschwindel (Kamera kippt stärker, Sichtfeld pulsiert, Tempo −20 %).
- [x] Auto-Hitbox an das Modell angepasst: Gebäude-Kollision als gerichtete Box (1,72 × 4,3 m, Höhe 0,42–0,78 m), Verkehrs-/Zug-Radien kleiner.
- [x] Lowrider-Upgrade in der Werkstatt (450 CHF): Höhe verstellen (−0.22 bis +0.10 m) und Vorne/Hinten/Links/Rechts/Überall springen lassen (Feder-Dämpfer am Vorschau- und Spielerauto, Neon-Unterboden).
- [x] Tuning-Werkstatt „Turbo-Schmiede" ist jetzt wie der Club in einem bestehenden Stadthaus (`WORKSHOP_SITE`, nahe Startpunkt, Front an der Strasse) mit Garagentor, Neonrahmen und Schild. Alte Kiosk-Variante aus SHOPS entfernt. Hineinlaufen in die Tor-Nische betritt die Werkstatt, Hinauslaufen durch das Südportal führt zurück. Innen-Chunk in der Szene + Hemisphärenlicht; per Screenshot geprüft (Boden, Drehteller, Vorschau-Auto sichtbar).
- [x] Grosse Insel mit Meer: Welt auf 5600 m erweitert, Hügel/Wald/Strände rund um Stadt und Flughafen, Meer rundherum (Wasserfläche auf Meeresspiegel). Zu weit draussen oder im Meer → zurück in den Hafen (bis 2450 m darf man hinaus).
- [x] Flughafen vergrössert (Startbahn Ost-West, 680 m, Terminal, Tower, 2 Hangars, Vorfeld, Helipads). Verkehrsflugzeug im Landeanflug setzt auf, rollt aus und startet wieder.
- [x] Hafen im Süden mit Plattform, Stegen, Bootshändler (Segelboot, Motorboot, kleine und grosse Jacht kaufbar, localStorage). Boote schwimmen und fahren nur auf Wasser.
- [x] Frachter „Titan“ am Hafen sieht wie Deko aus, hat einen versteckten Eingang (Nische) → Innenraum mit Brücke; am Helm E drücken und den Frachter aufs Meer fahren.
- [x] Motorräder: fahren im Verkehr, drei stehen in der Stadt, ein Motorrad ist einsteigbar und fahrbar.
- [x] Flieger: Cessna und Privatjet (geparkt am Flughafen, einsteigbar) mit eigener Flugphysik; Flugzeuge können nicht rückwärts fliegen (S = Luftbremse), Rollen am Boden mit A/D, Abheben erst mit genug Fahrt und gezogener Nase.

## M9 – Realistische Optik, Hafen kürzer, Läden in Gebäuden

- [x] Hafenplattform deutlich kürzer: z 1180..1300 (140 m statt 260 m), neue Brücke vom Ufer (Stufen-Rampe 1046→1100, Deck bis 1180) mit Geländer und Pfeilern; Stege 20 m; Bootshaus statt Kiosk; Requisiten neu platziert.
- [x] Alle Läden stecken jetzt in bestehenden Stadthäusern (`SHOP_SITES`, `ShopDef.b`, Türnische in `allColliders()`), eigene realistische Ladenfronten (Schaufenster mit warmem Innenlicht, Türnische, Schild, Markisen), keine freistehenden Kiosk-Boxen mehr. Ladenfront-Prompt nur von der Strassenseite.
- [x] Stadt ohne Neon: gedeckte Fassadenfarben, echte Fensterraster mit einem Teil beleuchteter Fenster, Vorhangfassaden, Sockelzonen, Dächer; realistische Strassen (Asphalt, weisse Linien, Zebrastreifen), Betongehsteige; Nexus-Turm, Brunnen, Tankstellen, Flughafen und Gleise neu gestaltet.
- [x] Himmel, Nebel, Gelände- und Wasserfarben realistischer (blauer Himmel, grünes Gras, grauer Fels, beiger Sand, hellere Schatten).
- [x] Höher aufgelöste Figuren (Spieler und Fussgänger: mehr Segmente, Köpfe/Haare/Hände/Schuhe, gedeckte Kleidung) und Fahrzeuge (Autos, Motorrad, Cessna, Jet, Boote, Frachter mit deutlich mehr Details; kein Neon-Unterbodenlicht).
