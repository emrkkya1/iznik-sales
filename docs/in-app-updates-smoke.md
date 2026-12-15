# In-app APK update verification

Tested 2026-12-15 against `feat/in-app-updates`.

## Automated verification

- Typecheck and lint passed; 572 unit tests passed, including version/asset policy, network failures, native error presentation, consent, duplicate-action protection, foreground throttling, permission return, deferral, and unsupported-platform behavior.
- The unchanged database integration suite passed all 185 tests against clean local Supabase. No production database was used.
- `:iznik-app-updater:testDebugUnitTest` passed five native policy tests covering canonical metadata, hostile URLs/redirects, malformed metadata, size limits and incomplete/corrupt downloads.
- `:app:assembleDebug -PreactNativeArchitectures=x86_64` passed. The final generated native project is restored to version 1.1.5 / build 10.
- Live public GitHub API selection: installed 1.1.3 selects Osman's actual 1.1.4 APK; installed 1.1.5 offers no downgrade.

## Android tablet smoke

- API 35, x86_64, 2560×1600, density 240; read-only disposable emulator instance. Host graphics were required because this machine's software renderer crashed before app startup.
- Native 1.1.5 / build 10 booted and reported no newer release, without disrupting login.
- To exercise discovery against the real published release, only the ignored/generated Gradle version metadata was temporarily set to 1.1.3 / build 8. The committed app config remained 1.1.5 / build 10 throughout; no fake release endpoint or production bypass was added. Generated metadata was restored afterward, and the final APK rebuilt successfully.
- The startup modal displayed **Yeni sürüm mevcut**, the available version, and **Evet / Sonra**. No download started before consent.
- **Sonra** dismissed the modal. Signing in to local seeded admin and staff accounts showed the brown **Güncelle** action with download icon in each role's header. Both actions reopened the modal and allowed deferral again.
- **Evet** downloaded the real 48,131,744-byte customer APK. It passed size, SHA-256, package, increasing version-code and signing-certificate checks before being rejected by the ABI check: the customer release is arm64-v8a, while the emulator is x86_64. No incompatible installer was launched, and the partial file was removed.
- The initial native error exposed Expo/Java wrapping in the modal; error normalization was added and covered by tests so users receive the meaningful Turkish cause instead.
- The merged manifest contains `REQUEST_INSTALL_PACKAGES` and the private `${applicationId}.updates` FileProvider.

Screenshots and test logs are under `/tmp/opencode/iznik-update-verification/` and `/tmp/opencode/iznik-updates-*` on the test machine. Test UI helpers are outside the repository.

## Remaining device/release verification

- A successful ARM64-device installation, Android's unknown-source permission return, installer cancellation and app-data preservation across a real upgrade still need physical-device/release acceptance. Permission/installer state transitions have mocked hook coverage, not a claimed device installation.
- Existing APKs without this feature need one manual installation first. Publish subsequent stable releases from `osmankamilcil/iznik-sales`, retaining package identity/signing key and increasing both semantic version and Android build code.
- The current release uses Expo's public debug signing key. Do not change it without a separate migration plan for existing installations; private production signing remains separate work.
