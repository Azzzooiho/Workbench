# What the first experiments showed (December 2026)

Done before the plan, in a cloud container, with the owner's real files. Nothing here was tried on the owner's server or phone yet.
The owner's 3D files are not in this repository: it is public, and the design looks like a paid one.

## Position

- The first project is a downloaded design of 262 loose STL files. Nearly all start at their own zero corner, so together they land in one pile.
- Most files are alternatives (sizes, versions, copies in two folders). Only part of them belongs to one build, so choosing what is used comes before placing.
- A 3MF file is no guarantee. The rim file (3 named pieces) stores how the pieces lie on the print plate, not how they fit together. PrusaSlicer 2.7 saved plate positions too.
- A small STEP assembly made for the test (one base, four feet) kept every position when read with `occt-import-js`. Repeated parts came in under one name, so they can be counted. One made-up file only, not an export from a design program.
- Screw holes can be found in the STL files. Lining up screw holes of two parts was tried on five joints:
  - lower arm mount on housing: right at the first guess
  - housing cover on housing: the right position was one of 8 possibilities
  - housing on chassis, bumper on housing, steering mount on chassis: up to 12 possibilities each, right one not confirmed
  - So: let a person pick the holes and flip the part. Do not promise automatic assembly.
- Some files have small mesh defects. The viewer must accept them.

## Weight

- All 262 files: 73.5 MB and 1.47 million triangles. Lighter copies (at most about 0.15 mm off): about 3 MB and 0.35 million triangles, made in about one second.
- Not measured on a real phone.

## Time and filament

- PrusaSlicer 2.7 writes both as plain text in its G-code (`estimated printing time (normal mode)`, `total filament used [g]`). Other slicers: UNVERIFIED.

## Microphone

- Chromium, same page: on `http://<address>` the microphone and the install-as-app support are missing; on a secure address both work.
- Tailscale's documentation describes `tailscale serve`, which gives a private HTTPS address. The machine's name then appears in a public list of certificates.
- Not tried on a real phone.

## Speech to text

Two processor cores, sentences of 8 to 9 seconds spoken by a robotic computer voice (espeak-ng), sherpa-onnx 2.0.4:

| Model | Highest memory | Load + work | English result |
|---|---|---|---|
| Whisper base (int8) | about 430 MB | 2 s | several wrong words, a wrong number |
| Whisper small (int8) | about 1000 MB | 6 to 7 s | all correct |
| Parakeet TDT 0.6b v3 (int8) | about 835 MB | 2.5 to 3 s | all correct |

French and Dutch had many mistakes with every model in this first round, but the computer voice was poor in those languages.

The owner speaks French, so French was repeated with four sentences in a more natural computer voice (Piper):

- Everyday words were nearly all right. Workshop words were not: "servo" became "cerveau", "l'essieu avant" became "les cieux avant", "TPU" and "PLA+" were garbled. All three models made this kind of mistake.
- Parakeet was the best balance: about 0.8 GB for 2.5 to 3 seconds. Whisper small needed about the same memory and 5 to 6 seconds.
- So: keep the recording, make correcting easy, and keep a list of the owner's own words. A real voice in a real workshop is still untested.

Parakeet's weights are licensed CC BY 4.0, which asks for a credit.
The program ends after each note, which gives the memory back.

## The owner's answers (December 2026)

Android phone with Tailscale on phone and server. Notes in French. Bambu Studio / Orca. Server with 16 GB of memory.
For the car: direct drive steering, and the remade rims.
Bambu's sliced files are said to hold time and filament in `Metadata/slice_info.config`: UNVERIFIED until tried with a real file.

## Long recordings (milestone 2)

The same French computer voice, with the prebuilt sherpa-onnx 2.0.4 program and 2 threads:

| Recording | In one go | Memory |
| --- | --- | --- |
| 24 s | 2 s, after loading | 0.95 GB |
| 60 s | 10 s | 1.3 GB |
| 3 min | 30 s | 3.0 GB |

Memory grows with the length, so Workbench cuts a recording at quiet moments into pieces of at most 20 seconds and starts the program once per piece. A note of 24 seconds then took 6 seconds, and one of 60 seconds about 15, measured inside the installed service on Debian 12 and 13 at the same time. Loading can take 20 seconds the first time, when the disk is cold.
