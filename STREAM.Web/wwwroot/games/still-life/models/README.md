# Still Life characters and motions (Mixamo)

Still Life loads its people from this folder. Every file is optional. A missing character is drawn as a
simple stand-in figure, and a missing motion falls back to the run or idle motion, so the game always works.

Get the files from [mixamo.com](https://www.mixamo.com) (free with an Adobe account) and save them here
under exactly these names.

## Characters

Choose a character, click **Download** and pick **Format: FBX Binary (.fbx)** and **Pose: T-pose**.

| File | What it is |
| --- | --- |
| `player.fbx` | You |
| `enemy.fbx` | The figures you fight. Use a different character from yours. |

The coloured ring under each character shows the sides: your theme colour for you, pink for the enemies.

## Motions

Select one of the characters, search for each motion and click **Download**. Use **Format: FBX Binary**,
**Skin: Without Skin** and **Frames per second: 30**. Tick **In Place** whenever it is offered. Use the
**Mirror** option if you want a particular direction. You only need one strafe: the game mirrors it to make the other side.

| File | Search Mixamo for | Used when |
| --- | --- | --- |
| `idle.fbx` | Pistol Idle | Standing still |
| `run.fbx` | Pistol Run | Moving forward |
| `run-back.fbx` | Pistol Run Backward | Moving backward while aiming forward |
| `strafe-left.fbx` | Pistol Strafe, or Strafe | Moving left (mirrored for right if `strafe-right.fbx` is missing) |
| `strafe-right.fbx` | (optional) | Moving right |
| `shoot.fbx` | Shooting (pistol) | Firing |
| `throw.fbx` | Throw | Throwing your gun |
| `punch.fbx` | Punching | Punching with empty hands |
| `rush.fbx` | Fast Run | Unarmed enemies charging at you |
| `stunned.fbx` | Stunned, or Dizzy | Hit by a thrown gun or a punch |
| `death.fbx` | Dying, or Falling Back Death | Shot down |

## After adding files

- **Web app:** refresh the page.
- **Desktop app:** the files go into `STREAM.exe` when it is built, so rebuild (or republish) it.

If the gun doesn't sit in a character's hand, adjust `GRIP` near the top of `../game.js`.
