# Home Remote

An Android app (8.0 or later) for the speakers, Chromecasts and lights on your Wi-Fi, without the Google Home app. It talks to the devices directly: no account or cloud, except for lights you choose to add through Google Home. What it remembers (names, a Hue key, the last link) stays on the phone.

## What it controls

- **Google Home / Nest speakers, Chromecasts and speaker groups:** what's playing, play, pause, previous, next, position, volume, mute, stop, and playing a web address (radio stream, song or video). Which of these work depends on the app that is playing.
- **Lights:** on/off, brightness, white warmth and colour, all on / all off. Found by themselves:

| Brand | What it needs |
| --- | --- |
| Philips Hue | A bridge; press its button once to pair |
| WiZ | "Allow local communication" on in the WiZ app. Newer firmware may only obey signed commands, which aren't supported |
| LIFX | Nothing |
| TP-Link Kasa | Nothing for older firmware. Tapo, and Kasa on newer firmware, don't work |
| Govee | "LAN Control" on in the Govee app, for models that have it |
| Anything in Google Home, such as GE / C by GE "Made for Google" bulbs | Tap Connect Google Home and share your home. Needs the internet, and the app registered with Google (below) |
| GE / C by GE, directly over Bluetooth | Set up in the app, by signing in once to the GE Cync account the bulbs are in, or by resetting them and pairing them with this app (which takes them out of Google Home). Works within Bluetooth range |

GE support is written from the known Telink mesh protocol and hasn't been checked against a real bulb yet. The code is in `mesh`; the bulbs' keys stay on the phone.

The magnifying glass lists the smart devices that announce themselves, to help work out what an unsupported light is.

It can't talk to the Google Assistant, run Google Home routines, or set up new devices.

## Build

Google's Home APIs SDK isn't on a public Maven server and isn't in this repository. Download `home.android.sdk_1_12_0.zip` from [Google](https://developers.home.google.com/apis/android/sdk) and unzip it into `google-home-sdk`, so that there is a `google-home-sdk/com` folder.

Google recognises the app by its package name (`app.homeremote`) and the SHA-1 of the key it is signed with. Both go into an Android OAuth client in a Google Cloud project, with the home's owner as a test user. Build with another key and that needs registering too.

Needs JDK 17 or later and the Android SDK (`ANDROID_HOME`, platform 35), or open this folder in Android Studio.

    ./gradlew assembleRelease      # app/build/outputs/apk/release/app-release.apk
    ./gradlew testDebugUnitTest    # also draws the screens into app/build/screens

The APK is signed with the building machine's debug key (`~/.android/debug.keystore`). Android only installs an update over a copy signed with the same key; otherwise uninstall first.

## Tests

Packets are compared with ones made by PyChromecast, lifxlan and python-kasa. The Cast client runs against a stand-in device over TLS, and WiZ against a stand-in bulb.
