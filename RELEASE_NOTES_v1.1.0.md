# Struct Mobile v1.1.0 — Release Notes

**Release:** v1.1.0
**Range:** `HEAD` (24 commits)
**Generated:** 2026-12-25T04:09:54.547Z

This file is generated from Git history and changed-file metadata. Run `npm run release:notes -- <version>` to regenerate it.

## Added

- Changes to some ui and agent tooling loop issues (`0bf8d5c`)
- Addition and changes : Added padding around the top, bottom, left, and right for a safe margin of space so nothing is overlapping / Added more tools and o auth connections with presets already in with just credentials misisng for ux/overral ui has been changed in regards to the settingspanel (`dcad261`)
- Changes and addition to the org name listing (`6ce9a42`)
- Added : Ctxcompaction after limits get reached to conserve request limits and token usage (`f049a57`)
- Addition and optimization : Agent tools optimized for phones (`aaecd43`)
- Add MIT License to the project (`cc6a08c`)
- Addition : added function to the review buttons (`a4c3c94`)
- Changes and additions : i hate writing commit messages. just figure it out (`be302b3`)
- Changes and Addition : Few ui revisions, Markdown replies ui spacing and width compacted depending on the screen size of the device, more agent tools (`f78ae79`)
- ADdition  : UI migration (`2636f83`)
- Addition : UI migration (`2bbfde5`)
- Addition : UI MIgrations (`7bbc530`)

## Improvements

- Changes : Rewrites of some backend ts files from ts to rust/ 2. UI revisions on the menu bar and the profile ui itself (`0489611`)
- UI changes (`0be1415`)
- Migration : UI migration into the mobile version from the desktop v (`d5e6560`)

## Fixes

- Addition and Changes : Added New chat button inside the mainchat window itself so not much navigation is needd here/Agent token reply fetch was also broken and would reply as failed to fetch. this has been fixed (`ed55a1c`)
- Changes : Screen height narrowed down to keep the contents from overlapping with the propietary indicators like the battery or time indicators all the way at the top. 2. Microphone permissions before this wouldnt have any effect but now that has been fixed. 3. APi fetch errors also debugged (`02d1d75`)
- Update SECURITY.md by removing supported versions (`0239121`)

## Other changes

- Same changes in the entire codebase (`7dfeb7e`)
- Org renaming (`1a84817`)
- too lazy to write a meaningful commit message (`8573aac`)
- Create CODE_OF_CONDUCT.md (`cea7661`)
- Changes : Performance bottlenecks removed (`15e3675`)
- INITIAL COMMIT (`6730399`)

## Changed files

- `scripts/android-build.ps1`
- `src-tauri/Cargo.toml`
- `src-tauri/gen/android/app/build.gradle.kts`

## Diff summary

```text
scripts/android-build.ps1                  | 38 ++++++++++++++++++++++++------
 src-tauri/Cargo.toml                       |  4 ++++
 src-tauri/gen/android/app/build.gradle.kts |  6 -----
 3 files changed, 35 insertions(+), 13 deletions(-)
```

## Uncommitted changes in this build

These files are edited in the working tree, so they are part of the bundled
binaries even though they are outside the commit range above. Commit them
before tagging the release so the tag matches the shipped build:

- `M` `scripts/android-build.ps1`
- `M` `src-tauri/Cargo.toml`
- `M` `src-tauri/gen/android/app/build.gradle.kts`
- `??` `StructMobile-release-unsigned.apk`
- `??` `StructMobile-release.apk`
- `??` `scripts/android-build.bat`
- `??` `scripts/android-build.sh`

Tracked working-tree diff:

```text
scripts/android-build.ps1                  | 38 ++++++++++++++++++++++++------
 src-tauri/Cargo.toml                       |  4 ++++
 src-tauri/gen/android/app/build.gradle.kts |  6 -----
 3 files changed, 35 insertions(+), 13 deletions(-)
```

