# Changelog

## 0.7.0 - 2026-12-30

Prints are more complete, and you get a message when something could not be included.

### New

- Print a PDF from your vault, every page, without opening it first.
- Embedded PDF pages such as `![[File.pdf#page=2]]` are now printed.
- New desktop command **Print: Current note from your browser**. Use it when the normal print window fails or nothing reaches your printer.
- Added troubleshooting help to the README.

### Nothing missing from your prints

- Tables from Bases and Dataview, and other plugin content, finish loading before the print window opens. They could come out empty before.
- Embedded Bases print all their rows.
- Long embedded notes are no longer cut off.
- A message tells you when an image, note or other content could not be printed.

### Better looking

- Embedded notes now use the same font, size and color as the rest of the page.
- Bases tables show link names instead of `[[Note]]`, and empty cells stay blank instead of showing `null`.
- Long tables start right below their heading instead of on a new page.
- The title is no longer printed twice when a note already starts with it.

### iPhone, iPad and Android

- Fixed missing print styles and failed PDFs for longer notes on iPhone and iPad.
- Notes with formulas no longer make the iPhone and iPad PDF fail.
- Notes with many images keep all of them in the iPhone and iPad PDF.
- Images from websites are now included in the iPhone and iPad PDF.
- PDF files open directly in the share sheet or your default Android app.

### More reliable

- Pressing print twice no longer starts two prints.
- Content that never finishes loading no longer blocks printing.
- Values in password and hidden form fields are left out of prints.
- Folders with many notes can take slightly longer, because the plugin now waits for their content.
