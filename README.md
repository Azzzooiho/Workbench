# Workbench

A small web app for the things you make. It runs on your own server at home.

- **See what is left to print.** Add the 3D files of a project. The model starts see-through, and every part you print turns solid.
- **Know what to do next.** Print time, filament and pieces that are left, and one part marked as next.
- **Put loose files together.** Snap a part on by its screw holes, or place it by hand. STEP files already know their places.
- **Keep everything.** Original files stay unchanged, new versions keep the old ones, and finished projects go in the archive.

![A desk lamp on the bench](docs/bench.webp)

## Install

You need a machine with Debian 12 or 13. The [getting started guide](docs/getting-started.md) explains every step.

```bash
curl -fsSL https://raw.githubusercontent.com/azzzooiho/workbench/main/packaging/install.sh | sudo bash
```

At the end it shows an address and a setup code. Later versions install with the **Update now** button in Settings.

## Good to know

- One person uses it, with one password.
- It answers only on your home network and over Tailscale. It refuses visitors from the open internet.
- It reads STL, 3MF and STEP files, also inside a ZIP file. It does not control printers, slice or edit models.
- Speak, write or photograph what you learn, for a project or a part, and find it again. Speech becomes text on your own server, if you turn that on.
- What is not finished or checked yet: [progress](docs/PROGRESS.md).

## More

[Getting started](docs/getting-started.md) · [Changes](CHANGELOG.md) · [Decisions](docs/decisions.md) · [Working on the code](CONTRIBUTING.md)

Workbench is free software under the [AGPL-3.0](LICENSE). It is built with [the work of others](THIRD-PARTY.md).
