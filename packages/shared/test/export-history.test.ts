import assert from 'node:assert/strict';
import { test } from 'node:test';
import { EXPORT_FORMATS, removeExportFromHistory } from '../src/index';

test('removeExportFromHistory keeps remaining export active when deleting from 2 exports (#21)', () => {
  const two = [{ id: 'jpeg-1' }, { id: 'png-2' }];

  // Deleting the second (active) export selects the remaining first export
  const afterDelSecond = removeExportFromHistory(two, 'png-2', 'png-2');
  assert.deepEqual(afterDelSecond.list.map((x) => x.id), ['jpeg-1']);
  assert.equal(afterDelSecond.activeId, 'jpeg-1');

  // Deleting the first (active) export selects the remaining second export
  const afterDelFirst = removeExportFromHistory(two, 'jpeg-1', 'jpeg-1');
  assert.deepEqual(afterDelFirst.list.map((x) => x.id), ['png-2']);
  assert.equal(afterDelFirst.activeId, 'png-2');
});

test('removeExportFromHistory picks adjacent export on delete and preserves unrelated active selection', () => {
  const three = [{ id: 'pdf-1' }, { id: 'jpeg-2' }, { id: 'png-3' }];

  const delMiddle = removeExportFromHistory(three, 'jpeg-2', 'jpeg-2');
  assert.deepEqual(delMiddle.list.map((x) => x.id), ['pdf-1', 'png-3']);
  assert.equal(delMiddle.activeId, 'png-3');

  const delInactive = removeExportFromHistory(three, 'pdf-1', 'png-3');
  assert.deepEqual(delInactive.list.map((x) => x.id), ['pdf-1', 'jpeg-2']);
  assert.equal(delInactive.activeId, 'pdf-1');

  const delLast = removeExportFromHistory([{ id: 'only-1' }], 'only-1', 'only-1');
  assert.deepEqual(delLast.list, []);
  assert.equal(delLast.activeId, null);
});

test('EXPORT_FORMATS includes all supported formats including interactive html e-card', () => {
  assert.deepEqual([...EXPORT_FORMATS], ['png', 'jpeg', 'pdf', 'share', 'html']);
});
