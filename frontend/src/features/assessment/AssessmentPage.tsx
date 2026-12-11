import { useCallback, useEffect, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import Editor from '@monaco-editor/react';
import { AlertTriangle, CheckCircle2, Clock3, LockKeyhole, ShieldAlert } from 'lucide-react';
import { API_BASE, authHeaders } from '../../lib/api';
import { Loader } from '../../components/ui/Loader';
import { useAuth } from '../../contexts/AuthContext';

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

interface AssessmentAptitudeQuestion {
  id: string;
  prompt: string;
  options: string[];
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
  aptitude_questions: AssessmentAptitudeQuestion[];
  aptitude_completed: boolean;
  integrity_violation_count: number;
  max_integrity_violations: number;
}

interface AssessmentTestResult {
  input: unknown;
  expected?: string;
  actual?: string | null;
  status?: string;
  passed: boolean;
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
  const [answers, setAnswers] = useState<number[]>(Array(5).fill(-1));
  const [aptitudeQuestionIndex, setAptitudeQuestionIndex] = useState(0);
  const [evaluating, setEvaluating] = useState(false);
  const [lastResult, setLastResult] = useState<AssessmentTestResult[] | null>(null);
  const [submitted, setSubmitted] = useState(false);
  const [submissionMessage, setSubmissionMessage] = useState('');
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
    setSubmissionMessage('');
  }, [id, session?.question?.id]);

  const aptitudeQuestionOrderKey = session?.aptitude_questions.map((question) => question.id).join('|') ?? '';
  const aptitudeQuestionCount = session?.aptitude_questions.length ?? 0;
  useEffect(() => {
    if (!aptitudeQuestionCount) return;
    const storageKey = `playlogix-assessment-${id}-aptitude-${aptitudeQuestionOrderKey}`;
    try {
      const stored = sessionStorage.getItem(storageKey);
      const restored = stored ? JSON.parse(stored) as unknown : null;
      const valid = Array.isArray(restored)
        && restored.length === aptitudeQuestionCount
        && restored.every((answer) => Number.isInteger(answer) && answer >= -1 && answer <= 3);
      setAnswers(valid ? restored as number[] : Array(aptitudeQuestionCount).fill(-1));
    } catch {
      setAnswers(Array(aptitudeQuestionCount).fill(-1));
    }
    setAptitudeQuestionIndex(0);
  }, [id, aptitudeQuestionCount, aptitudeQuestionOrderKey]);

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
    setSubmissionMessage('');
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
      const body = await response.json() as { detail?: string; test_results?: AssessmentTestResult[]; submission_received?: boolean };
      if (!response.ok) {
        if (response.status === 409) await loadSession();
        throw new Error(body.detail ?? 'Code evaluation failed.');
      }
      if (submissionType === 'run') setLastResult(body.test_results ?? []);
      else {
        setLastResult(null);
        setSubmitted(true);
        setSubmissionMessage(body.submission_received
          ? 'Your submission was received and recorded. You can continue to the next question.'
          : 'Your submission was received. You can continue to the next question.');
      }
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
      sessionStorage.removeItem(`playlogix-assessment-${id}-aptitude-${aptitudeQuestionOrderKey}`);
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
      sessionStorage.setItem(`playlogix-assessment-${id}-aptitude-${aptitudeQuestionOrderKey}`, JSON.stringify(next));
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
    return <AssessmentMessage title="Assessment finished" message="Your assessment is finished. You can close this tab now." />;
  }

  const remaining = session.deadline_at
    ? Math.max(0, Math.ceil((new Date(session.deadline_at).getTime() - now) / 1000))
    : null;
  const activeQuestion = session.question;
  const aptitudeQuestions = session.aptitude_questions;
  const answeredAptitudeCount = answers.filter((answer) => answer >= 0).length;

  return (
    <main className="min-h-screen h-screen overflow-hidden bg-[#090a10] text-white">
      <header className="h-16 border-b border-white/10 bg-[#11131b] px-5 flex items-center justify-between gap-4">
        <div className="min-w-0"><p className="text-[11px] uppercase tracking-[0.2em] text-violet-300">PlayLogix · Assessment session</p><p className="truncate text-sm text-white/65">{session.candidate_name} · {session.candidate_email}</p></div>
        <div className="flex shrink-0 items-center gap-4">
          <div className="hidden items-center gap-2 text-xs text-emerald-300 sm:flex"><LockKeyhole size={15} /> Secure test session</div>
          {session.status === 'in_progress' && remaining !== null && <div className={`flex items-center gap-2 rounded-lg px-3 py-2 font-mono text-lg font-bold tabular-nums ${remaining <= 60 ? 'bg-rose-500/15 text-rose-300' : 'bg-white/5 text-white'}`} aria-live="polite"><Clock3 size={17} />{formatTime(remaining)}</div>}
        </div>
      </header>

      {session.integrity_violation_count > 0 && <div role="alert" className="flex items-center justify-center gap-1.5 border-b border-amber-500/30 bg-amber-500/10 px-3 py-1 text-[11px] leading-4 text-amber-200 sm:gap-2 sm:px-4 sm:py-2 sm:text-sm"><AlertTriangle className="h-3 w-3 shrink-0 sm:h-4 sm:w-4" /> Warning {session.integrity_violation_count} of {session.max_integrity_violations}: stay on this page.<span className="hidden sm:inline"> The fifth violation cancels the attempt.</span></div>}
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
                  <li>Copy and paste are allowed in the code editor.</li>
                  <li>Manage your time: each coding question gets 30 minutes; all five aptitude questions share 5 minutes.</li>
                  <li>Stay in this tab and keep full-screen on until you submit or finish.</li>
                  <li>If a technical problem occurs, contact your assessment administrator.</li>
                </ul>
              </section>
              <section className="rounded-xl border border-rose-500/20 bg-rose-500/[0.04] p-4" aria-labelledby="assessment-dont-title">
                <h2 id="assessment-dont-title" className="font-semibold text-rose-300">What not to do</h2>
                <ul className="mt-2 list-disc space-y-2 pl-5 text-white/80">
                  <li>Do not use AI assistants, search engines, outside websites, other people, or another device for answers.</li>
                  <li>Do not refresh, switch tabs, or exit full-screen during the attempt.</li>
                  <li>Each refresh, tab switch, or full-screen exit is recorded and warned. The fifth violation cancels the attempt.</li>
                </ul>
              </section>
            </div>
            <p className="mt-4 text-xs leading-5 text-white/45">Browser checks detect page changes, but cannot monitor other devices.</p>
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
            {lastResult && <div role="status" aria-live="polite" className="mt-6 rounded-lg border border-white/10 bg-white/[0.04] p-4 text-sm">
              <h2 className="font-semibold">Run results · sample tests</h2>
              <p className="mt-1 text-xs text-white/55">Runs check up to three sample cases. Submit your solution when you are ready.</p>
              {lastResult.length === 0 ? <p className="mt-3 text-white/65">No sample test results are available.</p> : <ol className="mt-3 space-y-3">{lastResult.map((result, index) => <li key={index} className="rounded-lg border border-white/10 bg-black/20 p-3">
                <p className={`font-medium ${result.passed ? 'text-emerald-300' : 'text-rose-300'}`}>Test {index + 1}: {result.passed ? 'Passed' : 'Failed'}</p>
                <dl className="mt-2 grid gap-2 text-xs sm:grid-cols-3">
                  <div className="min-w-0"><dt className="text-white/45">Input</dt><dd className="mt-1 break-all font-mono text-white/80">{JSON.stringify(result.input)}</dd></div>
                  <div className="min-w-0"><dt className="text-white/45">Expected</dt><dd className="mt-1 break-all font-mono text-white/80">{result.expected ?? '—'}</dd></div>
                  <div className="min-w-0"><dt className="text-white/45">Your output</dt><dd className="mt-1 break-all font-mono text-white/80">{result.actual ?? result.status ?? 'No output'}</dd></div>
                </dl>
              </li>)}</ol>}
            </div>}
            {submissionMessage && <div role="status" aria-live="polite" className="mt-4 rounded-lg border border-emerald-500/25 bg-emerald-500/[0.08] p-4 text-sm text-emerald-200"><CheckCircle2 className="mr-2 inline h-4 w-4" />{submissionMessage}</div>}
          </article>

          <div className="flex min-h-0 flex-col bg-[#0d0f16]">
            <div className="flex h-12 shrink-0 items-center justify-between border-b border-white/10 px-4"><span className="text-xs font-medium text-white/60">Solution editor</span><label className="sr-only" htmlFor="assessment-language">Programming language</label><select id="assessment-language" value={language} onChange={(event) => updateLanguage(event.target.value)} className="rounded-md border border-white/10 bg-[#181a24] px-3 py-1.5 text-xs text-white">{Object.keys(activeQuestion.starter_code).map((availableLanguage) => <option value={availableLanguage} key={availableLanguage}>{languageNames[availableLanguage] ?? availableLanguage}</option>)}</select></div>
            <div className="min-h-0 flex-1"><Editor height="100%" language={language === 'python3' ? 'python' : language === 'cpp' ? 'cpp' : language} value={code} onChange={(value) => updateCode(value ?? '')} theme="vs-dark" options={{ minimap: { enabled: false }, automaticLayout: true, fontSize: 14, contextmenu: true, readOnly: false, scrollBeyondLastLine: false, tabSize: 4, wordWrap: 'on', padding: { top: 14 } }} /></div>
            <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-t border-white/10 px-4 py-3">
              <p className="text-xs text-white/45">Copy and paste are available in the editor. Run checks sample cases before submitting.</p>
              <div className="flex gap-2"><button onClick={() => void evaluateCode('run')} disabled={evaluating} className="rounded-lg border border-white/15 px-4 py-2 text-sm font-medium hover:bg-white/5 disabled:opacity-50">{evaluating ? 'Running…' : 'Run'}</button><button onClick={() => void evaluateCode('submit')} disabled={evaluating} className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold hover:bg-emerald-500 disabled:opacity-50">{evaluating ? 'Submitting…' : submitted ? 'Submit again' : 'Submit'}</button><button onClick={() => void advanceQuestion()} disabled={evaluating} className="rounded-lg bg-violet-600 px-4 py-2 text-sm font-semibold hover:bg-violet-500 disabled:opacity-50">{session.current_problem_index + 1 === session.question_count && !session.aptitude ? 'Finish' : 'Next'}</button></div>
            </div>
          </div>
        </section>
      )}

      {session.status === 'in_progress' && session.current_section === 'aptitude' && (
        <section className="h-[calc(100vh-4rem)] overflow-y-auto px-5 py-6">
          <div className="mx-auto max-w-3xl">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div>
                <p className="text-xs font-semibold uppercase tracking-widest text-violet-300">Aptitude section</p>
                <h1 className="mt-2 text-2xl font-bold">Five questions · five minutes total</h1>
                <p className="mt-1 text-sm text-white/60">Move between questions freely. The timer is shared across the section.</p>
              </div>
              <p className="rounded-lg border border-white/10 bg-white/[0.04] px-3 py-2 text-sm"><span className="font-semibold text-white">{answeredAptitudeCount}/5</span><span className="text-white/55"> answered</span></p>
            </div>

            <nav aria-label="Aptitude question navigation" className="mt-6 grid grid-cols-5 gap-2">
              {aptitudeQuestions.map((question, questionIndex) => <button key={question.prompt} type="button" onClick={() => setAptitudeQuestionIndex(questionIndex)} aria-current={aptitudeQuestionIndex === questionIndex ? 'step' : undefined} aria-label={`Question ${questionIndex + 1}${answers[questionIndex] >= 0 ? ', answered' : ', unanswered'}`} className={`rounded-lg border px-2 py-2.5 text-sm font-semibold transition ${aptitudeQuestionIndex === questionIndex ? 'border-violet-400 bg-violet-500/15 text-white' : answers[questionIndex] >= 0 ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200' : 'border-white/10 bg-[#11131b] text-white/60 hover:bg-white/[0.06]'}`}>
                {questionIndex + 1}<span className="ml-1 hidden sm:inline">{answers[questionIndex] >= 0 ? '✓' : ''}</span>
              </button>)}
            </nav>

            <fieldset className="mt-4 rounded-2xl border border-white/10 bg-[#11131b] p-5 sm:p-7">
              <legend className="sr-only">Question {aptitudeQuestionIndex + 1}</legend>
              <p className="text-xs font-semibold uppercase tracking-widest text-violet-300">Question {aptitudeQuestionIndex + 1} of 5</p>
              <h2 className="mt-3 text-lg font-semibold leading-7">{aptitudeQuestions[aptitudeQuestionIndex].prompt}</h2>
              <div className="mt-5 grid gap-3 sm:grid-cols-2">
                {aptitudeQuestions[aptitudeQuestionIndex].options.map((option, optionIndex) => <label key={option} className={`flex min-h-12 cursor-pointer items-center gap-3 rounded-xl border px-4 py-3 text-sm transition ${answers[aptitudeQuestionIndex] === optionIndex ? 'border-violet-400 bg-violet-500/10 text-white' : 'border-white/10 bg-white/[0.02] text-white/75 hover:bg-white/[0.05]'}`}>
                  <input type="radio" name={`aptitude-${aptitudeQuestionIndex}`} checked={answers[aptitudeQuestionIndex] === optionIndex} onChange={() => updateAnswer(aptitudeQuestionIndex, optionIndex)} className="h-4 w-4 accent-violet-500" />{option}
                </label>)}
              </div>
            </fieldset>

            <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
              <button type="button" onClick={() => setAptitudeQuestionIndex((index) => Math.max(0, index - 1))} disabled={aptitudeQuestionIndex === 0} className="rounded-lg border border-white/15 px-4 py-2.5 text-sm font-medium hover:bg-white/5 disabled:cursor-not-allowed disabled:opacity-40">Previous</button>
              {aptitudeQuestionIndex < aptitudeQuestions.length - 1 ? <button type="button" onClick={() => setAptitudeQuestionIndex((index) => Math.min(aptitudeQuestions.length - 1, index + 1))} className="rounded-lg bg-violet-600 px-5 py-2.5 text-sm font-semibold hover:bg-violet-500">Next question</button> : <button onClick={() => void submitAptitude()} disabled={submittingAptitude || answeredAptitudeCount !== aptitudeQuestions.length} className="rounded-lg bg-violet-600 px-5 py-2.5 text-sm font-semibold hover:bg-violet-500 disabled:cursor-not-allowed disabled:opacity-50">{submittingAptitude ? 'Submitting…' : 'Submit answers and finish'}</button>}
            </div>
            {aptitudeQuestionIndex === aptitudeQuestions.length - 1 && answeredAptitudeCount !== aptitudeQuestions.length && <p role="status" className="mt-3 text-right text-xs text-amber-200">Answer all five questions to finish.</p>}
          </div>
        </section>
      )}
    </main>
  );
}

function AssessmentMessage({ title, message, icon }: { title: string; message: string; icon?: 'warning' }) {
  return <main className="flex min-h-screen items-center justify-center bg-[#090a10] px-5 text-white"><section className="max-w-lg rounded-2xl border border-white/10 bg-[#11131b] p-8 text-center shadow-2xl">{icon === 'warning' ? <AlertTriangle className="mx-auto h-10 w-10 text-amber-300" /> : <CheckCircle2 className="mx-auto h-10 w-10 text-emerald-300" />}<h1 className="mt-4 text-2xl font-bold">{title}</h1><p className="mt-3 text-sm leading-6 text-white/70">{message}</p></section></main>;
}
