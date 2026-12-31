# Home Remote

An Android app (8.0 or later) for the speakers, Chromecasts and lights on your Wi-Fi, without the Google Home app. It talks to the devices directly: no Google account, cloud or Google services. What it remembers (names, a Hue key, the last link) stays on the phone.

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
| GE / C by GE (Bluetooth) | Set up in the app, by signing in once to the GE Cync account the bulbs are in, or by resetting them and pairing them with this app (which takes them out of Google Home). Works within Bluetooth range |

GE support is written from the known Telink mesh protocol and hasn't been checked against a real bulb yet. The code is in `mesh`; the bulbs' keys stay on the phone.

The magnifying glass lists the smart devices that announce themselves, to help work out what an unsupported light is.

It can't talk to the Google Assistant, run Google Home routines, or set up new devices.

## Build

Needs JDK 17 or later and the Android SDK (`ANDROID_HOME`, platform 35), or open this folder in Android Studio.

    ./gradlew assembleRelease      # app/build/outputs/apk/release/app-release.apk
    ./gradlew testDebugUnitTest    # also draws the screens into app/build/screens

The APK is signed with the building machine's debug key (`~/.android/debug.keystore`). Android only installs an update over a copy signed with the same key; otherwise uninstall first.

## Tests

Packets are compared with ones made by PyChromecast, lifxlan and python-kasa. The Cast client runs against a stand-in device over TLS, and WiZ against a stand-in bulb.
