# Peachy Petting Paradise Patcher

A browser tool to allow you to patch new features into your Tamagotchi Paradise ROMs.

- **Petting minigame**: adds "PET" to the tama care menu of any Paradise edition (Land, Water, Sky, Jade Forest, Tropical, Glacier, Neon Planets). It's a 1:1 port of the petting game from Tamagotchi MyLab - winning gives +10 happiness (same as other minigames). Needs a MyLab dump as a donor. Can be removed again.
- **Golden Peach**: adds the Golden Peach from Tropical / Glacier to Land, Water, Sky and Jade Forest. Needs your own Tropical or Glacier dump as a donor. Ignores Neon Planets as both edit-ee and donor.

Everything runs locally in the page. No ROM, code or artwork from Bandai is in this repository: the patchers hold only original code and tables of addresses, and copy what they need from the donor dump you supply.

Unofficial fan tool, not affiliated with Bandai. Keep a backup of your dump and your save! I have tested this to the best of my ability, but there may be unforeseen edge cases that I didn't plan for. Please open an issue if you have any problems or feedback <3

## Files

| Path | What |
|---|---|
| `index.html` | the built page |
| `index.src.html` | the page source |
| `build.js` | inlines the two patchers and their tables into `index.html` |
| `test.js` | `node test.js <dir with stock dumps> <mylab rom>`: runs the page headless and compares with the command-line patchers |
| `pet/pet.js`, `pet/cli.js` | PET patcher (browser + node). `node pet/cli.js <paradise rom> <mylab rom> <out>`, `--remove <rom> <out>` |
| `pet/petpatch.py`, `pet/petpack.py` | the same patcher in Python, byte-identical output |
| `pet/profiles.json` | per-edition address tables |
| `pet/recipe.json`, `pet/mkrecipe.py` | what to copy from the donor and what to re-aim; `mkrecipe.py` regenerates it (needs capstone, keystone-engine) |
| `peach/gp.js`, `peach/cli.js` | Golden Peach patcher. `node peach/cli.js <target rom> <donor rom> <out>` |
| `peach/helper.s`, `peach/build_helper.py`, `peach/helper.json` | the helper code added to the ROM, and its build |
| `peach/profiles.json` | per-edition address tables |

## Credits

- GMMan, [tama-para-research](https://github.com/GMMan/tama-para-research/): firmware and archive format notes
- mameise, [Paramix Studio](https://mameise.github.io/Paramix-Studio/)
- x43x61x69, [ParaLab](https://x43x61x69.github.io/ParaLab/): the bring-your-own-ROM patching approach

Developed with the assistance of AI, with human oversight and testing.

## Licence

GPL-3.0-or-later. See `LICENSE`.
