# Solana dApp Store listing kit

Everything the [Publisher Portal](https://publish.solanamobile.com) asks for, ready to paste. Checked against the Solana Mobile docs on 29 Oct 2026 ([Submit a New App](https://docs.solanamobile.com/dapp-store/submit-new-app), [Listing Page Guidelines](https://docs.solanamobile.com/dapp-store/listing-page-guidelines), [Publishing CLI](https://docs.solanamobile.com/dapp-store/publishing-cli)). Nothing here has been submitted. Submitting needs a publisher account, KYC, a publisher wallet with a little mainnet SOL, and a release-signed APK, and only Viraj can do those.

## Assets in this folder

| Portal field  | File                  | Requirement                                 | Status                                                                          |
| ------------- | --------------------- | ------------------------------------------- | ------------------------------------------------------------------------------- |
| App icon      | `icon-512.png`        | 512×512, opaque background                  | Done (flattened from `app/assets/icon.png`)                                     |
| Banner | `banner-1200x600.png` | 1200×600 | Historical. Rebuild before publishing. |
| Screenshots | `screenshots/*.jpg` | 4–8, all the same size, 9:16 or 16:9, ≤3 MB | Historical. Replace with current captures. |
| Preview video | none yet              | mp4, ≤30 MB, 1080p recommended              | Optional. The emulator demo clip is 1080×2340 portrait and would need cropping. |

The checked-in banner and screenshots show the retired two-check flow. Keep them for reference only. Use fresh 1080×2340 PNGs for the screens in `SHOTS` and run `python3 docs/dapp-store/make_assets.py <raw screenshot dirs…>`. Publish only the new files.

## Text

- **App name** (max 25): `SnoozePool`
- **Short description** (max 50): `Wake up. Do one activity. Sign once.` (36 characters)
- **Long description:**

> Pick one activity for your alarm. Solve sums, take a walk, scan a code or repeat a pattern.
>
> Want a challenge? Lock 10 test SKR on Solana devnet. When the alarm rings, finish your activity and sign once in your wallet within 10 minutes. Keep your stake and share any missed stakes. If everyone misses, everyone gets a refund. Test SKR has no cash value.
>
> Only a hash of your activity record goes to Solana. Photos and scans stay on your phone. You can withdraw unlocked SKR at any time.
>
> Practice alarms are free and need no wallet.

- **What's new:** `Choose one activity per alarm. For an SKR challenge, sign once to finish. Track the transaction in Solana Explorer.`
- **Category:** Lifestyle, or Productivity if the portal offers no Lifestyle category.

## Portal fields only Viraj can fill

- **Package name:** `com.wakepool.app` (must match the APK exactly and can never change). Decide before minting the App NFT whether to keep the `wakepool` id or rename to `com.snoozepool.app`. Renaming later means a new listing.
- **Website, support email, contact email:** all public HTTPS.
- **Privacy policy:** host [`docs/privacy.md`](../privacy.md) on a public HTTPS page (GitHub Pages works).
- **Terms of service:** not written yet. A short ToS covering "devnet/test token, no guarantees, the stake can be lost by design" is needed before submitting.
- **Publisher wallet:** a fresh wallet used only for publishing. Minting the App NFT and each release costs a little **mainnet** SOL. That's outside this project's devnet-only rule, so it's Viraj's call.

## Release APK checklist

1. **Release signing.** The APKs built on the box are signed with the debug key, and the portal rejects debug builds. Build with EAS (`eas build -p android --profile production`) or a local release keystore, and keep that key forever: every later release must use the same key.
2. **arm64-v8a.** Required. `snoozepool-devnet-arm64.apk` is arm64-only.
3. **Version.** Bump `expo.android.versionCode` on every release (it's 1 today). `version` is the visible name.
4. **Cluster.** The listing build should say clearly whether it runs on devnet. A mainnet build needs the program deployed to mainnet, a production Convex deployment and a production crank key (see [store.md](../store.md)). None of that is done.
5. **Permissions.** Each one is justified in [store.md](../store.md). The camera is new in v1.1: it's used only for the optional wake-up code scan, it records no audio, and nothing it sees is stored or uploaded.

## Publishing later versions (CLI)

```sh
npm install -g @solana-mobile/dapp-store-cli
export DAPP_STORE_API_KEY=…   # Publisher Portal → Settings → API keys
dapp-store --apk-file ./app-release.apk --keypair ./publisher.json --whats-new "…"
```

The old `config.yaml` flow (`dapp-store init/create/publish`) is gone. The CLI now only uploads versions for an app that already exists in the portal.
