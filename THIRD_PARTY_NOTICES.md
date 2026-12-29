# Third-party notices

The game has no runtime dependencies. Code in `src/` was written for this project.

## Fonts (included)

| File | Source | Licence |
| --- | --- | --- |
| `fonts/nbs-kanit-900i.woff2`, `fonts/nbs-kanit-600.woff2` | Kanit, © 2020 The Kanit Project Authors, https://github.com/cadsondemak/kanit | SIL OFL 1.1, see `fonts/OFL-Kanit.txt` |
| `fonts/nbs-display-cn.woff2` | Smiley Sans v2.0.1, © 2022–2024 atelierAnchor, https://github.com/atelier-anchor/smiley-sans | SIL OFL 1.1, see `fonts/OFL-SmileySans.txt` |

All three files are subsets that keep only the characters the game shows. "Smiley" and "得意黑" are Reserved Font Names, so that subset is renamed "NBS Display CN".

## Minesweeper projects studied (no code included)

These were read for ideas about board rules, constraint solving and no-guess generation. No source code or artwork was copied.

| Project | Licence at the time of review |
| --- | --- |
| https://github.com/DavidNHill/JSMinesweeper | MIT |
| https://github.com/aymanbagabas/jsminesweeper | MIT |
| https://github.com/Joeynoh/HTML5-Minesweeper | MIT |
| https://github.com/YYan99/no-guess-minesweeper | No licence file: all rights reserved, idea reference only |
| https://github.com/Pseudoresearcher/no-guess-minesweeper | No licence file: all rights reserved, idea reference only |

## Stage and character projects considered (no code included)

Looked up on GitHub before the four-act stage and the character interface were built. Only the repository pages were checked: no source code was read, copied or bundled.

| Project | Licence | Outcome |
| --- | --- | --- |
| https://github.com/pixijs/pixijs | MIT | Not needed: the stage is plain Canvas 2D |
| https://github.com/guansss/pixi-live2d-display | MIT (Live2D's own Cubism SDK terms apply separately) | Not used: the character is deformed by our own Canvas 2D strip mesh |
| https://github.com/DragonBones/DragonBonesJS | MIT | Not used: the character is deformed by our own Canvas 2D strip mesh |
| https://github.com/EsotericSoftware/spine-runtimes | Spine Runtimes License (needs a Spine licence) | Not used |
| https://github.com/Gregwar/zentris | MIT | Idea reference: a stage that evolves with play |
| https://github.com/michaelybecker/tetris-dreams | No licence file: all rights reserved | Idea reference only |

## Character art

The nine drawings (eight poses of the slime-hoodie girl and her music-note slime pet) were generated for this project with the GPT `image_gen` tool built into Codex. The four animation sheets (`assets/anim_*.webp`) were made from those drawings with Jimeng Seedance 1.0 Fast, then keyed and packed by `tools/build_anim.py`. See `assets/asset-manifest.json` in the source repository. The visual style takes cues from arcade rhythm games; no third-party characters, logos, music or artwork are used.
