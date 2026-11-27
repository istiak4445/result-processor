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
  const rows = mapResultRows([{rank: 0, total_marks: 0, studentId: 'uuid', phone: '01700000000'}, {marks: -1}, {}], 'apar');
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
    .mockResolvedValueOnce(json({data: {entries: [{rank: 7, score: 4}], pagination: {total: 2}}}))
    .mockResolvedValueOnce(json({data: {entries: [{rank: 1, score: 9}], pagination: {total: 2}}}));
  vi.stubGlobal('fetch', fetch);
  const res = await run('chemshifu', {method: 'POST', headers: {'x-chemshifu-cookie': cookie}, body: {examId}});
  expect(res.status).toHaveBeenCalledWith(200);
  expect(res.json.mock.calls[0][0].rows.map(row => row.rank)).toEqual(['7', '1']);
  expect(fetch.mock.calls[1][0]).toContain('page=2');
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

it('loads APAR complete catalogs without repeating unsupported page queries', async () => {
  const courses = Array.from({length: 105}, (_, index) => ({id: String(index), productName: index === 0 ? 'chem28' : 'other'}));
  const exams = Array.from({length: 260}, (_, index) => ({id: String(index), course: {id: '0'}, title: 'Exam'}));
  const fetch = vi.fn(async url => json({data: url.endsWith('/course/admin') ? courses : exams, isArray: true}));
  vi.stubGlobal('fetch', fetch);
  const res = await run('apar', {method: 'GET', headers: {'x-apar-token': 'token'}});
  expect(res.status).toHaveBeenCalledWith(200);
  expect(res.json.mock.calls[0][0].exams).toHaveLength(260);
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(fetch.mock.calls.every(([url]) => !url.includes('page='))).toBe(true);
});
