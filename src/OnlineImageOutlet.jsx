import React, {useEffect, useRef, useState} from 'react';
import {CloudDownload, Link2} from 'lucide-react';
import {onlineImageData} from './onlineImageData.js';
import './online-image-outlet.css';

const platforms = {
  chemshifu: {name: 'ChemShifu LMS', header: 'x-chemshifu-cookie', hint: 'admin_manager_session=…; user_session=…'},
  apar: {name: "APAR’s Classroom", header: 'x-apar-token', hint: 'Admin bearer token'},
};

export default function OnlineImageOutlet({onImport}) {
  const [platform, setPlatform] = useState('chemshifu');
  const [credential, setCredential] = useState('');
  const [authenticated, setAuthenticated] = useState(false);
  const [checkingLogin, setCheckingLogin] = useState(true);
  const [password, setPassword] = useState('');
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
  const operation = useRef(0);
  const cache = useRef(new Map());
  useEffect(() => () => requestController.current?.abort(), []);
  useEffect(() => {
    const controller = new AbortController();
    fetch('/api/outlet-auth', {signal: controller.signal, credentials: 'same-origin'})
      .then(response => response.json()).then(data => setAuthenticated(data.authenticated === true))
      .catch(() => {}).finally(() => {if (!controller.signal.aborted) setCheckingLogin(false);});
    return () => controller.abort();
  }, []);
  useEffect(() => {
    if (authenticated) connect();
    return () => {operation.current++; requestController.current?.abort();};
  }, [authenticated, platform]);

  async function login(event) {
    event.preventDefault(); setBusy('login'); setError('');
    try {
      const response = await fetch('/api/outlet-auth', {method: 'POST', credentials: 'same-origin', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({password})});
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Login failed.');
      setAuthenticated(true); setPassword('');
    } catch (error) {setError(error.message);}
    finally {setBusy('');}
  }

  async function logout() {
    setBusy('logout'); setError('');
    try {
      const response = await fetch('/api/outlet-auth', {method: 'DELETE', credentials: 'same-origin'});
      if (!response.ok) throw new Error('Logout failed. Try again.');
      cache.current.clear();
      setAuthenticated(false); setCredential(''); resetConnection();
    } catch (error) {setError(error.message);}
    finally {setBusy('');}
  }

  function resetConnection() {
    operation.current++; requestController.current?.abort();
    setCatalog(null); setCourseId(''); setExamId(''); setResult(null); setError(''); setNotice('');
    setBusy('');
  }

  async function request(query = '', body, fresh = false) {
    const controller = new AbortController();
    requestController.current?.abort();
    requestController.current = controller;
    const key = JSON.stringify([platform, credential, query, body]);
    const saved = cache.current.get(key);
    if (!fresh && saved && Date.now() - saved.at < 30000) return saved.data;
    const headers = {'Content-Type': 'application/json'};
    if (credential.trim()) headers[platforms[platform].header] = credential.trim();
    const response = await fetch(`/api/${platform}-outlet${query}`, {
      method: body ? 'POST' : 'GET', headers,
      body: body ? JSON.stringify(body) : undefined, signal: controller.signal,
    });
    const data = await response.json().catch(() => { throw new Error('Online imports require the Vercel server. For local testing, run npx vercel dev.'); });
    if (!response.ok) throw new Error(data.error || 'LMS connection failed.');
    if (controller.signal.aborted) throw new DOMException('Cancelled', 'AbortError');
    if (cache.current.size > 24) cache.current.delete(cache.current.keys().next().value);
    cache.current.set(key, {at: Date.now(), data});
    return data;
  }

  async function connect(selectedCourse = '', fresh = false) {
    if (fresh) cache.current.clear();
    const version = ++operation.current;
    setBusy('connect'); setError(''); setNotice(''); setResult(null);
    setCourseId(selectedCourse); setExamId('');
    try {
      const params = new URLSearchParams();
      if (selectedCourse) params.set('courseId', selectedCourse);
      if (fresh) params.set('refresh', '1');
      const data = await request(params.size ? `?${params}` : '', undefined, fresh);
      if (version !== operation.current) return;
      setCatalog(data); setCourseId(selectedCourse);
      const first = fresh ? data.exams.find(exam => exam.id === examId) || data.exams[0] : data.exams[0];
      setExamId(first?.id || ''); setFormat(first?.format || 'MCQ');
      if (first) await fetchResults(first, first.format, data, selectedCourse, fresh);
    } catch (error) { if (version === operation.current && error.name !== 'AbortError') setError(error.message); }
    finally { if (version === operation.current) setBusy(''); }
  }

  function loadRows(rows, chosenIdentifier, exam, sourceCatalog = catalog, selectedCourse = courseId) {
    onImport({...onlineImageData(rows, chosenIdentifier), examTitle: exam?.title || 'Online exam', courseTitle: sourceCatalog?.courses.find(course => course.id === selectedCourse)?.title || '', platform: platforms[platform].name});
    setNotice(`Loaded ${rows.length} LMS rows into Image Maker.`);
  }

  async function fetchResults(exam, selectedFormat = exam?.format || 'MCQ', sourceCatalog = catalog, selectedCourse = courseId, fresh = false) {
    const version = ++operation.current;
    if (!exam) {requestController.current?.abort(); setResult(null); setBusy(''); return;}
    setExamId(exam.id); setFormat(selectedFormat);
    setBusy('results'); setError(''); setNotice(''); setResult(null);
    try {
      const data = await request('', {examId: exam.id, format: selectedFormat, ...(exam.kind ? {kind: exam.kind} : {})}, fresh);
      if (version !== operation.current) return;
      if (!data.rows?.length) throw new Error(data.excludedUnmatched ? `ওয়েবসাইটে নাম পাওয়া যায়নি—${data.excludedUnmatched}টি OMR entry বাদ দেওয়া হয়েছে।` : 'This exam has no result rows yet.');
      setResult(data.rows);
      const chosen = data.rows.some(row => row.roll) ? 'roll' : data.rows.some(row => row.studentId) ? 'studentId' : 'phone';
      setIdentifier(chosen); loadRows(data.rows, chosen, exam, sourceCatalog, selectedCourse);
      if (data.excludedUnmatched) setNotice(`Loaded ${data.rows.length} LMS rows · ওয়েবসাইটে নাম নেই এমন ${data.excludedUnmatched}টি entry বাদ।`);
    } catch (error) { if (version === operation.current && error.name !== 'AbortError') setError(error.message); }
    finally { if (version === operation.current) setBusy(''); }
  }

  const preview = result ? onlineImageData(result, identifier) : null;
  const missing = result?.filter(row => !row[identifier]).length || 0;

  return <section className="control-panel online-image-outlet" aria-label="Online LMS result import">
    <div className="online-outlet-heading"><div className="online-outlet-title"><span className="online-outlet-icon"><CloudDownload size={22} /></span><div><h2>Import from your LMS</h2><p>Choose an exam and bring its results straight into your design.</p></div></div><span className="online-outlet-status"><span />{catalog ? 'Connected' : 'Ready to connect'}</span></div>
    {checkingLogin ? <p role="status">Checking saved login…</p> : !authenticated ? <form onSubmit={login}>
      <label>LMS password<input type="password" autoComplete="current-password" value={password} onChange={event => setPassword(event.target.value)} placeholder="Password দিন" required /></label>
      <p>একবার login করলে এই browser-এ ১৮০ দিন মনে থাকবে। LMS connection cloud-এ রাখা আছে।</p>
      <button className="primary-button online-connect-button" disabled={!!busy}>{busy === 'login' ? 'Logging in…' : 'Login'}</button>
    </form> : <fieldset disabled={busy === 'login' || busy === 'logout'}>
      <div className="online-connect-row"><small>Login saved on this browser</small><button className="secondary-button" onClick={logout}>Logout</button></div>
      <div className="online-connect-row">
      <div className="online-platforms" role="group" aria-label="LMS platform">{Object.entries(platforms).map(([id, item]) => <button key={id} aria-pressed={platform === id} className={platform === id ? 'online-platform-active' : ''} onClick={() => {setPlatform(id); setCredential(''); resetConnection();}}>{item.name}</button>)}</div>
      <button className="primary-button online-connect-button" disabled={busy === 'connect'} onClick={() => connect(courseId, true)}><Link2 size={16} />{busy === 'connect' ? 'Connecting…' : 'Refresh exams & results'}</button>
      </div>
      <details className="online-settings"><summary>Advanced connection settings</summary>
        <label>{platform === 'chemshifu' ? 'Session cookies' : 'Admin token'}<input type="password" autoComplete="off" value={credential} onChange={event => {setCredential(event.target.value); resetConnection();}} placeholder={platforms[platform].hint} /></label>
        <small>Cloud connection is used automatically. Optional credential overrides stay in this tab’s memory until reload.</small>
      </details>
      {catalog && <>
        <p className="online-connected" role="status">Connected{catalog.manager ? ` · ${catalog.manager}` : ''} · {catalog.exams.length} exams</p>
        <div className="online-exam-fields">
        <label>Course<select value={courseId} onChange={event => connect(event.target.value)}>
          <option value="">All available courses</option>
          {catalog.courses.map(course => <option key={course.id} value={course.id}>{course.title}</option>)}
        </select></label>
        <label>Exam<select disabled={busy === 'connect'} value={examId} onChange={event => fetchResults(catalog.exams.find(exam => exam.id === event.target.value))}><option value="">Select exam</option>{catalog.exams.map(exam => <option key={exam.id} value={exam.id}>{exam.title}</option>)}</select></label>
        {platform === 'apar' && <label>Exam format<select value={format} onChange={event => fetchResults(catalog.exams.find(exam => exam.id === examId), event.target.value)}><option>MCQ</option><option>Written</option></select></label>}
        </div>
      </>}
      {busy && <p role="status">{busy === 'results' ? 'Loading selected exam into Image Maker…' : 'Loading exam list…'}</p>}
      {preview && <>
        <label>Display identifier<select value={identifier} onChange={event => {setIdentifier(event.target.value); loadRows(result, event.target.value, catalog.exams.find(exam => exam.id === examId));}}><option value="roll">Roll</option><option value="studentId">Student ID</option><option value="phone">Phone</option></select></label>
        {missing > 0 && <p className="online-warning">{missing} rows have no {preview.headers[1]}. Those cells will stay blank.</p>}
        <small>Exam selection automatically updates the editable table and design below.</small>
      </>}
    </fieldset>}
    {error && <p role="alert" className="online-error">{error}</p>}
    {notice && <p role="status" className="online-connected">{notice}</p>}
  </section>;
}
