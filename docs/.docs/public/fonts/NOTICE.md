# VictorMono Nerd Font Mono (the terminals of the home page)

The home page draws its terminals with the font of the lab page's terminals
(`web/src/assets/fonts/`, whose `NOTICE.md` has the source).

- Source: `web/src/assets/fonts/VictorMono-Regular.woff2` and
  `VictorMono-Icons.woff2`: Victor Mono 1.560 by Rune Bjørnerås with the Nerd
  Fonts icons (Nerd Fonts v3.5.1).
- Changed: subset again with fontTools (`pyftsubset`, no layout features,
  WOFF2):
  - `VictorMono-Lab.woff2` (no hinting): Basic Latin, Latin-1, some
    punctuation (U+2013, U+2014, U+2018, U+2019, U+201C, U+201D, U+2026),
    U+2192, box drawing (U+2500-257F), U+2713 and U+2714.
  - `VictorMono-LabIcons.woff2`: the five icons of the shell prompt (U+E0A0,
    U+F00D, U+F07B, U+F2C0, U+F42E).
- Licence: SIL Open Font License 1.1, in `VictorMono-OFL.txt`. Copyright (c)
  2024, Rune Bjørnerås. The Nerd Fonts icons keep their own licences (MIT,
  OFL-1.1, CC-BY-4.0; <https://github.com/ryanoasis/nerd-fonts/blob/master/license-audit.md>).

# Ubuntu and Yanone Kaffeesatz (the oriolrius.me theme)

The site uses the fonts of oriolrius.me (`.docs/components/OriolriusTheme.vue`),
in `oriolrius/`.

- Source: the oriolrius.me site (`public/fonts/` there), the Google Fonts
  WOFF2 files, Latin and Latin Extended subsets only.
- Ubuntu (300, 400, 500, 700, with italics), by Dalton Maag for Canonical.
  Licence: Ubuntu Font Licence 1.0, <https://ubuntu.com/legal/font-licence>.
- Yanone Kaffeesatz (variable, 400 to 700), by Jan Gerner. Licence: SIL Open
  Font License 1.1, <https://openfontlicense.org>.
