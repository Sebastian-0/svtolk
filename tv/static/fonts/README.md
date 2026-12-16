# Fonts

- `VT323-Regular.ttf`: the SVTolk look's Latin pixel font. SIL Open Font License, see `OFL.txt`.
- `unifont-zh-hans.woff2`: GNU Unifont 16.0.04, cut down to the 6,763 characters of the GB2312
  simplified Chinese set plus CJK and full-width punctuation. Both looks use it for Chinese.
  Dual-licensed under the SIL Open Font License 1.1 and the GPL with the font embedding
  exception, see `Unifont-LICENSE.txt`.

- `unifont-cyrillic.woff2`: GNU Unifont 13.0.06's Cyrillic block (U+0400–04FF), for Ukrainian in
  the SVTolk look. Taken from the `@fontsource/unifont` npm package, same licenses as above.

Characters outside the cut-down sets fall back to the TV's own fonts. To rebuild it, with
`gb2312.txt` holding those characters:

    pyftsubset unifont-16.0.04.otf --text-file=gb2312.txt --flavor=woff2 \
        --output-file=unifont-zh-hans.woff2
