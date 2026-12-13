# Checking the Qt 6.9.3 source archives

Use this alongside the [binary inventory](../README.md) for standalone Home. It compares SDK source file records with the upstream source archives. It does not prove how a binary was built. Keep the reports and source downloads out of Git.

## Reproduce

Start in this directory. Use Python 3.11 or later. Set `sdk` to the matching Qt installation directory, such as `.../6.9.3/macos` or `.../6.9.3/msvc2022_64`. The installation must include the SDK's `sbom` directory. Choose `macos` for the tarballs and `windows` for the ZIPs. The two sets have different line endings.

```sh
platform=macos
out=$(mktemp -d)
base=https://download.qt.io/archive/qt/6.9/6.9.3/submodules
while read -r digest file; do
  case "$platform/$file" in
    macos/*.tar.xz|windows/*.zip) curl --fail --location --proto '=https' "$base/$file" --output "$out/$file" || exit 1 ;;
  esac
done < SHA256SUMS
python3 -B -m unittest discover -s .
python3 compare.py --notices "$platform" "$sdk/sbom" "$out" > "$out/$platform.json"
```

The [archive pins](SHA256SUMS) are the SHA-256 digests from [Qt’s 6.9.3 archive](https://download.qt.io/archive/qt/6.9/6.9.3/submodules/). The checker verifies the compressed bytes first. It compares each listed file using the SHA-1 recorded in the SDK's source SPDX document. It reads regular files without extracting them. It reports archive-only paths separately. `--notices` also gathers source attribution metadata and referenced license text. Some entries provide only a license identifier or a comment.

A completed run exits **3** for open discrepancies and **0** when the checked records agree. An input, parsing or checksum error interrupts the run. Review archive-only files and third-party coverage separately regardless of exit status.

## December 13 comparison

Both local SDKs gave these counts per platform. Both runs exited **3**.

| Module | File matches | Missing Git metadata | Changed files | Archive-only files | SDK revision and archive ID |
| --- | ---: | ---: | --- | ---: | --- |
| qtbase | 21,913 | 401 | .tag | 327 | be09b211 agrees |
| qtdeclarative | 21,356 | 11 | .tag | 32,402 | 9c543276 and tree 557a7173 |
| qtmultimedia | 2,669 | 0 | .tag | 37 | SDK URL lacks a commit, archive 0bbd3bc5 |
| qtsvg | 600 | 10 | .tag | 12 | 84a5bad7 agrees |

The 422 missing paths were 394 .gitignore and 28 .gitattributes files. All 46,538 other records apart from the four .tag files matched. Most qtdeclarative extras were under tests/auto. The SDK package revision and the checksum of the .tag file are separate checks. A matching revision does not erase a file discrepancy.

Each source set included 66 attribution entries under src. All explicit license file references resolved. Fourteen entries did not name a license file. Compare these records with the actual deployed libraries and their dependencies. The presence of an entry in a source archive alone does not mean that component was shipped.

## Git metadata follow-up

Use fresh sparse checkouts alongside the JSON from the first pass. The [second check](verify_git.py) verifies the pinned module commits, applies Git's checkout filters per platform and compares only the remaining Git metadata. Run on a Unix host with Git supporting `--no-lazy-fetch`. Use the same platform, SDK and output directory as above.

```sh
for module in qtbase qtdeclarative qtmultimedia qtsvg; do
  repo="$out/$module"
  git clone --no-checkout --filter=blob:none --depth 1 --branch v6.9.3 \
    "https://github.com/qt/$module.git" "$repo" || exit 1
  git -C "$repo" sparse-checkout set --no-cone .gitattributes .gitignore /.tag || exit 1
  git -C "$repo" read-tree -mu HEAD || exit 1
done
python3 -B verify_git.py "$out/$platform.json" "$sdk/sbom" "$out"
```

Both platforms matched all 422 omitted files. Git preserves LF on three Windows test-server attribute files. The original `.tag` templates also matched for qtbase, qtsvg and qtdeclarative. Together the two checks account for 46,963 of 46,964 source file hashes per SDK. The remaining file is qtmultimedia's `.tag`. Both second checks exited **3** as expected for open review.

The [qtdeclarative template](https://github.com/qt/qtdeclarative/blob/c1640ba76059882e1d2bc978b6904a19333be4a9/.tag) expands to the Git **tree** ID `557a7173`. The corresponding v6.9.3 commit is `c1640ba7`. The same full tree ID appeared in both SDKs' `qml_compile_hash_p.h` and QtQml binaries, as well as the locally packaged Mac framework. This is evidence for the [QML cache version](https://github.com/qt/qtdeclarative/blob/c1640ba76059882e1d2bc978b6904a19333be4a9/cmake/QtDeclarativeSetup.cmake). It cannot establish the complete vendor build inputs.

**Open review.** The qtdeclarative SDK metadata still cites commit `9c543276`. Fetching it from the Qt and GitHub remotes returned “not our ref”. The qtmultimedia SDK has no pinned revision and its tag checksum differs from both the template and exported tag. Review those two revisions, build options, patches, non-Qt dependencies, notices and source access before considering [public distribution](../../../docs/adr/0103-home-desktop-distribution.md#public-release-gates).
