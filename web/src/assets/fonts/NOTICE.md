# VictorMono Nerd Font Mono (the terminals' font)

- Source: Nerd Fonts v3.5.1, `VictorMono.tar.xz`
  (<https://github.com/ryanoasis/nerd-fonts/releases/tag/v3.5.1>, sha256
  `c6c52657921835862314b7edbbccf5695146c1e6c5d3507c3deab88e555215ed`), the
  files `VictorMonoNerdFontMono-{Regular,Bold,Italic,BoldItalic}.ttf`:
  Victor Mono 1.560 by Rune Bjørnerås with the Nerd Fonts icons.
- Changed: subset with fontTools (`pyftsubset`, all layout features kept)
  and saved as WOFF2:
  - `VictorMono-{Regular,Bold,Italic,BoldItalic}.woff2`: the text. Latin,
    Latin Extended, Greek, Cyrillic, general punctuation, currency,
    letterlike symbols, arrows, maths and technical symbols, enclosed
    alphanumerics, box drawing, blocks, geometric shapes, miscellaneous
    symbols, dingbats, Braille and U+FFFD.
  - `VictorMono-Icons.woff2` (from Regular): the Powerline symbols
    (U+E0A0-E0D7), Font Awesome (U+ED00-F2FF) and Octicons (U+F400-F533),
    which prompts use most.
  - `VictorMono-IconsMore.woff2` (from Regular): the rest of the Private
    Use Area (U+E000-F8FF) that Nerd Fonts fills. The Material Design icons
    of plane 15 are left out.
  The CSS (`style.css`) gives each file a `unicode-range`, so a browser
  loads a file only when the terminal shows one of its characters.
- Licence: SIL Open Font License 1.1, in `VictorMono-OFL.txt`. Copyright (c)
  2024, Rune Bjørnerås. The Nerd Fonts icons keep their own licences (MIT,
  OFL-1.1, CC-BY-4.0; <https://github.com/ryanoasis/nerd-fonts/blob/master/license-audit.md>).
