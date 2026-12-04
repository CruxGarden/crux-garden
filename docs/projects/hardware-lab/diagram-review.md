# Hardware Lab diagram review

Reviewed December 4, 2026. Scope: 24 main session steps, four construction steps, six shared protocol steps, and consistency with existing overview/layout drawings. The 34 new SVG drawings are authored in `apps/hardware-lab/build-visuals.cjs` and embedded in `index.html`; protocol illustrations repeat alongside the shared instructions.

## Review method

1. Compare each visual with its adjacent instruction and configuration names in the trial notebook.
2. Check physical meaning: fan power, open/closed vents, fixed block positions, actual probe contact, clearance around obstacles and guides, dimensions, trial counts and formulas. Check applicable manufacturer/measurement references below.
3. Inspect rendered desktop/mobile diagrams and Letter/A4 PDFs. Check that headings, labels and captions remain legible, instructions and diagrams do not overlap, and checkboxes still save after refresh.

These are teaching schematics, not dimensioned fabrication drawings or measured airflow maps. Shapes are not to scale. Fan symbols identify the device, not its blade orientation; check the actual fan's direction markings. Arrows describe a predicted route, not proof of cooling performance. The drawings do not establish safe hardware, validated thermal performance or CPU/GPU temperatures.

## Corrections made during review

- The existing Session 5 obstacle reference used C even though obstacle-only is B in its notebook. Corrected the visible and accessible labels.
- Older reference diagrams moved the block between clear and obstructed layouts. All four now use the same block geometry and coordinates.
- Surface-probe illustrations now terminate at the block surface, without an extra apparent sensor tip midway along the lead.
- The fan mounting view now shows a clear panel cutout between the mounting edges, with guards on both sides of the fan assembly.
- The top-outlet sketch distinguishes the solid cover over the unused side outlet from an open vent.
- The guide's predicted path passes around the obstacle and stays clear of the solid baffle.
- Vent-panel drawings explicitly distinguish panel outline from free area; the three drawn patterns are not claimed to have equal free area. The rectangular-slot formula excludes solid material.
- Fan-off is described as no forced airflow, with vents open; it does not imply no natural convection.
- Removed illegibly small labels from miniature comparison sketches and stacked construction cards for print. Shared protocols begin on a new printed page so their headings stay with the instructions.

## Step-by-step content audit

| Visual | Meaning checked |
| --- | --- |
| S1.1 | Guarded fan, compatible enclosed 5 V USB supply, two probes and solid block; no mains wiring shown. |
| S1.2 | Removable lid and enclosure access; panel joints remain the same between trials. |
| S1.3 | Two probes side by side in room air; comparison recorded as an offset, not calibration. |
| S1.4 | External versus internal dimensions; probe marker points to the block, not the case wall. |
| S2.1 | One fixed rig; only fan power changes. |
| S2.2 | Fan stays mounted, USB disconnected, both vents open; no forced-air arrows. |
| S2.3 | Same fan/block/outlet geometry as S2.2; enclosed 5 V USB supply connected. |
| S2.4 | Blank mean/min-max comparison at five minutes; no invented results or predicted winner. |
| S3.1 | Original inlet retained, top outlet open, old side outlet covered. |
| S3.2 | A side outlet versus B top outlet; identical block, inlet and enclosure geometry. |
| S3.3 | Three A and three B trials in an interleaved example order; reset each time. |
| S3.4 | A/B meaning agrees with notebook; averages and variation both matter. |
| S4.1 | A open, B mesh, C slots; measure actual free area, do not infer it from outer panel size. |
| S4.2 | Four rectangular holes shown; free area = count × length × width, excluding solid strips. |
| S4.3 | Three each of A/B/C in mixed order. |
| S4.4 | Blank A/B/C comparison; no unsupported cooling, noise or dust-performance ranking. |
| S5.1 | Stable obstacle clear of fan and block; position and dimensions recorded. |
| S5.2 | Same obstacle and block; added guide does not seal vents or intersect the predicted path. |
| S5.3 | A clear, B obstacle, C obstacle + guide; three of each. |
| S5.4 | Compare measured cooling; no claimed real GPU hot spot from an unheated obstacle. |
| S6.1 | Chosen larger reference accompanied by actual results and limitations. |
| S6.2 | 203 mm is an external target; internal dimensions and lid access are separate checks. |
| S6.3 | Smaller shell retains the same drawn fan and block sizes; record unavoidable geometry changes. |
| S6.4 | Drawings, repeated measurements and trade-offs presented together; no fabricated evidence. |
| Build 1 | Base, four walls and removable lid; panel thickness allowed for. |
| Build 2 | Fan mounting opening and two guards; unplug before assembly; use matching hardware. |
| Build 3 | Opposing inlet/outlet; baseline outlet free area at least approximately the fan cutout area. |
| Build 4 | Dry block on insulating supports; probe terminates on its surface; air space remains. |
| Protocol 1 | Configuration sketch, room reading, probe IDs and geometry recorded. |
| Protocol 2 | Separate water-warming location; water and block ≤40°C; fully dry before electrical setup. This is the existing guide's procedural limit, not a new safety certification. |
| Protocol 3 | Contact sensor at the marked surface; same transfer procedure; match initial block-minus-room difference and close lid. |
| Protocol 4 | Timer and chosen fan condition start together; readings at 0, 1, 2, 3, 4, 5, 7, 10 minutes. |
| Protocol 5 | Unplug, return chamber to room conditions, repeat at least three per setup; flag invalid runs and retain their data. |
| Protocol 6 | ΔT = block temperature − room temperature; compare mean and min/max at five minutes; acknowledge uncertainty. |

## Technical references checked

- [Noctua NF-A12x25 5V manufacturer manual](https://cdn.noctua.at/media/noctua_nf_a12x25_5v_manual_en_web.pdf): correct 5 V power, supplied compatible USB adapter and manufacturer mounting guidance. The diagram uses the enclosed USB path, not the manual's optional wire-splicing route.
- [Testo: avoiding temperature measurement errors](https://www.testo.com/en-PH/know-how/temperature-meaurement/basics/avoid-measurement-errors): surface contact and consistent probe placement; probes can affect the measured temperature.
- [Augustin and Schalles, 2023, surface contact thermometry](https://jsss.copernicus.org/articles/12/197/2023/): surface contact, coupling and installation conditions affect the reading. Consistent placement does not eliminate uncertainty or constitute calibration.

These references support the relevant installation/measurement principles. They do not validate this cardboard apparatus or its predicted airflow. Drawings are original; no reference figures were copied.
