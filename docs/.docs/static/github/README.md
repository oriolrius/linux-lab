# Linux Lab — documentation site

A real Linux machine for every student, in a browser tab. This repository holds the
source of the Linux Lab documentation site, published at
**<https://linuxlab.oriolrius.me>**.

- `0.product/`, `0.teaching/`: what Linux Lab does and how to teach with it.
- `1.sdk/`: the SDK of the engine, [unkernel](https://github.com/pithings/unkernel)
  (open source, by Pooya Parsa).
- `2.architecture/`: how Linux Lab is built.
- `.docs/`: the home page, the components, the theme, the diagrams (PlantUML) and the
  static files.

The site is built with [undocs](https://github.com/unjs/undocs) and deployed by GitHub
Actions (`.github/workflows/pages.yml`) on each push to `main`.

```sh
pnpm install
pnpm dev                        # local preview
.docs/static/build.sh           # the static site in .output/public (Node 24)
```

This repository is a published copy of `docs/` in
[oriolrius/linux-lab](https://github.com/oriolrius/linux-lab), the source of Linux Lab: each
publication replaces the content here. Send issues and pull requests there.

## Author

Linux Lab is designed and built by Oriol Rius.

- <https://oriolrius.me>: professional work and contact
- <https://oriolrius.blog>: articles and write-ups
- <https://oriolrius.cat>: personal website

Each file carries its licence in its SPDX header.
