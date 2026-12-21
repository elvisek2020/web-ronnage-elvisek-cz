# Broken content fixture

Intentionally invalid content used by `src/index.test.ts`. Every file here contains errors
that `content:check` must report. Do not fix them.

`maps/broken_field.tmj` is a tiny Tiled map (plain csv tile data) with four importer issues:
wrong `cell_size_m`, an unblocked water cell, a non-snake_case area name and an unknown prop model.
