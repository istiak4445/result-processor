import React, {useEffect, useRef, useState} from 'react';
import {onlineImageData} from './onlineImageData.js';
import './online-image-outlet.css';

const platforms = {
  chemshifu: {name: 'ChemShifu LMS', header: 'x-chemshifu-cookie', hint: 'admin_manager_session=…; user_session=…'},
  apar: {name: "APAR’s Classroom", header: 'x-apar-token', hint: 'Admin bearer token'},
};

export default function OnlineImageOutlet({onImport}) {
  const [platform, setPlatform] = useState('chemshifu');
  const [credential, setCredential] = useState('');
  const [connectionKey, setConnectionKey] = useState('');
  const [catalog, setCatalog] = useState(null);
  const [courseId, setCourseId] = useState('');
  const [examId, setExamId] = useState('');
  const [format, setFormat] = useState('MCQ');
  const [identifier, setIdentifier] = useState('roll');
  const [result, setResult] = useState(null);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const requestController = useRef(null);
  useEffect(() => () => requestController.current?.abort(), []);

  function resetConnection() {
    setCatalog(null); setCourseId(''); setExamId(''); setResult(null); setError(''); setNotice('');
  }

  async function request(query = '', body) {
    const controller = new AbortController();
    requestController.current?.abort();
    requestController.current = controller;
    const headers = {'Content-Type': 'application/json'};
    if (credential.trim()) headers[platforms[platform].header] = credential.trim();
    if (connectionKey) headers['x-outlet-key'] = connectionKey;
    const response = await fetch(`/api/${platform}-outlet${query}`, {
      method: body ? 'POST' : 'GET', headers,
      body: body ? JSON.stringify(body) : undefined, signal: controller.signal,
    });
    const data = await response.json().catch(() => { throw new Error('Online imports require the Vercel server. For local testing, run npx vercel dev.'); });
    if (!response.ok) throw new Error(data.error || 'LMS connection failed.');
    return data;
  }

  async function connect(selectedCourse = '') {
    setBusy('connect'); setError(''); setNotice(''); setResult(null);
    // Invalidate the old selection before requesting a new course catalog.
    setCatalog(null); setExamId('');
    try {
      const data = await request(selectedCourse ? `?courseId=${encodeURIComponent(selectedCourse)}` : '');
      setCatalog(data); setCourseId(selectedCourse);
      const first = data.exams[0];
      setExamId(first?.id || ''); setFormat(first?.format || 'MCQ');
    } catch (error) { if (error.name !== 'AbortError') setError(error.message); }
    finally { setBusy(''); }
  }

  async function fetchResults() {
    setBusy('results'); setError(''); setNotice(''); setResult(null);
    try {
      const data = await request('', {examId, format});
      if (!data.rows?.length) throw new Error('This exam has no result rows yet.');
      setResult(data.rows);
      setIdentifier(data.rows.some(row => row.roll) ? 'roll' : data.rows.some(row => row.studentId) ? 'studentId' : 'phone');
    } catch (error) { if (error.name !== 'AbortError') setError(error.message); }
    finally { setBusy(''); }
  }

  const preview = result ? onlineImageData(result, identifier) : null;
  const missing = result?.filter(row => !row[identifier]).length || 0;

  return <section className="control-panel online-image-outlet" aria-label="Online LMS result import">
    <h2>Import online exam results</h2>
    <p>LMS marks, rank and order are kept as supplied.</p>
    <fieldset disabled={!!busy}>
      <label>Platform<select value={platform} onChange={event => {
        setPlatform(event.target.value); setCredential(''); resetConnection();
      }}>{Object.entries(platforms).map(([id, item]) => <option key={id} value={id}>{item.name}</option>)}</select></label>
      <details><summary>Connection settings</summary>
        <label>ResultFlow connection key<input type="password" autoComplete="off" value={connectionKey} onChange={event => {setConnectionKey(event.target.value); resetConnection();}} placeholder="For server-configured LMS credentials" /></label>
        <label>{platform === 'chemshifu' ? 'Session cookies' : 'Admin token'}<input type="password" autoComplete="off" value={credential} onChange={event => {setCredential(event.target.value); resetConnection();}} placeholder={platforms[platform].hint} /></label>
        <small>Use your connection key or paste LMS credentials. Credentials stay in this tab’s memory until reload.</small>
      </details>
      <button className="secondary-button w-full" onClick={() => connect()}>{busy === 'connect' ? 'Connecting…' : catalog ? 'Refresh connection' : 'Connect & load exams'}</button>
      {catalog && <>
        <p className="online-connected" role="status">Connected{catalog.manager ? ` · ${catalog.manager}` : ''} · {catalog.exams.length} exams</p>
        <label>Course<select value={courseId} onChange={event => connect(event.target.value)}>
          <option value="">All available courses</option>
          {catalog.courses.map(course => <option key={course.id} value={course.id}>{course.title}</option>)}
        </select></label>
        <label>Exam<select value={examId} onChange={event => {
          setExamId(event.target.value); setFormat(catalog.exams.find(exam => exam.id === event.target.value)?.format || 'MCQ'); setResult(null); setNotice('');
        }}><option value="">Select exam</option>{catalog.exams.map(exam => <option key={exam.id} value={exam.id}>{exam.title}</option>)}</select></label>
        {platform === 'apar' && <label>Exam format<select value={format} onChange={event => {setFormat(event.target.value); setResult(null); setNotice('');}}><option>MCQ</option><option>Written</option></select></label>}
        <button className="secondary-button w-full" disabled={!examId} onClick={fetchResults}>{busy === 'results' ? 'Fetching results…' : 'Fetch result preview'}</button>
      </>}
      {preview && <>
        <label>Display identifier<select value={identifier} onChange={event => setIdentifier(event.target.value)}><option value="roll">Roll</option><option value="studentId">Student ID</option><option value="phone">Phone</option></select></label>
        <p>{result.length} rows · showing the first {Math.min(5, result.length)}</p>
        {missing > 0 && <p className="online-warning">{missing} rows have no {preview.headers[1]}. Those cells will stay blank.</p>}
        <div className="online-preview"><table><thead><tr>{preview.headers.map(header => <th key={header}>{header}</th>)}</tr></thead><tbody>{preview.rows.slice(0, 5).map((row, index) => <tr key={index}>{row.map((value, col) => <td key={col}>{value}</td>)}</tr>)}</tbody></table></div>
        <small>Loading replaces the current Image Maker table. All {result.length} rows will be loaded.</small>
        <button className="primary-button w-full" onClick={() => {
          const exam = catalog.exams.find(exam => exam.id === examId);
          onImport({...preview, examTitle: exam?.title || 'Online exam', courseTitle: catalog.courses.find(course => course.id === courseId)?.title || '', platform: platforms[platform].name});
          setNotice(`Loaded ${result.length} LMS rows into Image Maker.`);
        }}>Load into Image Maker</button>
      </>}
    </fieldset>
    {error && <p role="alert" className="online-error">{error}</p>}
    {notice && <p role="status" className="online-connected">{notice}</p>}
  </section>;
}
