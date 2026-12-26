# Fixture `new-class` (M7 §7.3)

Overlay for the acceptance test `src/new-class.test.ts`: "a new class purely from YAML". The test
copies `content/` to a temporary directory, copies `classes/`, `skills/` and `items/` from here on top,
appends `i18n.cs.append.yaml` to `i18n/cs.yaml` and adds the class weapon to every quest `choice` (M6.1:
each choice needs a piece for each class). `branches.append.yaml` goes to the end of `branches.yaml` (R3: every class has two answers). No code knows `class.test_ranger` or its skills.
The fixture is never part of the real content bundle.
