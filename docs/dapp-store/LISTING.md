# Solana dApp Store listing kit

Text and assets for the [Publisher Portal](https://publish.solanamobile.com).

## Assets

| Portal field | File | Requirement |
| --- | --- | --- |
| App icon | `icon-512.png` | 512×512 |
| Banner | `banner-1200x600.png` | 1200×600 |
| Screenshots | `screenshots/*.jpg` | 4–8, same size, 9:16 or 16:9, up to 3 MB |
| Preview video | none | Optional, mp4, up to 30 MB |

`make_assets.py` resizes raw screenshots for the listing.

## Text

- **App name:** `SnoozePool`
- **Short description:** `Wake up. Do one activity. Sign once.`
- **Long description:**

> Pick one activity for your alarm. Solve sums, take a walk, scan a code or repeat a pattern.
>
> Want a challenge? Lock 10 test SKR on Solana devnet. When the alarm rings, finish your activity and sign once in your wallet within 10 minutes. Keep your stake and share any missed stakes. If everyone misses, everyone gets a refund. Test SKR has no cash value.
>
> Only a hash of your activity record goes to Solana. Photos and scans stay on your phone. You can withdraw unlocked SKR at any time.
>
> Practice alarms are free and need no wallet.

- **Category:** Lifestyle

## Other fields

- Package: `com.wakepool.app`
- Website, support email and contact email
- Privacy policy: [../privacy.md](../privacy.md), hosted on a public HTTPS page
- A release-signed, arm64 APK

## Publishing new versions

```sh
npm install -g @solana-mobile/dapp-store-cli
dapp-store --apk-file ./app-release.apk --keypair ./publisher.json --whats-new "…"
```
