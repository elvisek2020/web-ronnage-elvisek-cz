# Fixture `new-class` (M7 §7.3)

Overlay for the acceptance test `src/new-class.test.ts`: "a new class purely from YAML". The test
copies `content/` to a temporary directory, copies `classes/` and `skills/` from here on top and
appends `i18n.cs.append.yaml` to `i18n/cs.yaml`. No code knows `class.test_ranger` or its skills.
The fixture is never part of the real content bundle.
