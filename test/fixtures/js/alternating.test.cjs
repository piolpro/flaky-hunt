const { existsSync, unlinkSync, writeFileSync } = require('node:fs');

test('alternates', () => {
  const state = process.env.FLAKY_FIXTURE_STATE;
  const exists = existsSync(state);
  if (exists) unlinkSync(state);
  else writeFileSync(state, '');
  expect(exists).toBe(false);
});

test('always passes', () => {
  expect(true).toBe(true);
});

test.skip('always skipped', () => {});
