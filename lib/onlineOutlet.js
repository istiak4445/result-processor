import {hasOutletSession} from './outletAuth.js';
import {createHash} from 'node:crypto';

const PLATFORMS = {
  apar: {base: 'https://api.exam.aparsclassroom.com/api/v1', env: 'APAR_ADMIN_TOKEN', header: 'x-apar-token'},
  chemshifu: {base: 'https://chemshifu.brainstoncoms.com/api/v1', env: 'CHEMSHIFU_COOKIE', header: 'x-chemshifu-cookie'},
};

class OutletError extends Error {
  constructor(message, status = 502) { super(message); this.status = status; }
}

// Empty upstream cells stay empty. A missing score or rank is never invented.
function cell(...values) {
  const value = values.find(value => value !== undefined && value !== null && value !== '');
  return typeof value === 'string' || typeof value === 'number' ? String(value) : '';
}

export function mapResultRows(entries, platform) {
  const studentName = item => [item.user?.name, item.user?.fullName, item.student?.name, item.student?.fullName, item.userName, item.name, item.studentName]
    .find(value => typeof value === 'string' && /\p{L}/u.test(value.trim()) && !/^(?:roll|রোল|admit|অ্যাডমিট|শিক্ষার্থী)[\s:#-]*[\p{N}\s-]+$/iu.test(value.trim()))?.trim() || '';
  return entries.filter(item => item.omrUnmatched !== true && studentName(item)).map(item => {
    const user = item.user || item.student || {};
    return {
      rank: cell(item.rank, item.centralRank, item.merit?.centralRank, item.position),
      roll: cell(item.roll, item.rollNumber, user.roll),
      studentId: cell(item.studentId, user.studentId, item.userId, user._id, user.id),
      phone: cell(item.phone, user.phone),
      name: studentName(item),
      institute: cell(item.institution, item.institute, item.college, user.institution, user.college),
      marks: platform === 'apar'
        ? cell(item.total_marks, item.totalMark, item.marks, item.score)
        : cell(item.totalScore, item.score, item.marks, item.totalMark, item.total_marks),
    };
  });
}

function unwrapList(data, keys) {
  if (Array.isArray(data)) return data;
  if (!data || typeof data !== 'object') return null;
  for (const key of [...keys, 'data']) {
    const result = unwrapList(data[key], keys);
    if (result) return result;
  }
  return null;
}

async function fetchJson(platform, endpoint, credential) {
  const config = PLATFORMS[platform];
  const headers = {Accept: 'application/json'};
  if (platform === 'apar') headers.Authorization = `Bearer ${credential}`;
  else headers.Cookie = credential;
  const response = await fetch(config.base + endpoint, {headers, signal: AbortSignal.timeout(15000), redirect: 'error'});
  const data = await response.json().catch(() => null);
  if ([401, 403].includes(response.status)) throw new OutletError('LMS login expired or access denied. Refresh your connection credentials.', 401);
  if (!response.ok || data?.success === false || data?.statusCode >= 400) {
    // Upstream messages can contain credentials or private response details.
    throw new OutletError(`LMS request failed (HTTP ${response.status}).`, response.status === 404 ? 404 : 502);
  }
  if (!data) throw new OutletError('LMS returned an unreadable response.');
  return data;
}

// Do not silently truncate to the first 100/250/500 entries.
async function fetchList(platform, path, credential, keys, limit = 100) {
  // APAR's catalogs and admin leaderboards return complete arrays.
  const unpaged = platform === 'apar' && (
    ['/course/admin', '/exam'].includes(path) ||
    /^\/student-answer-script\/admin\/leader-board(?:-written)?\//.test(path)
  );
  const entries = [], seenPages = new Set();
  for (let page = 1; page <= 40; page++) {
    const separator = path.includes('?') ? '&' : '?';
    const data = await fetchJson(platform, unpaged ? path : `${path}${separator}limit=${limit}&page=${page}`, credential);
    const rows = unwrapList(data, keys);
    if (!rows) throw new OutletError('LMS response format was not recognized. No results were loaded.');
    if (unpaged) return rows;
    const signature = JSON.stringify(rows);
    if (rows.length && seenPages.has(signature)) throw new OutletError('LMS pagination repeated a page. Loading stopped to avoid incomplete results.');
    seenPages.add(signature);
    entries.push(...rows);
    const meta = data.pagination || data.meta || data.data?.pagination || data.data?.meta || data;
    const total = Number(meta.total ?? meta.totalCount ?? meta.totalItems);
    const totalPages = Number(meta.totalPages ?? meta.pages);
    if (Number.isFinite(total) && total >= 0) {
      if (entries.length >= total) return entries;
      if (!rows.length) throw new OutletError('LMS returned fewer entries than its reported total.');
    } else if (Number.isFinite(totalPages) && totalPages >= 0) {
      if (page >= totalPages) return entries;
      if (!rows.length) throw new OutletError('LMS returned an empty intermediate page.');
    } else if (meta.hasNextPage === false || meta.hasNext === false || rows.length < limit) return entries;
  }
  throw new OutletError('LMS response exceeded the import page limit. No results were loaded.');
}

function examReferences(value, ids = new Set()) {
  if (!value || typeof value !== 'object') return ids;
  if (/exam/i.test(value.type || value.kind || '')) {
    const id = cell(value.examId, value.exam?._id, value.exam?.id, value.exam, value._id, value.id);
    if (id) ids.add(id);
  }
  for (const [key, child] of Object.entries(value)) {
    if (key === 'examId' && typeof child === 'string') ids.add(child);
    if (key === 'exam' && (typeof child === 'string' || (child && typeof child === 'object'))) {
      const id = cell(child?._id, child?.id, child);
      if (id) ids.add(id);
    }
    if (key === 'exams' && Array.isArray(child)) for (const exam of child) {
      const id = cell(exam?._id, exam?.id, exam);
      if (id) ids.add(id);
    }
    if (typeof child === 'object') examReferences(child, ids);
  }
  return ids;
}

async function catalog(platform, credential, courseId = '') {
  const apar = platform === 'apar';
  const [rawCourses, rawExams] = await Promise.all([
    fetchList(platform, apar ? '/course/admin' : '/admin/courses', credential, ['courses', 'items', 'results']),
    fetchList(platform, apar ? '/exam' : '/admin/exams', credential, ['exams', 'items', 'results'], 250),
  ]);
  const courses = rawCourses
    .filter(course => !apar || /^(chem27|chem28)$/i.test(course.productName || ''))
    .map(course => ({id: cell(apar ? course.id : course.slug, course._id, course.id), title: apar ? [course.productName, course.productCycle].filter(Boolean).join(' · ') : cell(course.title, course.name)}));
  if (!apar) courses.sort((a, b) => Number(/hsc\s*28.*offline|hsc\s*27.*দ্বিতীয়|hsc\s*27.*দ্বিতীয়/i.test(b.title)) - Number(/hsc\s*28.*offline|hsc\s*27.*দ্বিতীয়|hsc\s*27.*দ্বিতীয়/i.test(a.title)));
  if (courseId && !courses.some(course => course.id === courseId)) throw new OutletError('Choose a course from the connected LMS.', 400);
  const allowed = new Set(courses.map(course => course.id));
  let ids;
  const courseExams = [];
  if (!apar && courseId) {
    const builder = await fetchJson(platform, `/admin/courses/${encodeURIComponent(courseId)}/builder`, credential);
    ids = examReferences(builder);
    // Current builders contain module counts; content lives in per-module pages.
    const modules = unwrapList(builder, ['modules']) || [];
    const examModules = modules.filter(module => {
      if (examReferences(module).size) return false; // Older builders embed the content.
      const counts = module.counts || module.metrics?.contentCount;
      return !counts || Number(counts.exam || 0) + Number(counts.offline_exam || 0) > 0;
    });
    for (let index = 0; index < examModules.length; index += 4) {
      const pages = await Promise.all(examModules.slice(index, index + 4).map(module => {
        const path = cell(module.slugPath, module.slug);
        if (!path) throw new OutletError('LMS exam module is missing its path. No exams were loaded.');
        const encoded = path.split('/').map(encodeURIComponent).join('/');
        return fetchList(platform, `/admin/courses/${encodeURIComponent(courseId)}/modules/${encoded}/builder-items`, credential, ['items']);
      }));
      for (const items of pages) for (const item of items) {
        if (!['exam', 'offline_exam'].includes(item.contentType) || item.libraryMissing || item.isDeleted) continue;
        // The placement _id is different from the actual exam contentId.
        const id = cell(item.contentId);
        if (!id) throw new OutletError('LMS exam is missing its content ID. No exams were loaded.');
        ids.add(id);
        courseExams.push({_id: id, title: item.title, kind: item.contentType, examType: item.meta?.questionTypes?.join(' ') || item.meta?.examType});
      }
    }
  }
  const selectedExams = rawExams.filter(exam => {
    if (exam.isDeleted) return false;
    const id = cell(exam._id, exam.id);
    const parent = cell(exam.courseId, exam.course?.id, exam.course?._id);
    return apar ? allowed.has(parent) && (!courseId || parent === courseId) : !ids || ids.has(id);
  });
  const merged = new Map(selectedExams.map(exam => [cell(exam._id, exam.id), exam]));
  for (const exam of courseExams) merged.set(exam._id, {...exam, ...merged.get(exam._id), kind: exam.kind});
  const exams = [...merged.values()].map(exam => ({id: cell(exam._id, exam.id), title: cell(exam.title, exam.slug), ...(exam.kind === 'offline_exam' ? {kind: 'offline_exam'} : {}), format: /mcq/i.test(exam.examCategory || exam.examType || '') ? 'MCQ' : /written|cq/i.test(exam.examCategory || exam.examType || '') ? 'Written' : 'MCQ'}));
  return {courses, exams};
}

function credentials(req, platform) {
  const config = PLATFORMS[platform];
  let raw = req.headers?.[config.header];
  if (!raw) {
    const key = process.env.RESULTFLOW_OUTLET_KEY;
    if (!hasOutletSession(req) && (!key || req.headers?.['x-outlet-key'] !== key)) throw new OutletError('LMS ব্যবহার করতে একবার password দিয়ে login করুন।', 401);
    raw = process.env[config.env];
  }
  if (typeof raw !== 'string' || !raw.trim() || /[\r\n]/.test(raw)) throw new OutletError('Connection credentials are missing or invalid.', 401);
  if (platform === 'apar') return raw.trim().replace(/^Bearer\s+/i, '');
  const cookie = raw.trim().replace(/^Cookie:\s*/i, '');
  if (!/(?:^|;\s*)admin_manager_session=[^;]+/.test(cookie) || !/(?:^|;\s*)user_session=[^;]+/.test(cookie)) {
    throw new OutletError('ChemShifu requires both admin_manager_session and user_session cookies.', 401);
  }
  return cookie;
}

export function createOutletHandler(platform) {
  // Per-function-instance catalog cache, isolated by credential. Results stay live.
  const catalogs = new Map();
  async function getCatalog(credential, courseId = '', fresh = false) {
    if (fresh) catalogs.clear();
    const key = createHash('sha256').update(credential).digest('hex') + ':' + courseId;
    const cached = catalogs.get(key);
    if (!fresh && cached && Date.now() - cached.at < 60000) return cached.data;
    const data = await catalog(platform, credential, courseId);
    if (catalogs.size >= 24) catalogs.delete(catalogs.keys().next().value);
    catalogs.set(key, {at: Date.now(), data});
    return data;
  }
  return async function handler(req, res) {
    res.setHeader('Cache-Control', 'no-store');
    if (!['GET', 'POST'].includes(req.method)) { res.setHeader('Allow', 'GET, POST'); return res.status(405).json({error: 'Method not allowed'}); }
    try {
      const credential = credentials(req, platform);
      if (req.method === 'GET') {
        let manager = '';
        if (platform === 'chemshifu') {
          const me = await fetchJson(platform, '/admin/me', credential);
          manager = cell(me.manager?.name, me.data?.manager?.name, me.data?.name);
        }
        const data = await getCatalog(credential, String(req.query?.courseId || ''), req.query?.refresh === '1');
        return res.status(200).json({...data, manager});
      }
      let body;
      try { body = typeof req.body === 'string' ? JSON.parse(req.body) : req.body; }
      catch { throw new OutletError('Invalid JSON request.', 400); }
      const examId = String(body?.examId || '');
      const pattern = platform === 'apar' ? /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i : /^[0-9a-f]{24}$/i;
      if (!pattern.test(examId)) throw new OutletError('Choose a valid LMS exam.', 400);
      const format = body?.format === 'Written' ? 'Written' : 'MCQ';
      let entries;
      if (platform === 'apar') {
        // Enforce the ChemShifu course scope on direct POSTs as well.
        const {exams} = await getCatalog(credential);
        if (!exams.some(exam => exam.id === examId)) throw new OutletError('This exam is outside the ChemShifu 27/28 course scope.', 400);
        entries = await fetchList(platform, `/student-answer-script/admin/${format === 'Written' ? 'leader-board-written' : 'leader-board'}/${examId}`, credential, ['leaderBoard', 'leaderboard', 'entries', 'items', 'results'], 500);
      } else if (body?.kind === 'offline_exam') {
        entries = await fetchList(platform, `/admin/offline-exam-submissions?examId=${examId}&sort=desc`, credential, ['submissions'], 500);
      } else {
        try {
          entries = await fetchList(platform, `/admin/exams/${examId}/leaderboard`, credential, ['leaderboard', 'leaderBoard', 'entries', 'items', 'results'], 500);
        } catch (error) {
          if (error.status !== 404) throw error;
          try {
            entries = await fetchList(platform, `/admin/exams/${examId}/submissions`, credential, ['submissions', 'items', 'results'], 500);
          } catch (submissionError) {
            if (submissionError.status !== 404) throw submissionError;
            entries = await fetchList(platform, `/admin/offline-exam-submissions?examId=${examId}&sort=desc`, credential, ['submissions'], 500);
          }
        }
      }
      const rows = mapResultRows(entries, platform);
      return res.status(200).json({rows, excludedUnmatched: entries.length - rows.length});
    } catch (error) {
      return res.status(error instanceof OutletError ? error.status : 502).json({error: error instanceof OutletError ? error.message : 'Could not reach the LMS. Try connecting again.'});
    }
  };
}
