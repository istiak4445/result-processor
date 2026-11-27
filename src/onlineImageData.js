// Presentation only. Preserve LMS scores, identifiers, rank and row order.
export function onlineImageData(rows, identifier = 'roll') {
  if (!Array.isArray(rows) || !rows.length) throw new Error('This exam has no result rows to load.');
  const labels = {roll: 'Roll', phone: 'Phone', studentId: 'Student ID'};
  if (!labels[identifier]) throw new Error('Choose a valid identifier.');
  return {
    headers: ['Rank', labels[identifier], 'Student Name', 'Institution', 'Marks'],
    rows: rows.map(row => [row.rank ?? '', row[identifier] ?? '', row.name ?? '', row.institute ?? '', row.marks ?? '']),
  };
}
