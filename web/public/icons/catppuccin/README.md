# Catppuccin file icons

This directory contains a selected subset of [Catppuccin Icons for VSCode](https://github.com/catppuccin/vscode-icons), version `v1.26.0` (`b6915da9f6889b683a110aa747de96c2820a537d`).

[FileIcons.tsx](../../../components/FileIcons.tsx) selects `latte/` for light themes and `mocha/` for dark themes. In browsers that support CSS masks, [the stylesheet](../../../app/globals.css) colors the icons with `var(--text-dim)`. Other browsers display the original SVG colors.

The copied assets are licensed under the MIT License. See [LICENSE](./LICENSE).
