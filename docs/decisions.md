# Decisions

Short reasons for the larger choices. Measurements are in [experiments](experiments.md).

- **Go, SQLite and React.** The same building blocks as Hearthkeep, so one person can maintain both. One program file, no database server.
- **3D files are read in the browser.** The server stays small and never opens a file that someone made elsewhere. The browser sends the original unchanged, plus a light copy to look at. The server checks the light copy.
- **STEP files are read in a worker of their own.** That library makes small functions while it runs, which the rest of the page may not do. Only this worker gets permission.
- **Placing by screw holes.** Loose STL files hardly ever store their place, and guessing it failed too often. Round holes can be found reliably, so the owner picks two and the program does the exact part.
- **A pile or a finished design?** Loose files keep their positions only when they hardly overlap and do not all start at the same point. When Workbench guesses wrong, one button uses the positions in the files.
- **Counted pieces.** A part has a quantity and counts how many are printing, printed and fitted. That covers "2 of 4 printed" without copies.
- **One password.** One person uses it. There are no roles, invitations or second step. After five wrong tries it slows down.
- **Only home and Tailscale addresses.** The program itself refuses all others, also when a router sends them.
- **Signed releases.** The installer refuses a download that is unsigned, changed, older than what is installed, or signed for another version. There is room for two keys.
- **Estimates.** Print time and filament without a sliced file come from the volume alone. They are always called an estimate.

## Speech to text is a separate program

It uses about 1 GB of memory. As a program of its own it gives everything back after each note, and if memory runs out it is ended before anything else. It is part of the signed package. The voice model is too large for that, so the server downloads it once, and Workbench accepts only the exact files that were tested.

## A note is kept on the phone until the server has it

A recording is written away every three seconds while it runs. Sending the same note twice does not save it twice.

## The browser prepares the sound

It can already read every recording it can play, so the server needs no sound library. If a browser cannot read a recording, the note is saved without its text.

## A small helper does the update

The web part has no administrator rights and does not get any. It can only write a version number in a file. A separate service with administrator rights then does one fixed job: it downloads that version from the project's releases itself, checks the signature and that it is newer, and installs it. Someone who takes over the web part can at worst install a newer genuine version.

Before it changes anything, the helper downloads the present version again and copies the database. If the new version does not answer within a minute and a half, or crashes three times, both go back. If the power goes in the middle, the same happens at the next start. Files of parts and notes are not copied, because a version only ever adds files.
