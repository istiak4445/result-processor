import {expect, it} from 'vitest';
import {onlineImageData} from './onlineImageData.js';

it('preserves LMS order, tied ranks, leading zeros, zero, negatives and missing marks', () => {
  const rows = [
    {rank: '3', roll: '00001', name: 'মুনা', marks: '0'},
    {rank: '1', studentId: 'opaque-id', marks: '-0.25'},
    {rank: '1', marks: null},
  ];
  expect(onlineImageData(rows).rows).toEqual([
    ['3', '00001', 'মুনা', '', '0'],
    ['1', '', '', '', '-0.25'],
    ['1', '', '', '', ''],
  ]);
  expect(onlineImageData(rows, 'studentId').rows[1][1]).toBe('opaque-id');
  expect(rows[0].rank).toBe('3');
});

it('rejects empty imports and unsupported identifiers', () => {
  expect(() => onlineImageData([])).toThrow('no result');
  expect(() => onlineImageData([{}], 'rank')).toThrow('valid identifier');
});
