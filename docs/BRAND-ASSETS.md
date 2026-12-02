# VirgoScorpio Hub Brand Assets

This guide records the VirgoScorpio Hub logo files supplied for this repository and how they should be referenced. The logo artwork is separate from the software license; see [`TRADEMARKS.md`](../TRADEMARKS.md), [`COPYRIGHT`](../COPYRIGHT), and [`NOTICE.md`](../NOTICE.md).

## Canonical assets

| Asset | Repository path | Format | Notes |
|---|---|---|---|
| Vector source | [`assets/brand/virgoscorpio-hub-logo.svg`](../assets/brand/virgoscorpio-hub-logo.svg) | SVG, 1024 × 1024 viewBox | Supplied vector file copied without changing its paths or artwork. |
| Transparent raster | [`assets/brand/virgoscorpio-hub-logo.png`](../assets/brand/virgoscorpio-hub-logo.png) | PNG, 1024 × 1024 RGBA | Supplied PNG, losslessly optimized; decoded RGBA pixels are identical to the upload. |
| Light-background README preview | [`assets/brand/virgoscorpio-hub-logo-on-white.png`](../assets/brand/virgoscorpio-hub-logo-on-white.png) | PNG, 1024 × 1024 RGB | Convenience derivative created by compositing the transparent black artwork over white; the source silhouette is unchanged. |

The supplied vector and transparent raster use black artwork with transparency. They are intended for light backgrounds. The white-background preview is used in repository Markdown so the mark remains legible in GitHub light and dark themes. Do not assume the transparent black mark will be visible on dark backgrounds.

## Usage

- Prefer the SVG for scalable documentation and web placements where the rendering surface is light.
- Use the transparent PNG when a raster image is needed and the display background is sufficiently light.
- Use the white-background PNG for Markdown/readme contexts where the viewer's theme can change the page background.
- Preserve the original silhouette, proportions, and black artwork. Do not recolor, stretch, skew, crop, add effects, or alter the vector paths or transparent raster pixels without an approved brand change. The white-background preview is a presentation derivative only.
- Provide the alternative text **“VirgoScorpio Hub logo”** when the image conveys the project identity. For a purely decorative repetition adjacent to an equivalent heading, use empty alt text where appropriate.
- Keep the logo legible and give it adequate clear space. Do not place it over busy imagery or a background that removes contrast.
- Do not use the logo, project name, or Golden Obsidian LLC identity to imply that a fork, modified distribution, third-party service, or product is official, sponsored, endorsed, or supported without written authorization.

## Attribution and rights

The repository references these logo assets as project branding supplied for VirgoScorpio Hub. This documentation does not assert that a trademark or service mark is registered, and it does not make a legal determination of ownership beyond the notices recorded by Golden Obsidian LLC and any applicable file-specific rights.

The project software is intended to be licensed under GPL-2.0-or-later, subject to file-specific and third-party notices. That software license does not, by itself, grant permission to use the VirgoScorpio Hub name, Golden Obsidian LLC name, logos, crest, or other brand artwork. Refer to [`TRADEMARKS.md`](../TRADEMARKS.md) before redistributing or branding a modified version.

## Asset integrity

These SHA-256 hashes identify the prepared repository files. They are integrity references, not trademark registration numbers or proof of legal title.

| Asset | SHA-256 |
|---|---|
| `virgoscorpio-hub-logo.svg` | `c87d8c5b2b8639a3bc2cab15bea29e20ae3d1c0ac8609ad482f81f08cebc6a53` |
| `virgoscorpio-hub-logo.png` | `f2fb0d51f53b03cd01c3d43afaa1f8699e4ec37b266beb759d42d7b14679d80e` |
| `virgoscorpio-hub-logo-on-white.png` | `63f19884b3548a78c4a9e3ce1854c1ad4d52e4c4760e15cdaf7a9dad6dd916b1` |

The supplied PNG was 107,838 bytes. The transparent repository PNG is 59,111 bytes (approximately 45.2% smaller) and remains pixel-identical after decoding. The white-background preview is a separate PNG derivative for display consistency; it does not replace either supplied file. The SVG was copied byte-for-byte.
