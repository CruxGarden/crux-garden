# Checking the Qt 6.9.3 source archives

Use this alongside the [binary inventory](../README.md) for standalone Home. It compares SDK source file records with the upstream source archives. It does not prove how a binary was built. Keep the reports and source downloads out of Git.

## Packaged notices and sources

The [December 13 review](../../../docs/projects/dependency-review.md) records the license choices and remaining holds. [reviewed.tsv](reviewed.tsv) pins the attribution IDs and declared expressions seen in each product. A new record, changed terms or missing record stops packaging. Recheck its source, actual use, notices, any alternatives and the source delivery path before changing that table. The review command can still inspect an unapproved inventory. Never approve a table by regenerating it blindly.

[The package step](bundle.py) runs against deployed Qt files before signing the Mac app or building Windows Setup. Home uses qtbase, qtdeclarative, qtsvg and qtmultimedia. Installer omits qtmultimedia. Each build requires the matching Qt 6.9.3 SDK and Python 3.11 or later. To work offline, point `CRUX_QT_ARCHIVES` at a folder containing the [pinned source archives](SHA256SUMS). Otherwise the script downloads these archives from Qt over HTTPS. Each file is checked before use.

The installed licenses folder contains `Qt-Third-Party-Notices.txt`. The package job retains the same file with the platform source archives and `audit.json` under `qt/`. Assembly rechecks Home's platform, product, archive set and hashes. It records source and notice digests per target in `Home.json`. Fedora uses the system Qt packages.

Qt's JPEG attribution references a separate copyright file. The generator now follows `CopyrightFile` in addition to both license fields. Recreate older reports before using them. All 127 collected license and copyright files per platform matched the pinned Git trees, including four additional copyright files. The local Mac Home and Installer deployments each selected 45 attributions and 42 texts. The Windows Home 0.1.18 file list selected 44 and 41. Earlier results below predate the copyright fix.

The report keeps system and non-Qt dependencies separate. SDK filename matching and upstream archives still need review against the vendor build. Keep the [release checks](../../../docs/adr/0103-home-desktop-distribution.md#public-release-gates) in place.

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

Each source set included 66 attribution entries under src and three under cmake and util. All explicit license file references resolved. Fourteen entries did not name a license file. Compare these records with the actual deployed libraries and their dependencies. The presence of an entry in a source archive alone does not mean that component was shipped.

## Git metadata follow-up

Use fresh sparse checkouts alongside the JSON from the first pass. The [second check](verify_git.py) verifies the pinned module commits, applies Git's checkout filters per platform and compares the remaining Git metadata. When the report contains license texts it also checks each file path and Git blob ID against that commit’s tree. The ZIP comparison converts CRLF to LF for this check. Run on a Unix host with Git supporting `--no-lazy-fetch`. Use the same platform, SDK and output directory as above.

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

### Reconstructing the SDK revisions

**December 13 follow-up.** Both remaining discrepancies can be reproduced by changing only the committer timestamp of each pinned Git commit in memory. The source tree, parent, author and commit message stay byte-for-byte identical. The checker verifies the original object ID first. It hashes each candidate using Git’s commit header without writing anything into a checkout. The timestamps below were found by testing the seconds between authorship and commit. The verifier uses only these two recorded values.

| Module | Tagged commit | Earlier committer time (Unix seconds) | Reconstructed Git ID | SDK evidence |
| --- | --- | ---: | --- | --- |
| qtdeclarative | [c1640ba7](https://github.com/qt/qtdeclarative/commit/c1640ba76059882e1d2bc978b6904a19333be4a9) | 1758742464 | `9c543276dc2ca87f5a94dee1758c17312ffe2654` | Exact download revision in both binary SPDX files |
| qtmultimedia | [0bbd3bc5](https://github.com/qt/qtmultimedia/commit/0bbd3bc533aae9079e94d9c903a509239514aea7) | 1758771390 | `c359748041d87efc931c4f76e02cbcddd07f23fb` | SHA-1 of this ID followed by LF on Mac or CRLF on Windows equals the source SPDX hash for `.tag` |

Run the two checks above with newly generated reports. The second pass rejects a different source SPDX digest or binary SDK revision. In each platform's JSON, `accounted_source_hashes` now totals **46,964 of 46,964** across these four modules. This adds one inferred metadata file to 46,963 direct archive or Git matches. All 123 license text checks still match. The two reconstructed IDs also agreed with an independent `git hash-object -t commit --stdin` calculation.

**Limits.** The SDK does not directly identify a qtmultimedia commit. Its reconstructed ID is an inference from the tag bytes. Neither earlier commit could be retrieved from the public mirrors. The report preserves the direct mismatch fields, lists the separate `timestamp_evidence` and still exits **3**. These matches do not prove which sources, patches and build flags produced the deployed binaries. Obtain vendor evidence or test a controlled source build and complete the notices and non-Qt review under the [publication gates](../../../docs/adr/0103-home-desktop-distribution.md#public-release-gates).

## Third-party notice review

Run the [review tool](notices.py) with a fresh `compare.py --notices` report, the same SDK and the [binary inventory](../README.md) from the package being checked. Use a new output directory. The source report includes the SHA-256 of each SDK source document so the tool can reject mixed inputs.

```sh
python3 -B notices.py /path/to/qt-inventory.csv "$sdk/sbom" "$out/$platform.json" "$out/$platform-review"
```

`review.txt` collects candidate notices, dependency paths and license texts. `review.json` preserves the source records for inspection. An exit of **3** signals outstanding review even if all candidate texts were found. Invalid input or an unresolved package dependency stops the run.

Starting with each matched binary, the tool finds its owning SDK package and follows SPDX `DEPENDS_ON` links across modules. It keeps one path to each reachable package, including build dependencies if the SDK lists them there. It matches an attribution by source path and identifier and stops if the attribution license identifier and SDK package’s `licenseConcluded` disagree. Explicit references must resolve. For records with no file reference and a single license identifier, it flags a possible text from the same module's `LICENSES` directory for manual review.

### December 13 evidence

| Input | Matched binaries | Reachable packages | Candidate notices | Explicit references | Identifier only |
| --- | ---: | ---: | ---: | ---: | ---: |
| Local Mac 0.1.0 bundle | 89 of 91 | 148 | 45 | 38 | 7 |
| Windows 0.1.17 setup file list | 41 of 57 | 96 | 44 | 36 | 8 |
| Windows 0.1.18 setup file list | 30 of 38 | 84 | 44 | 36 | 8 |

The Windows lists use the candidate Inno compression logs and installed uninstaller entries from [0.1.17](https://github.com/CruxGarden/crux-garden/actions/runs/49092087465/job/151010849846) and [0.1.18](https://github.com/CruxGarden/crux-garden/actions/runs/49115227904/job/151084045411). The smaller Windows package kept the same 44 candidate notices and 40 text files. The Mac sample is a local package. Repeat with the actual release inventories. Neither test establishes binary identity or distribution clearance.

Both platforms had three records previously missed by looking only under `src`. WebGradients supplies gradient presets to Qt GUI. The extra-cmake-modules and KWin records describe build scripts. The scanner now also reads `util` and `cmake`. No selected candidate lacked a text. All three notice checks returned **3**. The review rejected a Windows source report paired with the Mac SDK.

### License text checks

All 123 collected license files per platform matched the pinned Git trees. The source SPDX lists omitted 114 of those files. The check computes Git blob IDs from the bytes of the collected texts, including the Git header. It compares those IDs with `git ls-tree` at the pinned commits. A missing or changed text keeps the report open.

The identifier-only records agreed with the package license fields in both SDKs. The five corresponding generic texts were identical between the archives after line-ending conversion. Keep the source copyright lines with each notice, including the separate Unicode data and CLDR dates.

| Source attribution | Candidate text from qtbase/LICENSES |
| --- | --- |
| md4, md5, siphash | CC0-1.0.txt |
| sha1 | LicenseRef-SHA1-Public-Domain.txt |
| tika-mimetypes | Apache-2.0.txt |
| unicode-character-database, unicode-cldr | Unicode-3.0.txt |
| wintab (Windows) | LicenseRef-Lcs-Telegraphics.txt |

These checks establish the provenance of the candidate texts. The [December 13 review](../../../docs/projects/dependency-review.md#desktop-qt-review) records the identifier-only decisions. Keep the raw reports outside Git. Review the identifier-only matches, verify build-only exclusions, review the [reconstructed revision evidence](#reconstructing-the-sdk-revisions) and account separately for system dependencies, unmatched binaries, fonts and the rest of the installed files. The [release gates](../../../docs/adr/0103-home-desktop-distribution.md#public-release-gates) still apply.
