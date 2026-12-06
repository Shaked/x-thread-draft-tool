# The sign-in page fits one phone screen

- On an iPhone you now see the logo, a short line about the product and both sign-in buttons without scrolling. The buttons carry the GitHub and X marks.
- The card, the long text and the "No sign-up required" box are gone.

Area: Design
Screens: / signed out
Link: https://github.com/Shaked/x-thread-draft-tool/pull/868

## Technical details

- New `Hero`, `BrandMark`, `Button brand` and `Page width="form"`; tokens `--color-brand-mark` and `--color-brand-mark-on-accent`. The PR 860 `reserve` slot is kept.
- Pictures: [390 x 664 light](./img/20261206-190000-sign-in-390x664-light.png), [dark](./img/20261206-190000-sign-in-390x664-dark.png), [Hebrew](./img/20261206-190000-sign-in-390x664-he-rtl.png), [375 x 548](./img/20261206-190000-sign-in-375x548-light.png), [1280 x 800](./img/20261206-190000-sign-in-1280x800-light.png).
