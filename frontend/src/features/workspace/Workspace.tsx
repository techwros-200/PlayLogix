import { useState, useEffect } from 'react';
import { useParams, useNavigate, useSearchParams } from 'react-router-dom';
import { hackathonApi } from '../../lib/hackathonApi';
import { Group, Panel, Separator } from 'react-resizable-panels';
import { X } from 'lucide-react';

import { useMediaQuery } from '../../hooks/useMediaQuery';
import { useEvaluate } from '../../hooks/useEvaluate';
import { Topbar } from '../../components/layout/Topbar';
import { ResizeHandle } from '../../components/ui/ResizeHandle';
import { ProblemPanel }  from '../problem/ProblemPanel';
import { EditorPanel }   from '../editor/EditorPanel';
import { ConsolePanel }  from '../console/ConsolePanel';
import type { Problem, Submission } from '../../types';
import { ProblemSet } from '../dashboard/components/ProblemSet';
import { useProblems } from '../../hooks/useProblems';
import { Loader } from '../../components/ui/Loader';
import { API_BASE } from '../../lib/api';

const LANGUAGE_LABELS: Record<string, string> = {
  javascript: 'JavaScript',
  python3: 'Python 3',
  java: 'Java',
  cpp: 'C++',
  c: 'C'
};

function starterFor(problem: Problem, lang: string): string {
  return problem.starterCode?.[lang] ?? `// No starter code for ${LANGUAGE_LABELS[lang] ?? lang} yet. Switch to Python 3 to solve this problem.`;
}

export function Workspace() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { problems, loading: problemsLoading, error: problemsError, refetch, refreshSolved } = useProblems();
  const [searchParams] = useSearchParams();
  const hackathonParam = Number(searchParams.get('hackathon'));
  const hackathonId = Number.isInteger(hackathonParam) && hackathonParam > 0 ? hackathonParam : undefined;
  const assessmentId = searchParams.get('assessment_id') || undefined;
  const [assessmentProblemIds, setAssessmentProblemIds] = useState<number[] | null>(assessmentId ? null : []);
  const assessmentLoading = Boolean(assessmentId && assessmentProblemIds === null);
  const workspaceProblems = assessmentId && assessmentProblemIds
    ? problems.filter((candidate) => assessmentProblemIds.includes(candidate.id))
    : problems;
  const problem = workspaceProblems.find(p => p.id === Number(id));
  const [contest, setContest] = useState<{ id: number; title: string; endsAt: number } | undefined>();
  const isMobile = useMediaQuery('(max-width: 768px)');



  const [language, setLanguage] = useState<string>('javascript');
  const [code, setCode] = useState<string>(problem ? starterFor(problem, language) : '');
  const [prevKey, setPrevKey] = useState<string>(`${problem?.id}-javascript`);
  const [isProblemListOpen, setIsProblemListOpen] = useState(false);

  useEffect(() => {
    if (!assessmentId) return;
    let cancelled = false;
    fetch(`${API_BASE}/api/integrations/v1/assessment-links/${encodeURIComponent(assessmentId)}`)
      .then(async (response) => {
        if (!response.ok) throw new Error('Assessment link is invalid or expired.');
        return response.json() as Promise<{ problem_ids: number[] }>;
      })
      .then((assessment) => { if (!cancelled) setAssessmentProblemIds(assessment.problem_ids); })
      .catch(() => { if (!cancelled) setAssessmentProblemIds([]); });
    return () => { cancelled = true; };
  }, [assessmentId]);

  if (problem && `${problem.id}-${language}` !== prevKey) {
    // Generated problems only ship Python starter code, so fall back to a language that has some.
    const available = Object.keys(problem.starterCode ?? {});
    const lang = problem.starterCode?.[language] === undefined && available.length > 0 ? available[0] : language;
    setPrevKey(`${problem.id}-${lang}`);
    if (lang !== language) setLanguage(lang);
    setCode(starterFor(problem, lang));
  }

  useEffect(() => {
    if (hackathonId === undefined) return;
    let cancelled = false;
    hackathonApi.get(hackathonId)
      .then((h) => { if (!cancelled) setContest({ id: h.id, title: h.title, endsAt: new Date(h.ends_at).getTime() }); })
      .catch(() => { /* the timer is optional; submitting still works */ });
    return () => { cancelled = true; };
  }, [hackathonId]);

  useEffect(() => {
    if (problem) {
      try {
        const saved = localStorage.getItem('playlogix-recent-problems');
        let recent: { id: number, title: string }[] = saved ? JSON.parse(saved) : [];
        recent = recent.filter(p => p.id !== problem.id); // remove if exists
        recent.unshift({ id: problem.id, title: problem.title }); // add to top
        if (recent.length > 10) recent = recent.slice(0, 10); // keep top 10
        localStorage.setItem('playlogix-recent-problems', JSON.stringify(recent));
      } catch (e) {
        // ignore
      }
    }
  }, [problem?.id, problem?.title]);

  const { loading, testResults, evaluate } = useEvaluate();

  useEffect(() => {
    if (testResults && !testResults.error && testResults.pass_percentage === 100) void refreshSolved();
  }, [testResults, refreshSolved]);
  const [isSubmitAction, setIsSubmitAction] = useState(false);
  const [submissions, setSubmissions] = useState<Submission[]>(() => {
    try {
      if (!problem) return [];
      const saved = localStorage.getItem(`playlogix-subs-${problem.id}`);
      return saved ? JSON.parse(saved) : [];
    } catch {
      return [];
    }
  });



  useEffect(() => {
    if (isSubmitAction && !loading && testResults && problem) {
      setTimeout(() => setIsSubmitAction(false), 0);
      const hasError = !!testResults.error;
      const allPassed = !hasError && testResults.pass_percentage === 100;
      let status = 'Runtime Error';
      if (!hasError) {
        status = allPassed ? 'Accepted' : 'Wrong Answer';
      }
      let score = '0 / 0';
      let timeTaken = '0 ms';
      let memoryAlloc = '0 KB';
      if (testResults.results && testResults.results.length > 0) {
        const firstCase = testResults.results[0];
        timeTaken = firstCase.time_taken || '0 ms';
        memoryAlloc = firstCase.memory_alloc || '0 KB';
        const passedCount = testResults.results.filter((r: unknown) => (r as { status: string }).status === 'ACCEPTED').length;
        score = `${passedCount} / ${testResults.results.length}`;
      } else if (testResults.score) {
        score = String(testResults.score);
      }
      const newSub: Submission = {
        id: Math.random().toString(36).substring(2, 9),
        timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }),
        status,
        score,
        language: LANGUAGE_LABELS[language],
        code,
        timeTaken,
        memoryAlloc,
      };
      setTimeout(() => {
        setSubmissions(prev => {
          const updated = [newSub, ...prev];
          localStorage.setItem(`playlogix-subs-${problem.id}`, JSON.stringify(updated));
          return updated;
        });
      }, 0);
    }
  }, [loading, testResults, isSubmitAction, code, problem?.id, language, problem]);

  if (problemsLoading || assessmentLoading) return <Loader fullScreen label="Loading problem…" />;

  if (assessmentId && assessmentProblemIds?.length === 0) {
    return <div className="flex h-screen items-center justify-center text-text-base">This assessment link is invalid.</div>;
  }

  if (!problem) {
    return (
      <div className="flex h-screen items-center justify-center flex-col gap-3 text-text-base">
        <h1 className="text-2xl font-bold">{problemsError ? 'Could not load problems' : 'Problem Not Found'}</h1>
        {problemsError && <p className="text-text-muted text-sm m-0">{problemsError}</p>}
        <div className="flex gap-3 mt-2">
          {problemsError && <button onClick={() => void refetch()} className="px-4 py-2 rounded-lg bg-accent-primary text-white font-semibold cursor-pointer">Try again</button>}
          <button onClick={() => navigate('/dashboard')} className="px-4 py-2 rounded-lg border border-border-muted cursor-pointer">Go to Dashboard</button>
        </div>
      </div>
    );
  }

  const handleRun = () => evaluate(problem.problem_key, code, language);
  const handleReset = () => setCode(starterFor(problem, language));
  const handleSubmit = async () => {
    setIsSubmitAction(true);
    await evaluate(problem.problem_key, code, language, hackathonId, assessmentId);
  };

  const handleLanguageChange = (newLang: string) => {
    setLanguage(newLang);
    setCode(starterFor(problem, newLang));
  };

  const currentIndex = workspaceProblems.findIndex(p => p.id === problem.id);
  const prevProblem = currentIndex > 0 ? workspaceProblems[currentIndex - 1] : undefined;
  const nextProblem = currentIndex >= 0 && currentIndex < workspaceProblems.length - 1 ? workspaceProblems[currentIndex + 1] : undefined;
  const assessmentQuery = assessmentId ? `?assessment_id=${encodeURIComponent(assessmentId)}` : '';

  const handlePrev = prevProblem ? () => { setIsProblemListOpen(false); navigate(`/problem/${prevProblem.id}${assessmentQuery}`); } : undefined;
  const handleNext = nextProblem ? () => { setIsProblemListOpen(false); navigate(`/problem/${nextProblem.id}${assessmentQuery}`); } : undefined;

  return (
    <div
      className="flex flex-col h-screen w-screen overflow-hidden select-none relative"
      style={{
        background: 'var(--bg-base)',
        fontFamily: "'Inter', -apple-system, system-ui, sans-serif",
      }}
    >
      {isProblemListOpen && (
        <div 
          className="absolute inset-0 z-[100] bg-black/80 backdrop-blur-sm flex items-center justify-center p-4 sm:p-8"
          onClick={() => setIsProblemListOpen(false)}
        >
          <div 
            className="w-full max-w-5xl max-h-[90vh] overflow-hidden relative bg-bg-surface border border-border-muted rounded-2xl shadow-2xl flex flex-col" 
            onClick={(e) => e.stopPropagation()}
          >
            <div className="absolute top-4 right-4 z-50">
              <button 
                onClick={() => setIsProblemListOpen(false)}
                className="p-2 rounded-lg text-text-muted hover:text-text-base hover:bg-bg-hover transition-colors bg-bg-panel/50 backdrop-blur"
              >
                <X size={24} />
              </button>
            </div>
            <div className="overflow-y-auto p-1 hide-scrollbar">
              <ProblemSet 
                onProblemSelect={() => setIsProblemListOpen(false)}
                currentProblemId={problem.id}
              />
            </div>
          </div>
        </div>
      )}

      <Topbar 
        loading={loading} 
        onRun={handleRun} 
        onReset={handleReset} 
        onSubmit={handleSubmit} 
        onPrev={handlePrev}
        onNext={handleNext}
        onOpenProblemList={assessmentId ? undefined : () => setIsProblemListOpen(true)}
        contest={contest && contest.id === hackathonId ? contest : undefined}
      />

      <main className="flex-1 min-h-0 px-1 pb-1">
        <Group orientation={isMobile ? "vertical" : "horizontal"} className="h-full w-full">
          <Panel defaultSize={35} minSize={20}>
            <ProblemPanel problem={problem} submissions={submissions} mountDelay={0.1} />
          </Panel>

          <Separator className={`flex items-center justify-center ${isMobile ? 'cursor-row-resize h-1.5' : 'cursor-col-resize w-1.5'}`}>
            <ResizeHandle direction={isMobile ? "vertical" : "horizontal"} />
          </Separator>

          <Panel defaultSize={65} minSize={30}>
            <Group orientation="vertical" className="h-full w-full">
              <Panel defaultSize={60} minSize={25}>
                <EditorPanel
                  code={code}
                  language={language}
                  availableLanguages={Object.keys(LANGUAGE_LABELS)}
                  languageLabels={LANGUAGE_LABELS}
                  onChange={setCode}
                  onLanguageChange={handleLanguageChange}
                  mountDelay={0.2}
                />
              </Panel>

              <Separator className="flex items-center justify-center cursor-row-resize h-1.5">
                <ResizeHandle direction="vertical" />
              </Separator>

              <Panel defaultSize={40} minSize={18}>
                <ConsolePanel
                  problem={problem}
                  loading={loading}
                  testResults={testResults}
                  code={code}
                  language={language}
                  mountDelay={0.3}
                />
              </Panel>
            </Group>
          </Panel>
        </Group>
      </main>
    </div>
  );
}
