# CREDITS

## Bibliotheken

| Bibliothek | Version | Lizenz | Verwendung |
| --- | --- | --- | --- |
| [Three.js](https://threejs.org) | 0.188.0 | MIT | Rendering (WebGPURenderer mit WebGL2-Fallback), Szenengraph, Materialien |
| [Vite](https://vite.dev) | 8.x | MIT | Dev-Server, Build |
| [TypeScript](https://www.typescriptlang.org) | 7.x | Apache-2.0 | Sprache und Typprüfung |
| [Rapier 3D](https://rapier.rs) (`@dimforge/rapier3d-compat`) | 0.21.0 (Apache-2.0, genutzt ab Meilenstein 2) | Apache-2.0 | Physik im Web Worker (Fahrzeug, Flug, Kollisionen) |

Die Lizenzen der Pakete liegen jeweils in `node_modules/<paket>/LICENSE`.

## Assets

Alle Assets bis Meilenstein 3 sind prozedural erzeugt. Ab dieser Version kommt\nein CC0-3D-Modell für die Züge hinzu (siehe oben):

- **Gelände, See, Bäume, Felsen, Kisten, Pylonen, Ringstrasse, Schanzen,\n  Spielfigur:** Code in `src/world/TestTerrain.ts`, `src/world/trackLayout.ts`,\n  `src/world/Sky.ts`, `src/player/Player.ts`.
- **Fahrzeug (Karosserie, Kanzel, Räder, Düsenflammen):** Code in\n  `src/vehicle/VehicleModel.ts`.
- **Stadt (Strassen, Brücken, Gleisfeld, Gebäude mit Canvas-Fenster-Texturen,\n  Wahrzeichen, Bürgersteige, Plätze, Strassenlaternen):** Code in\n  `src/world/City.ts`, `src/world/cityLayout.ts`, `src/world/terrainHeight.ts`.
- **Fussgänger (90 NPCs, Laufanimation, Knockout):** Code in\n  `src/actors/NpcSystem.ts`.
- **Verkehr (40 Bodenautos, 15 Flugautos, 4 Helikopter, 2 Flugzeuge):** Code in\n  `src/actors/TrafficSystem.ts`.
- **Züge (4 Hochgeschwindigkeitszüge):** CC0-Modell "High-Speed Train" von\n  grab3d.com (`public/models/high-speed-train.glb`, CC0 1.0, keine Attribution\n  nötig), geladen über GLTFLoader in `src/actors/TrainSystem.ts`.
- **Gebäude (Zürich Innenstadt, 3D):** 3D-Stadtmodell der Stadt Zürich (OGD),\
  «Bauten – Kombinierte Darstellung heute», LoD1/2, CC0 (CCZero), Datei\
  `public/models/zurich-city.glb` (aus `989924e3-...zip`, DXF → GLB).
- **Gebäude-Umrisse (Kollisionsboxen):** OpenStreetMap (© OSM-Mitwirkende,\
  ODbL), über Overpass API für den Ausschnitt 47.365–47.395 N / 8.515–8.565 E,\
  in `src/world/osmBuildings.ts` als Boxen (Lage, Grundfläche, Höhe).
- **Läden und Waffen (8 Kioske, Laden-Panel, Plasma-Pistole, Projektile):** Code\n  in `src/shop/ShopSystem.ts`, `src/shop/WeaponSystem.ts`.
- **Farben, Lärmmuster:** eigene Werte und deterministisches Rauschen in\n  `src/world/noise.ts`.
- **Schriftart:** Systemschriften (`Segoe UI`, `Helvetica Neue`, Arial) – keine\n  eingebundene Web-Schrift.
- **Favicon:** Inline-SVG in `index.html`.

Es werden keine Namen, Figuren, Logos, Karten oder Assets aus bestehenden
Spielen oder von echten Marken verwendet. Orts- und Ladennamen in ElDorado sind
frei erfunden.

## KTX2 (geplant)

Falls ab Meilenstein 3/6 komprimierte Texturen eingesetzt werden, werden sie
selbst mit `toktx` (Khronos KTX-Software, Apache-2.0) aus prozedural erzeugten
PNGs gebaut und hier mit Quelle und Erzeugungsschritt aufgeführt.
