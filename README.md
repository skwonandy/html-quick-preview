# Html Quick Preview

[![VS Code Marketplace](https://img.shields.io/visual-studio-marketplace/v/skwonandy.html-quick-preview?label=VS%20Code%20Marketplace&color=blue)](https://marketplace.visualstudio.com/items?itemName=skwonandy.html-quick-preview)
[![Open VSX Registry](https://img.shields.io/open-vsx/v/skwonandy/html-quick-preview?label=Open%20VSX&color=purple)](https://open-vsx.org/extension/skwonandy/html-quick-preview)

Preview HTML files in an editor tab. Like the Markdown preview, links in the page work: follow them to other HTML pages and to any file in your workspace.

Repository: [skwonandy/html-quick-preview](https://github.com/skwonandy/html-quick-preview)

## Installation

### VS Code
Install from the [VS Code Marketplace](https://marketplace.visualstudio.com/items?itemName=skwonandy.html-quick-preview)

### Cursor / Open VSX
Install from the [Open VSX Registry](https://open-vsx.org/extension/skwonandy/html-quick-preview) for Cursor and other VS Code-compatible editors

## Usage

| Action | Result |
| --- | --- |
| Preview button in the editor title bar of an HTML file / `Ctrl+K V` | Open the preview to the side |
| `Ctrl+Shift+V` | Open the preview in the same column |
| Right-click an `.html` file in the Explorer → "Open HTML Preview" | Open the preview in the same column |
| "Show Source" button in the preview's title bar | Open the file of the page currently shown |

The bar at the top of the preview has back, forward (`Alt+Left` / `Alt+Right`) and reload buttons.

**Open from the Explorer**

![Right-click an HTML file and choose Open HTML Preview](images/context-menu.png)

## Links

| Link target | Opens in |
| --- | --- |
| `.html` / `.htm`, directories | The preview itself; `target="_blank"` opens a new preview tab |
| Other files (`.md`, `.ts`, images, …) | An editor tab; `#L10`, `#L10-L20` and `#L10,5` select lines |
| `https://`, `mailto:`, … | The default browser |
| Missing files | A warning |

Relative paths are resolved from the HTML file; paths starting with `/` from the preview root (the workspace folder unless `htmlQuickPreview.root` is set).

## Updates

The preview reloads when a file is saved (or changed by another tool), keeping the scroll position. Unsaved edits are not shown.

## Settings

`htmlQuickPreview.root` - Folder that paths starting with `/` are resolved from, relative to the workspace folder or absolute. Use it when your site lives in a subfolder (Example: `"htmlQuickPreview.root": "lp/dist"`). It applies only to HTML files inside that folder; leave it empty to use the workspace folder.

## Notes

- The preview is served by a small local HTTP server on `127.0.0.1` (a random port), so relative paths, CSS, JavaScript and images load just as in a browser.
- Only files inside the preview root are served.
- A small script is inserted before `</body>` of HTML pages to handle links and reloads. Your files are not modified.
