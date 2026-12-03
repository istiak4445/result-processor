import {afterEach, expect, it, vi} from 'vitest';
import {createOutletHandler, mapResultRows} from './onlineOutlet.js';

afterEach(() => {vi.unstubAllGlobals(); vi.unstubAllEnvs();});
const examId = '1234567890abcdef12345678';
const cookie = 'admin_manager_session=manager; user_session=user';
function response() { return {setHeader: vi.fn(), status: vi.fn().mockReturnThis(), json: vi.fn()}; }
function json(data, status = 200) {return {ok: status < 400, status, json: async () => data};}
async function run(platform, req) {
  const res = response();
  await createOutletHandler(platform)(req, res);
  return res;
}

it('preserves provider ranks and scores without assigning rank or marks to blanks', () => {
  const rows = mapResultRows([{name: 'One', rank: 0, total_marks: 0, studentId: 'uuid', phone: '01700000000'}, {name: 'Two', marks: -1}, {name: 'Three'}], 'apar');
  expect(rows.map(row => [row.rank, row.roll, row.marks])).toEqual([['0', '', '0'], ['', '', '-1'], ['', '', '']]);
  expect(rows[0].studentId).toBe('uuid');
});

it('guards server credentials with the configured connection key', async () => {
  vi.stubEnv('CHEMSHIFU_COOKIE', cookie);
  vi.stubEnv('RESULTFLOW_OUTLET_KEY', 'private');
  const fetch = vi.fn(); vi.stubGlobal('fetch', fetch);
  const res = await run('chemshifu', {method: 'GET', headers: {}});
  expect(res.status).toHaveBeenCalledWith(401);
  expect(fetch).not.toHaveBeenCalled();
});

it('requires both ChemShifu sessions', async () => {
  const res = await run('chemshifu', {method: 'GET', headers: {'x-chemshifu-cookie': 'admin_manager_session=only'}});
  expect(res.status).toHaveBeenCalledWith(401);
});

it('rejects invalid JSON and exam IDs before upstream fetch', async () => {
  const fetch = vi.fn(); vi.stubGlobal('fetch', fetch);
  for (const body of ['{', {examId: '../other'}]) {
    const res = await run('chemshifu', {method: 'POST', headers: {'x-chemshifu-cookie': cookie}, body});
    expect(res.status).toHaveBeenCalledWith(400);
  }
  expect(fetch).not.toHaveBeenCalled();
});

it('loads all result pages in LMS order', async () => {
  const fetch = vi.fn()
    .mockResolvedValueOnce(json({data: {entries: [{name: 'One', rank: 7, score: 4}], pagination: {total: 2}}}))
    .mockResolvedValueOnce(json({data: {entries: [{name: 'Two', rank: 1, score: 9}], pagination: {total: 2}}}));
  vi.stubGlobal('fetch', fetch);
  const res = await run('chemshifu', {method: 'POST', headers: {'x-chemshifu-cookie': cookie}, body: {examId}});
  expect(res.status).toHaveBeenCalledWith(200);
  expect(res.json.mock.calls[0][0].rows.map(row => row.rank)).toEqual(['7', '1']);
  expect(fetch.mock.calls[1][0]).toContain('page=2');
});

it('excludes unmatched OMR entries and numeric names while using the website student name', () => {
  const rows = mapResultRows([
    {rollNumber: '001', name: '001', totalScore: 20},
    {rollNumber: '002', name: '০০২', totalScore: 19},
    {rollNumber: '003', omrUnmatched: true, name: 'Unmatched record'},
    {rollNumber: '004', name: '004', user: {name: 'সাবিহা জান্নাত'}, centralRank: 4, totalScore: 17},
  ], 'chemshifu');
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({roll: '004', name: 'সাবিহা জান্নাত', rank: '4', marks: '17'});
});

it('stops repeated pages instead of importing a partial or duplicated leaderboard', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json({entries: [{score: 4}], pagination: {total: 3}})));
  const res = await run('chemshifu', {method: 'POST', headers: {'x-chemshifu-cookie': cookie}, body: {examId}});
  expect(res.status).toHaveBeenCalledWith(502);
  expect(res.json.mock.calls[0][0].error).toContain('repeated');
});

it('surfaces auth failure and does not fall back to another results endpoint', async () => {
  const fetch = vi.fn().mockResolvedValue(json({error: 'sensitive'}, 403)); vi.stubGlobal('fetch', fetch);
  const res = await run('chemshifu', {method: 'POST', headers: {'x-chemshifu-cookie': cookie}, body: {examId}});
  expect(res.status).toHaveBeenCalledWith(401);
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(res.json.mock.calls[0][0].error).not.toContain('sensitive');
});

it('uses submissions only when leaderboard is unavailable', async () => {
  const fetch = vi.fn().mockResolvedValueOnce(json({}, 404)).mockResolvedValueOnce(json({submissions: [{user: {name: 'Name', roll: '00001'}, score: 0}]}));
  vi.stubGlobal('fetch', fetch);
  const res = await run('chemshifu', {method: 'POST', headers: {'x-chemshifu-cookie': cookie}, body: {examId}});
  expect(res.status).toHaveBeenCalledWith(200);
  expect(res.json.mock.calls[0][0].rows[0]).toMatchObject({name: 'Name', roll: '00001', marks: '0', rank: ''});
});

it('imports stored offline results and preserves their existing central ranks', async () => {
  const fetch = vi.fn()
    .mockResolvedValueOnce(json({}, 404))
    .mockResolvedValueOnce(json({}, 404))
    .mockResolvedValueOnce(json({success: true, submissions: [{rollNumber: '00001', totalScore: 46, centralRank: 2, merit: {centralRank: 2}, user: {name: 'Student'}}], pagination: {total: 1}}));
  vi.stubGlobal('fetch', fetch);
  const res = await run('chemshifu', {method: 'POST', headers: {'x-chemshifu-cookie': cookie}, body: {examId}});
  expect(res.status).toHaveBeenCalledWith(200);
  expect(res.json.mock.calls[0][0].rows[0]).toMatchObject({roll: '00001', marks: '46', rank: '2', name: 'Student'});
  expect(fetch.mock.calls[2][0]).toContain(`/admin/offline-exam-submissions?examId=${examId}&sort=desc&limit=500&page=1`);
});

it('rejects unrecognized payloads rather than showing an empty success', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json({differentSchema: true})));
  const res = await run('chemshifu', {method: 'POST', headers: {'x-chemshifu-cookie': cookie}, body: {examId}});
  expect(res.status).toHaveBeenCalledWith(502);
});

it('filters ChemShifu exams through the selected course builder', async () => {
  vi.stubGlobal('fetch', vi.fn(async url => {
    if (url.endsWith('/admin/me')) return json({manager: {name: 'Teacher'}});
    if (url.includes('/builder')) return json({modules: [{lessons: [{type: 'exam', exam: examId}]}]});
    if (url.includes('/admin/courses')) return json({courses: [{slug: 'hsc28', title: 'HSC 28 offline'}]});
    return json({exams: [{_id: examId, title: 'Exam'}, {_id: 'abcdefabcdefabcdefabcdef', title: 'Other'}]});
  }));
  const res = await run('chemshifu', {method: 'GET', headers: {'x-chemshifu-cookie': cookie}, query: {courseId: 'hsc28'}});
  expect(res.json.mock.calls[0][0].exams).toEqual([{id: examId, title: 'Exam', format: 'MCQ'}]);
});

it('blocks APAR result requests outside ChemShifu courses', async () => {
  vi.stubGlobal('fetch', vi.fn(async url => url.includes('/course/admin') ? json({data: [{id: 'course', productName: 'other'}]}) : json({data: [{id: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee', courseId: 'course'}]})));
  const res = await run('apar', {method: 'POST', headers: {'x-apar-token': 'Bearer token'}, body: {examId: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee'}});
  expect(res.status).toHaveBeenCalledWith(400);
});

it('loads lazy module exam content IDs, including offline exams absent from the global catalog', async () => {
  const otherId = 'abcdefabcdefabcdefabcdef';
  const fetch = vi.fn(async url => {
    if (url.endsWith('/admin/me')) return json({manager: {name: 'Teacher'}});
    if (url.includes('/builder-items')) return json({items: [
      {_id: 'placement-only', contentType: 'offline_exam', contentId: examId, title: 'Exam 15', meta: {questionTypes: ['written']}},
      {contentType: 'exam', contentId: otherId, title: 'Online exam', meta: {questionTypes: ['mcq']}},
      {contentType: 'offline_exam', contentId: examId, title: 'Repeated placement'},
      {contentType: 'video', contentId: 'not-exam'},
      {contentType: 'exam', contentId: 'deleted', libraryMissing: true},
    ]});
    if (url.endsWith('/builder')) return json({modules: [
      {slugPath: 'videos', counts: {video: 10, exam: 0, offline_exam: 0}},
      {slugPath: 'offline-exams', counts: {exam: 0, offline_exam: 16}},
    ]});
    if (url.includes('/admin/courses')) return json({courses: [{slug: 'hsc28', title: 'HSC 28'}]});
    return json({exams: [{_id: otherId, title: 'Online exam', examType: 'mcq'}, {_id: 'unrelated', title: 'Other course exam'}]});
  });
  vi.stubGlobal('fetch', fetch);
  const res = await run('chemshifu', {method: 'GET', headers: {'x-chemshifu-cookie': cookie}, query: {courseId: 'hsc28'}});
  expect(res.status).toHaveBeenCalledWith(200);
  expect(res.json.mock.calls[0][0].exams).toEqual([
    {id: otherId, title: 'Online exam', format: 'MCQ'},
    {id: examId, title: 'Exam 15', kind: 'offline_exam', format: 'Written'},
  ]);
  expect(fetch.mock.calls.filter(([url]) => url.includes('/builder-items'))).toHaveLength(1);
  expect(fetch.mock.calls.some(([url]) => url.includes('/modules/videos/'))).toBe(false);
});

it('requests known offline results directly without two failing endpoint probes', async () => {
  const fetch = vi.fn().mockResolvedValue(json({submissions: [{rollNumber: '00001', totalScore: 10, centralRank: 1}]}));
  vi.stubGlobal('fetch', fetch);
  const res = await run('chemshifu', {method: 'POST', headers: {'x-chemshifu-cookie': cookie}, body: {examId, kind: 'offline_exam'}});
  expect(res.status).toHaveBeenCalledWith(200);
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(fetch.mock.calls[0][0]).toContain('/admin/offline-exam-submissions?');
});

it('reuses recent APAR catalogs for result scope checks but refresh bypasses the cache', async () => {
  const id = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
  const fetch = vi.fn(async url => {
    if (url.endsWith('/course/admin')) return json({data: [{id: 'course', productName: 'chem28'}]});
    if (url.endsWith('/exam')) return json({data: [{id, courseId: 'course'}]});
    return json({data: [{rank: 1, total_marks: 8}]});
  });
  vi.stubGlobal('fetch', fetch);
  const handler = createOutletHandler('apar');
  const headers = {'x-apar-token': 'token'};
  await handler({method: 'GET', headers}, response());
  await handler({method: 'POST', headers, body: {examId: id}}, response());
  expect(fetch).toHaveBeenCalledTimes(3);
  await handler({method: 'GET', headers, query: {refresh: '1'}}, response());
  expect(fetch).toHaveBeenCalledTimes(5);
  await handler({method: 'GET', headers: {'x-apar-token': 'different-token'}}, response());
  expect(fetch).toHaveBeenCalledTimes(7);
});

it('loads APAR complete catalogs without repeating unsupported page queries', async () => {
  const courses = Array.from({length: 105}, (_, index) => ({id: String(index), productName: index === 0 ? 'chem28' : 'other'}));
  const exams = Array.from({length: 260}, (_, index) => ({id: String(index), course: {id: '0'}, title: 'Exam', examCategory: 'MCQ'}));
  const fetch = vi.fn(async url => json({data: url.endsWith('/course/admin') ? courses : exams, isArray: true}));
  vi.stubGlobal('fetch', fetch);
  const res = await run('apar', {method: 'GET', headers: {'x-apar-token': 'token'}});
  expect(res.status).toHaveBeenCalledWith(200);
  expect(res.json.mock.calls[0][0].exams).toHaveLength(260);
  expect(res.json.mock.calls[0][0].exams[0].format).toBe('MCQ');
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(fetch.mock.calls.every(([url]) => !url.includes('page='))).toBe(true);
});

it.each(['MCQ', 'Written'])('loads all 650 APAR %s results in one request and preserves tied ranks', async format => {
  const id = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
  const results = Array.from({length: 650}, (_, index) => ({rank: index < 2 ? 1 : index + 1, name: 'Student', total_marks: index === 0 ? 0 : 20}));
  const resultPath = `/student-answer-script/admin/${format === 'Written' ? 'leader-board-written' : 'leader-board'}/${id}`;
  const fetch = vi.fn(async url => {
    if (url.endsWith('/course/admin')) return json({data: [{id: 'course', productName: 'chem28'}]});
    if (url.endsWith('/exam')) return json({data: [{id, courseId: 'course'}]});
    return json({data: results, isArray: true});
  });
  vi.stubGlobal('fetch', fetch);
  const res = await run('apar', {method: 'POST', headers: {'x-apar-token': 'token'}, body: {examId: id, format}});
  expect(res.status).toHaveBeenCalledWith(200);
  const rows = res.json.mock.calls[0][0].rows;
  expect(rows).toHaveLength(650);
  expect(rows.slice(0, 2).map(row => row.rank)).toEqual(['1', '1']);
  expect(rows[0].marks).toBe('0');
  expect(fetch).toHaveBeenCalledTimes(3);
  expect(fetch.mock.calls[2][0]).toBe('https://api.exam.aparsclassroom.com/api/v1' + resultPath);
});
