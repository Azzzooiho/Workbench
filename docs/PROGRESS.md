# Progress

## Milestone 1: the bench (merged)

Projects, archive, 3D files, states, placing, versions, what is left, download, backup and restore, installer.

Not checked yet:

- On a real phone, and speed with many parts there.
- Print time and filament from a real Bambu Studio or OrcaSlicer file. The 3MF part is marked `UNVERIFIED` in `web/src/model/sliced.ts`.
- STEP files exported from a design program. Only made-up ones were read.

## Milestone 2: the memory (merged)

Voice notes, typed notes, photos, search, own words, and speech to text on your own server. `sudo workbench secure-address` makes the https address that phones need for the microphone.

Not checked yet:

- Recording on a real phone, and French spoken by a real person. Only a computer voice was tested.
- `secure-address` with a real Tailscale. It was tested with a stand-in and is marked `UNVERIFIED` in `cmd/workbench/address.go`.
- Recordings made by a phone's own recorder app.

## Milestone 3: finish (ready to try)

An **Update now** button that goes back by itself when an update fails, a mark in the menu when a new version is ready, and what is new in it.

Not checked yet:

- An update from one published version to the next. Versions up to 0.2.0 have no button, so the first real one is the update after 0.3.0.
- What your notes ask for: that needs your notes.
