# Broken content fixture

Intentionally invalid content used by `src/index.test.ts`. Every file here contains errors
that `content:check` must report. Do not fix them.

`maps/broken_field.tmj` is a tiny Tiled map (plain csv tile data) with five importer issues:
wrong `cell_size_m`, an unblocked water cell, a non-snake_case area name, an unknown prop model
and a `signpost` without its `label_key` (M4.2).

`i18n/cs.yaml` also has one gendered message (`error.unauthorized`: "Nejsi přihlášen", M4.2 §8.2).
