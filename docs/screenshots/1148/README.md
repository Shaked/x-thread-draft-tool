# Editing and discovering markers

Each pair uses the same phone or computer width, theme and direction. The mock account has one saved marker. The scan shows two example suggestions from a fixed response. The local API tests exercise saving, overrides, restoring and the scan separately.

| Screen | Before | After |
| --- | --- | --- |
| New marker on a phone | [390 px](before/390-light-en-editor.png) | [390 px](after/390-light-en-editor.png) |
| Hebrew marker on a narrow phone | [320 px](before/320-dark-he-editor.png) | [320 px](after/320-dark-he-editor.png) |
| Marker list on a tablet | [768 px](before/768-light-he-markers.png) | [768 px](after/768-light-he-markers.png) |
| Marker list on a laptop | [1280 px](before/1280-dark-en-markers.png) | [1280 px](after/1280-dark-en-markers.png) |

Compare the same suggestion on [a narrow phone](after/320-dark-he-scan.png), [a phone](after/390-light-en-scan.png) and [a laptop](after/1280-dark-en-scan.png). The [Hebrew note example](../../changelogs/img/20261228-013846-marker-colours.png) uses the local browser and API, with an inline colour picked by the writer.

The after checks covered all four widths in light and dark, in both reading directions. They found no page overflow or actions shorter than 44 px, including with the editor and a suggestion enlarged to 200% text. Black, white and pink samples had minimum measured ratios of 6.64 to 1 for text and 4.01 to 1 for the underline. These are Chromium checks with emulated viewports.
