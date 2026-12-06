import { useCallback, useEffect, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import Editor from '@monaco-editor/react';
import { AlertTriangle, CheckCircle2, Clock3, LockKeyhole, ShieldAlert } from 'lucide-react';
import { API_BASE, authHeaders } from '../../lib/api';
import { Loader } from '../../components/ui/Loader';
import { useAuth } from '../../contexts/AuthContext';

const aptitudeQuestions = [
  { prompt: 'What number comes next: 2, 6, 12, 20, 30, …?', options: ['36', '40', '42', '44'] },
  { prompt: 'All glims are norks. Some norks are blims. Can we conclude that some glims are blims?', options: ['Yes', 'No', 'Cannot be determined', 'Only if all norks are blims'] },
  { prompt: 'Five machines make five parts in five minutes. How long do 100 machines take to make 100 parts?', options: ['5 minutes', '20 minutes', '100 minutes', '1 minute'] },
  { prompt: 'A group is split in a 3:5 ratio. If there are 40 people, how many are in the smaller group?', options: ['10', '15', '20', '25'] },
  { prompt: 'What is 15% of 200?', options: ['20', '25', '30', '35'] },
];

interface AssessmentQuestion {
  id: number;
  problem_key: string;
  title: string;
  difficulty: string;
  target_function: string;
  description: string;
  examples: { input?: string; output?: string }[];
  constraints: string[];
  starter_code: Record<string, string>;
}

interface AssessmentSession {
  assessment_id: string;
  candidate_name: string;
  candidate_email: string;
  status: 'pending' | 'in_progress' | 'completed' | 'cancelled';
  current_section: 'coding' | 'aptitude' | null;
  current_problem_index: number;
  question_count: number;
  question: AssessmentQuestion | null;
  deadline_at: string | null;
  remaining_seconds: number | null;
  aptitude: boolean;
  aptitude_completed: boolean;
  integrity_violation_count: number;
  max_integrity_violations: number;
  score: number | null;
}

type ViolationType = 'page_refresh' | 'tab_hidden' | 'fullscreen_exit';

const languageNames: Record<string, string> = {
  python3: 'Python 3', javascript: 'JavaScript', java: 'Java', cpp: 'C++', c: 'C',
};

function setAssessmentLock(id: string, active: boolean) {
  try {
    if (active) localStorage.setItem('playlogix-active-assessment', id);
    else if (localStorage.getItem('playlogix-active-assessment') === id) localStorage.removeItem('playlogix-active-assessment');
    window.dispatchEvent(new Event('playlogix-assessment-lock-change'));
  } catch { /* the assessment still runs if storage is unavailable */ }
}

function formatTime(totalSeconds: number) {
  const safe = Math.max(0, totalSeconds);
  return `${Math.floor(safe / 60).toString().padStart(2, '0')}:${(safe % 60).toString().padStart(2, '0')}`;
}

function parseError(body: unknown, fallback: string) {
  return typeof body === 'object' && body !== null && 'detail' in body && typeof body.detail === 'string'
    ? body.detail
    : fallback;
}

export function AssessmentPage() {
  const { id = '' } = useParams<{ id: string }>();
  const { logout } = useAuth();
  const [session, setSession] = useState<AssessmentSession | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [starting, setStarting] = useState(false);
  const [guidelinesAccepted, setGuidelinesAccepted] = useState(false);
  const [language, setLanguage] = useState('python3');
  const [code, setCode] = useState('');
  const [answers, setAnswers] = useState<number[]>(() => {
    try {
      const stored = sessionStorage.getItem(`playlogix-assessment-${id}-aptitude`);
      return stored ? JSON.parse(stored) as number[] : Array(aptitudeQuestions.length).fill(-1);
    } catch { return Array(aptitudeQuestions.length).fill(-1); }
  });
  const [evaluating, setEvaluating] = useState(false);
  const [lastResult, setLastResult] = useState<{ pass_percentage: number; submission_type: 'run' | 'submit' } | null>(null);
  const [submitted, setSubmitted] = useState(false);
  const [submittingAptitude, setSubmittingAptitude] = useState(false);
  const [now, setNow] = useState(Date.now());
  const [needsFullscreen, setNeedsFullscreen] = useState(false);
  const refreshViolationReported = useRef(false);
  const violationQueue = useRef<Promise<void>>(Promise.resolve());
  const deadlineRefreshPending = useRef(false);
  const hadFullscreen = useRef(false);

  const applySession = useCallback((data: AssessmentSession) => {
    setSession(data);
    if (data.status === 'in_progress' || data.status === 'pending') {
      setAssessmentLock(id, true);
      setNeedsFullscreen(data.status === 'in_progress' && !document.fullscreenElement);
    } else {
      setAssessmentLock(id, false);
      setNeedsFullscreen(false);
      if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
    }
  }, [id]);

  const loadSession = useCallback(async () => {
    const response = await fetch(`${API_BASE}/api/integrations/v1/assessment-links/${encodeURIComponent(id)}/session`, {
      headers: await authHeaders(),
    });
    const body = await response.json() as AssessmentSession | { detail?: string };
    if (!response.ok) throw new Error(parseError(body, 'Could not load this assessment.'));
    applySession(body as AssessmentSession);
    return body as AssessmentSession;
  }, [applySession, id]);

  useEffect(() => {
    let cancelled = false;
    loadSession()
      .catch((loadError: unknown) => {
        if (!cancelled) setError(loadError instanceof Error ? loadError.message : 'Could not load this assessment.');
      })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [loadSession]);

  const reportViolation = useCallback((eventType: ViolationType) => {
    violationQueue.current = violationQueue.current.then(async () => {
      try {
        const response = await fetch(`${API_BASE}/api/integrations/v1/assessment-links/${encodeURIComponent(id)}/integrity-violations`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...(await authHeaders()) },
          body: JSON.stringify({ event_id: crypto.randomUUID(), event_type: eventType }),
          keepalive: true,
        });
        const body = await response.json() as AssessmentSession | { detail?: string };
        if (!response.ok) throw new Error(parseError(body, 'Could not record the assessment warning.'));
        applySession(body as AssessmentSession);
      } catch (violationError) {
        setError(violationError instanceof Error ? violationError.message : 'Could not record the assessment warning.');
      }
    });
  }, [applySession, id]);

  useEffect(() => {
    if (session?.status !== 'in_progress') return;
    let focusIncidentOpen = false;
    if (!refreshViolationReported.current) {
      const navigation = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined;
      if (navigation?.type === 'reload') {
        refreshViolationReported.current = true;
        reportViolation('page_refresh');
      }
    }

    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        focusIncidentOpen = false;
        return;
      }
      if (!focusIncidentOpen) {
        focusIncidentOpen = true;
        reportViolation('tab_hidden');
      }
    };
    const onFullscreenChange = () => {
      const active = Boolean(document.fullscreenElement);
      setNeedsFullscreen(!active);
      if (active) {
        hadFullscreen.current = true;
        focusIncidentOpen = false;
      } else if (hadFullscreen.current && document.visibilityState === 'visible' && !focusIncidentOpen) {
        focusIncidentOpen = true;
        reportViolation('fullscreen_exit');
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    document.addEventListener('fullscreenchange', onFullscreenChange);
    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange);
      document.removeEventListener('fullscreenchange', onFullscreenChange);
    };
  }, [reportViolation, session?.status]);

  useEffect(() => {
    if (session?.status !== 'in_progress') return;
    const warnBeforeLeave = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warnBeforeLeave);
    return () => window.removeEventListener('beforeunload', warnBeforeLeave);
  }, [session?.status]);

  useEffect(() => {
    const preventClipboard = (event: Event) => { event.preventDefault(); event.stopPropagation(); };
    const preventClipboardShortcuts = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && ['c', 'x', 'v'].includes(event.key.toLowerCase())) preventClipboard(event);
    };
    document.addEventListener('copy', preventClipboard, true);
    document.addEventListener('cut', preventClipboard, true);
    document.addEventListener('paste', preventClipboard, true);
    document.addEventListener('contextmenu', preventClipboard, true);
    document.addEventListener('keydown', preventClipboardShortcuts, true);
    return () => {
      document.removeEventListener('copy', preventClipboard, true);
      document.removeEventListener('cut', preventClipboard, true);
      document.removeEventListener('paste', preventClipboard, true);
      document.removeEventListener('contextmenu', preventClipboard, true);
      document.removeEventListener('keydown', preventClipboardShortcuts, true);
    };
  }, []);

  useEffect(() => {
    if (session?.status !== 'in_progress') return;
    const interval = window.setInterval(() => {
      const currentTime = Date.now();
      setNow(currentTime);
      if (session.deadline_at && currentTime >= new Date(session.deadline_at).getTime() && !deadlineRefreshPending.current) {
        deadlineRefreshPending.current = true;
        loadSession()
          .catch((loadError: unknown) => setError(loadError instanceof Error ? loadError.message : 'Could not update the timer.'))
          .finally(() => { deadlineRefreshPending.current = false; });
      }
    }, 1000);
    return () => window.clearInterval(interval);
  }, [loadSession, session?.deadline_at, session?.status]);

  useEffect(() => {
    const question = session?.question;
    if (!question) return;
    const available = Object.keys(question.starter_code ?? {});
    const savedLanguage = sessionStorage.getItem(`playlogix-assessment-${id}-${question.id}-language`);
    const initialLanguage = savedLanguage && question.starter_code[savedLanguage]
      ? savedLanguage
      : question.starter_code.python3 ? 'python3' : available[0] ?? 'python3';
    const savedCode = sessionStorage.getItem(`playlogix-assessment-${id}-${question.id}-code`);
    setLanguage(initialLanguage);
    setCode(savedCode ?? question.starter_code[initialLanguage] ?? '');
    setLastResult(null);
    setSubmitted(false);
  }, [id, session?.question?.id]);

  const enterFullscreen = async () => {
    if (document.fullscreenElement) return true;
    if (!document.documentElement.requestFullscreen) {
      setError('Use a desktop browser with full-screen support to take this assessment.');
      return false;
    }
    try {
      await document.documentElement.requestFullscreen();
      hadFullscreen.current = true;
      setNeedsFullscreen(false);
      return true;
    } catch {
      setError('Allow full-screen mode before starting or resuming the assessment.');
      return false;
    }
  };

  const startAssessment = async () => {
    setStarting(true);
    setError('');
    const fullscreen = await enterFullscreen();
    if (!fullscreen) { setStarting(false); return; }
    try {
      const response = await fetch(`${API_BASE}/api/integrations/v1/assessment-links/${encodeURIComponent(id)}/start`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(await authHeaders()) },
        body: JSON.stringify({ guidelines_accepted: true }),
      });
      const body = await response.json() as AssessmentSession | { detail?: string };
      if (!response.ok) throw new Error(parseError(body, 'Could not start the assessment.'));
      applySession(body as AssessmentSession);
    } catch (startError) {
      if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
      setError(startError instanceof Error ? startError.message : 'Could not start the assessment.');
    } finally {
      setStarting(false);
    }
  };

  const evaluateCode = async (submissionType: 'run' | 'submit') => {
    if (!session?.question) return;
    setEvaluating(true);
    setError('');
    setLastResult(null);
    try {
      const form = new FormData();
      form.append('problem_key', session.question.problem_key);
      form.append('user_code', code);
      form.append('language', language);
      form.append('assessment_id', id);
      form.append('evaluation_type', submissionType);
      const response = await fetch(`${API_BASE}/api/evaluate`, {
        method: 'POST', headers: await authHeaders(), body: form,
      });
      const body = await response.json() as { detail?: string; problem_title?: string; pass_percentage?: number; submission_type?: 'run' | 'submit' };
      if (!response.ok) {
        if (response.status === 409) await loadSession();
        throw new Error(body.detail ?? 'Code evaluation failed.');
      }
      setLastResult({ pass_percentage: body.pass_percentage ?? 0, submission_type: submissionType });
      if (submissionType === 'submit') setSubmitted(true);
    } catch (evaluationError) {
      setError(evaluationError instanceof Error ? evaluationError.message : 'Code evaluation failed.');
    } finally {
      setEvaluating(false);
    }
  };

  const advanceQuestion = async () => {
    setError('');
    try {
      const response = await fetch(`${API_BASE}/api/integrations/v1/assessment-links/${encodeURIComponent(id)}/advance`, {
        method: 'POST', headers: await authHeaders(),
      });
      const body = await response.json() as AssessmentSession | { detail?: string };
      if (!response.ok) throw new Error(parseError(body, 'Could not continue the assessment.'));
      applySession(body as AssessmentSession);
    } catch (advanceError) {
      setError(advanceError instanceof Error ? advanceError.message : 'Could not continue the assessment.');
    }
  };

  const submitAptitude = async () => {
    setSubmittingAptitude(true);
    setError('');
    try {
      const response = await fetch(`${API_BASE}/api/integrations/v1/assessment-links/${encodeURIComponent(id)}/aptitude`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(await authHeaders()) },
        body: JSON.stringify({ answers }),
      });
      const body = await response.json() as AssessmentSession & { detail?: string };
      if (!response.ok) throw new Error(body.detail ?? 'Could not submit aptitude answers.');
      applySession(body);
      sessionStorage.removeItem(`playlogix-assessment-${id}-aptitude`);
    } catch (aptitudeError) {
      setError(aptitudeError instanceof Error ? aptitudeError.message : 'Could not submit aptitude answers.');
      if (session?.deadline_at && Date.now() >= new Date(session.deadline_at).getTime()) void loadSession();
    } finally {
      setSubmittingAptitude(false);
    }
  };

  const updateCode = (value: string) => {
    setCode(value);
    if (session?.question) sessionStorage.setItem(`playlogix-assessment-${id}-${session.question.id}-code`, value);
  };

  const updateLanguage = (value: string) => {
    setLanguage(value);
    if (session?.question) {
      sessionStorage.setItem(`playlogix-assessment-${id}-${session.question.id}-language`, value);
      const starter = session.question.starter_code[value] ?? '';
      sessionStorage.setItem(`playlogix-assessment-${id}-${session.question.id}-code`, starter);
      setCode(starter);
    }
  };

  const updateAnswer = (index: number, answer: number) => {
    setAnswers((current) => {
      const next = current.map((value, answerIndex) => answerIndex === index ? answer : value);
      sessionStorage.setItem(`playlogix-assessment-${id}-aptitude`, JSON.stringify(next));
      return next;
    });
  };

  if (loading) return <Loader fullScreen label="Loading secure assessment…" />;
  if (!session) return (
    <main className="flex min-h-screen items-center justify-center bg-[#090a10] px-5 text-white">
      <section className="max-w-lg rounded-2xl border border-white/10 bg-[#11131b] p-8 text-center shadow-2xl">
        <AlertTriangle className="mx-auto h-10 w-10 text-amber-300" />
        <h1 className="mt-4 text-2xl font-bold">Assessment unavailable</h1>
        <p className="mt-3 text-sm leading-6 text-white/70">{error || 'This assessment link is invalid.'}</p>
        {error.includes('invited to this assessment') && <button onClick={() => void logout()} className="mt-5 rounded-lg bg-violet-600 px-4 py-3 font-semibold hover:bg-violet-500">Sign out and use the invited account</button>}
      </section>
    </main>
  );
  if (session.status === 'cancelled') {
    return <AssessmentMessage title="Assessment cancelled" message={`This attempt reached ${session.max_integrity_violations} integrity violations. Contact your assessment administrator.`} icon="warning" />;
  }
  if (session.status === 'completed') {
    return <AssessmentMessage title="Assessment finished" message="Your assessment is finished. You can close this tab now." score={session.score} />;
  }

  const remaining = session.deadline_at
    ? Math.max(0, Math.ceil((new Date(session.deadline_at).getTime() - now) / 1000))
    : null;
  const activeQuestion = session.question;

  return (
    <main className="min-h-screen h-screen overflow-hidden bg-[#090a10] text-white select-none" onCopy={(event) => event.preventDefault()} onCut={(event) => event.preventDefault()} onPaste={(event) => event.preventDefault()} onContextMenu={(event) => event.preventDefault()}>
      <header className="h-16 border-b border-white/10 bg-[#11131b] px-5 flex items-center justify-between gap-4">
        <div className="min-w-0"><p className="text-[11px] uppercase tracking-[0.2em] text-violet-300">PlayLogix · Assessment session</p><p className="truncate text-sm text-white/65">{session.candidate_name} · {session.candidate_email}</p></div>
        <div className="flex shrink-0 items-center gap-4">
          <div className="hidden items-center gap-2 text-xs text-emerald-300 sm:flex"><LockKeyhole size={15} /> Secure test session</div>
          {session.status === 'in_progress' && remaining !== null && <div className={`flex items-center gap-2 rounded-lg px-3 py-2 font-mono text-lg font-bold tabular-nums ${remaining <= 60 ? 'bg-rose-500/15 text-rose-300' : 'bg-white/5 text-white'}`} aria-live="polite"><Clock3 size={17} />{formatTime(remaining)}</div>}
        </div>
      </header>

      {session.integrity_violation_count > 0 && <div role="alert" className="flex items-center justify-center gap-2 border-b border-amber-500/30 bg-amber-500/10 px-4 py-2 text-sm text-amber-200"><AlertTriangle size={16} /> Warning {session.integrity_violation_count} of {session.max_integrity_violations}: stay on this page. The fifth violation cancels the attempt.</div>}
      {error && <div role="alert" className="mx-5 mt-3 rounded-lg border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-200">{error}</div>}

      {session.status === 'pending' && (
        <section className="mx-auto flex h-[calc(100vh-4rem)] max-w-3xl items-center px-5 py-8">
          <div className="w-full rounded-2xl border border-white/10 bg-[#11131b] p-7 shadow-2xl sm:p-10">
            <div className="mb-6 flex h-12 w-12 items-center justify-center rounded-xl bg-violet-500/15 text-violet-300"><ShieldAlert /></div>
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-violet-300">Before you begin</p>
            <h1 className="mt-2 text-3xl font-bold">Assessment guidelines</h1>
            <p className="mt-2 text-white/60">This attempt is assigned to {session.candidate_name}. After you start, it is bound to your account and the timer continues if you reload.</p>
            <div className="mt-7 grid gap-5 text-sm leading-6 sm:grid-cols-2">
              <section className="rounded-xl border border-emerald-500/20 bg-emerald-500/[0.04] p-4" aria-labelledby="assessment-do-title">
                <h2 id="assessment-do-title" className="font-semibold text-emerald-300">What to do</h2>
                <ul className="mt-2 list-disc space-y-2 pl-5 text-white/80">
                  <li>Work independently and answer using the editor and controls on this page.</li>
                  <li>Manage your time: each coding question gets 30 minutes; all five aptitude questions share 5 minutes.</li>
                  <li>Stay in this tab and keep full-screen on until you submit or finish.</li>
                  <li>If a technical problem occurs, contact your assessment administrator.</li>
                </ul>
              </section>
              <section className="rounded-xl border border-rose-500/20 bg-rose-500/[0.04] p-4" aria-labelledby="assessment-dont-title">
                <h2 id="assessment-dont-title" className="font-semibold text-rose-300">What not to do</h2>
                <ul className="mt-2 list-disc space-y-2 pl-5 text-white/80">
                  <li>Do not use AI assistants, search engines, outside websites, other people, or another device for answers.</li>
                  <li>Do not copy, cut, paste, refresh, switch tabs, or exit full-screen during the attempt.</li>
                  <li>Each refresh, tab switch, or full-screen exit is recorded and warned. The fifth violation cancels the attempt.</li>
                </ul>
              </section>
            </div>
            <p className="mt-4 text-xs leading-5 text-white/45">Browser checks detect common interruptions. They cannot monitor activity on another device or guarantee that a candidate has not used one.</p>
            <label className="mt-6 flex cursor-pointer items-start gap-3 rounded-xl border border-white/10 bg-white/[0.03] p-4 text-sm leading-6 text-white/80">
              <input type="checkbox" checked={guidelinesAccepted} onChange={(event) => setGuidelinesAccepted(event.target.checked)} className="mt-1 h-4 w-4 shrink-0 accent-violet-500" />
              <span>I have read and agree to follow these assessment guidelines.</span>
            </label>
            <button onClick={() => void startAssessment()} disabled={starting || !guidelinesAccepted} className="mt-4 w-full rounded-xl bg-violet-600 px-5 py-3 font-semibold transition hover:bg-violet-500 disabled:cursor-not-allowed disabled:opacity-50">{starting ? 'Starting…' : 'Agree and start assessment'}</button>
          </div>
        </section>
      )}

      {session.status === 'in_progress' && needsFullscreen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/90 p-5">
          <section className="max-w-md rounded-2xl border border-white/10 bg-[#151722] p-7 text-center">
            <LockKeyhole className="mx-auto h-9 w-9 text-violet-300" />
            <h2 className="mt-4 text-xl font-semibold">Return to full-screen testing</h2>
            <p className="mt-2 text-sm leading-6 text-white/65">Your timer kept running. Select below to continue where you left off.</p>
            <button onClick={() => void enterFullscreen()} className="mt-5 w-full rounded-lg bg-violet-600 px-4 py-3 font-semibold hover:bg-violet-500">Resume assessment</button>
          </section>
        </div>
      )}

      {session.status === 'in_progress' && session.current_section === 'coding' && activeQuestion && (
        <section className="grid h-[calc(100vh-4rem)] min-h-0 grid-cols-1 grid-rows-[minmax(0,0.45fr)_minmax(0,0.55fr)] lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)] lg:grid-rows-1">
          <article className="overflow-y-auto border-b border-white/10 px-5 py-6 lg:border-b-0 lg:border-r lg:px-8">
            <div className="flex items-center justify-between gap-3"><span className="text-xs font-semibold uppercase tracking-widest text-violet-300">Coding question {session.current_problem_index + 1} of {session.question_count}</span><span className="rounded-full bg-amber-400/10 px-3 py-1 text-xs font-medium text-amber-200">{activeQuestion.difficulty}</span></div>
            <h1 className="mt-3 text-2xl font-bold">{activeQuestion.title}</h1>
            <div className="mt-5 whitespace-pre-wrap text-sm leading-7 text-white/75">{activeQuestion.description}</div>
            {activeQuestion.examples.length > 0 && <div className="mt-6 space-y-3"><h2 className="text-sm font-semibold text-white">Examples</h2>{activeQuestion.examples.map((example, index) => <div key={index} className="rounded-lg border border-white/10 bg-white/[0.03] p-4 font-mono text-xs leading-6"><div><span className="text-white/45">Input: </span>{example.input ?? ''}</div><div><span className="text-white/45">Output: </span>{example.output ?? ''}</div></div>)}</div>}
            {activeQuestion.constraints.length > 0 && <div className="mt-6"><h2 className="text-sm font-semibold">Constraints</h2><ul className="mt-2 list-disc space-y-1 pl-5 text-xs text-white/65">{activeQuestion.constraints.map((constraint, index) => <li key={index}>{constraint}</li>)}</ul></div>}
            {lastResult && <div role="status" className="mt-6 rounded-lg border border-white/10 bg-white/[0.04] p-4 text-sm"><p className="font-semibold">{lastResult.submission_type === 'submit' ? 'Submission recorded' : 'Run complete'} · {Math.round(lastResult.pass_percentage)}%</p><p className="mt-1 text-xs text-white/55">Hidden test details are not displayed during an assessment.</p></div>}
          </article>

          <div className="flex min-h-0 flex-col bg-[#0d0f16]">
            <div className="flex h-12 shrink-0 items-center justify-between border-b border-white/10 px-4"><span className="text-xs font-medium text-white/60">Solution editor</span><label className="sr-only" htmlFor="assessment-language">Programming language</label><select id="assessment-language" value={language} onChange={(event) => updateLanguage(event.target.value)} className="rounded-md border border-white/10 bg-[#181a24] px-3 py-1.5 text-xs text-white">{Object.keys(activeQuestion.starter_code).map((availableLanguage) => <option value={availableLanguage} key={availableLanguage}>{languageNames[availableLanguage] ?? availableLanguage}</option>)}</select></div>
            <div className="min-h-0 flex-1"><Editor height="100%" language={language === 'python3' ? 'python' : language === 'cpp' ? 'cpp' : language} value={code} onChange={(value) => updateCode(value ?? '')} theme="vs-dark" options={{ minimap: { enabled: false }, automaticLayout: true, fontSize: 14, contextmenu: false, readOnly: false, scrollBeyondLastLine: false, tabSize: 4, wordWrap: 'on', padding: { top: 14 } }} /></div>
            <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-t border-white/10 px-4 py-3">
              <p className="text-xs text-white/45">Ctrl/Cmd+C, X, and V are disabled.</p>
              <div className="flex gap-2"><button onClick={() => void evaluateCode('run')} disabled={evaluating} className="rounded-lg border border-white/15 px-4 py-2 text-sm font-medium hover:bg-white/5 disabled:opacity-50">{evaluating ? 'Running…' : 'Run'}</button><button onClick={() => void evaluateCode('submit')} disabled={evaluating} className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold hover:bg-emerald-500 disabled:opacity-50">{evaluating ? 'Submitting…' : submitted ? 'Submit again' : 'Submit'}</button><button onClick={() => void advanceQuestion()} disabled={evaluating} className="rounded-lg bg-violet-600 px-4 py-2 text-sm font-semibold hover:bg-violet-500 disabled:opacity-50">{session.current_problem_index + 1 === session.question_count && !session.aptitude ? 'Finish' : 'Next'}</button></div>
            </div>
          </div>
        </section>
      )}

      {session.status === 'in_progress' && session.current_section === 'aptitude' && (
        <section className="h-[calc(100vh-4rem)] overflow-y-auto px-5 py-6">
          <div className="mx-auto max-w-3xl">
            <p className="text-xs font-semibold uppercase tracking-widest text-violet-300">Aptitude section · 5 minutes total</p>
            <h1 className="mt-2 text-2xl font-bold">Answer all five questions</h1>
            <p className="mt-1 text-sm text-white/60">The timer is shared across the entire section. You can spend the time as you choose.</p>
            <div className="mt-6 space-y-4">{aptitudeQuestions.map((question, questionIndex) => <fieldset key={question.prompt} className="rounded-xl border border-white/10 bg-[#11131b] p-5"><legend className="px-2 text-sm font-semibold">{questionIndex + 1}. {question.prompt}</legend><div className="mt-3 grid gap-2 sm:grid-cols-2">{question.options.map((option, optionIndex) => <label key={option} className={`flex cursor-pointer items-center gap-3 rounded-lg border px-3 py-3 text-sm ${answers[questionIndex] === optionIndex ? 'border-violet-400 bg-violet-500/10' : 'border-white/10 bg-white/[0.02]'}`}><input type="radio" name={`aptitude-${questionIndex}`} checked={answers[questionIndex] === optionIndex} onChange={() => updateAnswer(questionIndex, optionIndex)} />{option}</label>)}</div></fieldset>)}</div>
            <button onClick={() => void submitAptitude()} disabled={submittingAptitude || answers.some((answer) => answer < 0)} className="mt-6 w-full rounded-xl bg-violet-600 px-5 py-3 font-semibold hover:bg-violet-500 disabled:opacity-50">{submittingAptitude ? 'Submitting…' : 'Submit aptitude answers and finish'}</button>
          </div>
        </section>
      )}
    </main>
  );
}

function AssessmentMessage({ title, message, icon, score }: { title: string; message: string; icon?: 'warning'; score?: number | null }) {
  return <main className="flex min-h-screen items-center justify-center bg-[#090a10] px-5 text-white"><section className="max-w-lg rounded-2xl border border-white/10 bg-[#11131b] p-8 text-center shadow-2xl">{icon === 'warning' ? <AlertTriangle className="mx-auto h-10 w-10 text-amber-300" /> : <CheckCircle2 className="mx-auto h-10 w-10 text-emerald-300" />}<h1 className="mt-4 text-2xl font-bold">{title}</h1><p className="mt-3 text-sm leading-6 text-white/70">{message}</p>{score !== undefined && score !== null && <p className="mt-4 text-lg font-semibold">Score: {score}/100</p>}</section></main>;
}
