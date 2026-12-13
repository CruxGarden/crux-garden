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

| Module | File matches | Missing Git metadata | Changed files | Archive-only files | SDK revision vs archive tag |
| --- | ---: | ---: | --- | ---: | --- |
| qtbase | 21,913 | 401 | .tag | 327 | be09b211 agrees |
| qtdeclarative | 21,356 | 11 | .tag | 32,402 | 9c543276 vs 557a7173 |
| qtmultimedia | 2,669 | 0 | .tag | 37 | SDK URL lacks a commit, archive 0bbd3bc5 |
| qtsvg | 600 | 10 | .tag | 12 | 84a5bad7 agrees |

The 422 missing paths were 394 .gitignore and 28 .gitattributes files. All 46,538 other records apart from the four .tag files matched. Most qtdeclarative extras were under tests/auto. The SDK package revision and the checksum of the .tag file are separate checks. A matching revision does not erase a file discrepancy.

Each source set included 66 attribution entries under src. All explicit license file references resolved. Fourteen entries did not name a license file. Compare these records with the actual deployed libraries and their dependencies. The presence of an entry in a source archive alone does not mean that component was shipped.

**Open review.** Reconcile the qtdeclarative and qtmultimedia revisions and the .tag records with the vendor build inputs. Fetching the declared qtdeclarative commit from the Qt and GitHub remotes returned “not our ref” during this check. Review build options, patches, non-Qt dependencies, notices and source access before considering [public distribution](../../../docs/adr/0103-home-desktop-distribution.md#public-release-gates).
