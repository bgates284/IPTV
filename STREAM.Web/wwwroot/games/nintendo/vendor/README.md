The emulators behind the Nintendo, Super Nintendo and All Consoles tiles. `cores` has one `.js` and one gzipped `.wasm` for each, otherwise unmodified; `../systems.js` says which console uses which, and `../engine.js` starts them. Licences are in `licenses`.

Libretro's own web builds of RetroArch 1.22.2 (GPL v3, https://buildbot.libretro.com/stable/1.22.2/emscripten/), started by `nostalgist.js` (Nostalgist 0.23.0, MIT):

| Core | Plays | Licence |
|---|---|---|
| fceumm | NES | GPL v2 |
| snes9x | Super Nintendo | **non-commercial only** |
| gambatte | Game Boy, Game Boy Color | GPL v2 |
| mgba | Game Boy Advance | MPL 2.0 |
| genesis_plus_gx | Genesis, Master System, Game Gear, SG-1000 | **non-commercial only** |
| picodrive | 32X | **non-commercial only** |
| pcsx_rearmed | PlayStation | GPL v2 |
| fbneo | Capcom and Neo Geo arcade, and arcade sets MAME can't start | **non-commercial only** |
| mame2003_plus | arcade | **non-commercial only** |
| mednafen_ngp | Neo Geo Pocket | GPL v2 |
| mednafen_pce_fast | PC Engine (TurboGrafx-16) | GPL v2 |

EmulatorJS 4.2.3's builds of the same RetroArch (GPL v3, https://cdn.emulatorjs.org/4.2.3/data/cores/), for consoles Libretro has no web build for:

| Core | Plays | Licence |
|---|---|---|
| parallel_n64 | Nintendo 64 | GPL v2 |
| desmume2015 | Nintendo DS | GPL v2 |
| ppsspp (and `ppsspp-assets.bin`, a zip of its fonts and tables) | PSP | GPL v2 or later |
| stella2014 | Atari 2600 | GPL v2 |
| crocods | Amstrad CPC | MIT |
| flycast | Dreamcast | GPL v2 |

flycast isn't EmulatorJS's own: it is nasomers' build, v1.0 (https://github.com/nasomers/flycast-wasm, where its source changes are), made to work with EmulatorJS. `../flycast.js` supplies what it lacks to run without a Dreamcast's own start-up program.

`extract7z.js` (7-Zip for the browser) also comes from EmulatorJS. `../arcade.json` has arcade games' titles and the sets they depend on, from the FinalBurn Neo and MAME 2003-Plus lists.

Because of the non-commercial cores, STREAM can't be sold with them inside.

No games or console BIOS files are included. Games are read from the Games folder of your Windows user folder (see `STREAM/RomLibrary.cs`) and never belong in this repository; `.gitignore` keeps them out.
