# The Food Spot

Hjemmeside for **The Food Spot** – afghansk mad & streetfood i Kolding.

## Indhold

- `index.html` – hele hjemmesiden (menu, kurv, lykkehjul, om os, åbningstider)
- `img/logo2.png` – logo
- `vercel.json` – opsætning til Vercel

## Deploy på Vercel

1. Log ind på [vercel.com](https://vercel.com) med GitHub.
2. Klik **Add New → Project** og vælg repoet `the-food-spot`.
3. Framework Preset: **Other**. Build Command og Output Directory skal være tomme.
4. Klik **Deploy**.

Hver gang der pushes til `main`, opdaterer Vercel siden automatisk.

## Mangler før lancering

- Ordrer gemmes kun i kundens browser (localStorage) – skal kobles til en database (fx Firebase/Supabase), så restauranten modtager dem.
- Lykkehjulet: max 10 gevinster pr. 24 timer for alle besøgende kræver en server/database.
- Telefonnummer, adresse og åbningstider skal bekræftes.
- Flere priser skal bekræftes.
