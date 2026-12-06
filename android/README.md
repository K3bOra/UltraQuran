# Ultra Quran — Android app

A thin Android shell around the web app (`https://k3bora.github.io/UltraQuran/`) that adds what a browser cannot do:

- **Adhan with the app closed and the screen locked.** The default sound is the opening takbir from Sheikh Mahmoud Ali Al-Banna's recorded adhan. Choose another sheikh for the short adhan, or select the full adhan with its own choice of muezzin for Fajr. The page sends 30 days of prayer times and the full recording URLs to `window.UltraQuranNative.schedulePrayers()`. The app sets alarm-clock alarms (`AdhanScheduler`), caches full recordings (`AdhanCache`) and plays the selected sound through a foreground service (`AdhanService`) with a stop button. Alarms are restored after reboot or a time change (`BootReceiver`).
- **Background playback notification** with previous / play-pause / next / close (`PlaybackService`), which also keeps the app alive while a recitation or radio plays.
- **Optional prayer and reading reminders.** Prayer Times → Reminders lets users set an alert five minutes before each adhan and enter each mosque's iqama delay in minutes after adhan. Both use the saved 30-day prayer plan and work independently of adhan audio. Reading reminders rotate through bundled adhkar, hadith and verses within the chosen hours at approximately 30-, 60- or 120-minute intervals. Notifications use separate Android channels and are scheduled on-device.
- Full-screen video, GPS for prayer times, external links in the browser, back button.

No third-party libraries; plain Java against the Android SDK.

The Android APK and website use the same short adhan recordings in [docs/adhan](../docs/adhan). Each clip preserves the opening takbir from the named sheikh's adhan. [Recording sources and clip timings](../docs/adhan/sources.json)

## Build

```
export ANDROID_HOME=/path/to/android-sdk
export UQ_KEYSTORE=/path/to/ultraquran-release.jks UQ_KEYSTORE_PASSWORD=...
gradle assembleRelease          # Gradle 8.9+; output: app/build/outputs/apk/release/app-release.apk
```

The GitHub workflow `.github/workflows/android.yml` builds the same APK when the repository secrets `UQ_KEYSTORE_B64` (base64 of the keystore) and `UQ_KEYSTORE_PASSWORD` are set. Keep the keystore private: every update must be signed with the same key or phones will refuse to install it over the old version.

Bump `versionCode` / `versionName` in `app/build.gradle` and `BuildConfigLite.VERSION` for each release.
