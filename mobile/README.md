# niviGate Mobile (Android & iOS — Expo React Native)

Pure native cross-platform mobile client for **niviGate · VIT-AP** using **Deep Teal (`#0D9488` / `#0F766E`) + Midnight Slate (`#0F172A`)**.

## Features Included

- **5 Daily-App Tabs:** `Ride`, `Pool`, `Pulse`, `Assist` (Multilingual AI Bot), `ID` (Verification & Offline Maps).
- **Offline Maps & Low-Signal Resilience:** Download VIT-AP corridor packs (`Download Pack` in `ID` tab) while online. Routes render smoothly via `OfflineRouteMap` (`react-native-svg`) even in airplane mode / Inavolu–Thullur dead zones. Active **Start PIN** is cached offline, and Support messages queue automatically until connectivity returns (`NetInfo`).
- **Multilingual AI Support Bot (`Assist` tab):** Responds in **English**, **Telugu (`తెలుగు`)**, and **Hindi (`हिन्दी`)** with instant **CRITICAL SOS** ticket escalation.
- **High-Integrity API Client (`src/services/api.ts`):** Automatic `Idempotency-Key` header on every `POST`, bounded timeout, and exponential backoff retries on `502/503/504`.
- **3-Hour Live Face Check (`expo-camera`):** Integrated camera permission flow ready for pairing with a 3D passive liveness SDK before public rollout.
- **Train & Flight Group-Up + Luggage Tiers:** Zero-scraping manual matching (`12727`, `6E-7121`) and capacity enforcement (`BACKPACK_ONLY`, `CABIN_BAG`, `TROLLEY_2`).

## Run Locally

```bash
cd /home/antigravity/nivigate-mobile
npm install
npm run typecheck   # Verify strict TypeScript
npx expo start      # Scan QR in Expo Go (Android / iOS)
```

> **Backend URL:** Android emulator defaults to `http://10.0.2.2:3000`, iOS simulator to `http://localhost:3000`. On physical phones, open the **ID → Cloud / Backend Endpoint** card and enter your machine's LAN IP or deployed HTTPS Cloud Run URL (or set `EXPO_PUBLIC_API_URL`).

## Build Installable Android APK / AAB & iOS IPA

```bash
npm i -g eas-cli
eas build --platform android --profile preview   # Internal APK
eas build --platform android --profile production # Play Store AAB
eas build --platform ios --profile production     # App Store IPA (uses EAS macOS cloud builders)
```

> For native vector-tile offline packs in production custom dev clients, add `@maplibre/maplibre-react-native` with `expo-dev-client`.
