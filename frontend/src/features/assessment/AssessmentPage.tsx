import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { API_BASE, authHeaders } from '../../lib/api';
import { Loader } from '../../components/ui/Loader';

const questions = [
  { prompt: 'What number comes next: 2, 6, 12, 20, 30, …?', options: ['36', '40', '42', '44'] },
  { prompt: 'All glims are norks. Some norks are blims. Can we conclude that some glims are blims?', options: ['Yes', 'No', 'Cannot be determined', 'Only if all norks are blims'] },
  { prompt: 'Five machines make five parts in five minutes. How long do 100 machines take to make 100 parts?', options: ['5 minutes', '20 minutes', '100 minutes', '1 minute'] },
  { prompt: 'A group is split in a 3:5 ratio. If there are 40 people, how many are in the smaller group?', options: ['10', '15', '20', '25'] },
  { prompt: 'What is 15% of 200?', options: ['20', '25', '30', '35'] },
];

interface Assessment {
  status: string;
  problem_ids: number[];
  aptitude: boolean;
  candidate_name: string;
  aptitude_completed: boolean;
}

export function AssessmentPage() {
  const { id = '' } = useParams<{ id: string }>();
  const [assessment, setAssessment] = useState<Assessment | null>(null);
  const [answers, setAnswers] = useState<number[]>(Array(questions.length).fill(-1));
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [aptitudeScore, setAptitudeScore] = useState<number | null>(null);
  const [finishing, setFinishing] = useState(false);
  const [finalScore, setFinalScore] = useState<number | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch(`${API_BASE}/api/integrations/v1/assessment-links/${encodeURIComponent(id)}`)
      .then(async (response) => {
        if (!response.ok) throw new Error('This assessment link is invalid.');
        return response.json() as Promise<Assessment>;
      })
      .then((data) => { if (!cancelled) setAssessment(data); })
      .catch((err: unknown) => { if (!cancelled) setError(err instanceof Error ? err.message : 'Could not load assessment.'); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [id]);

  const submitAptitude = async () => {
    setSubmitting(true);
    setError('');
    try {
      const response = await fetch(`${API_BASE}/api/integrations/v1/assessment-links/${encodeURIComponent(id)}/aptitude`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ answers }),
      });
      const body = await response.json() as { detail?: string; aptitude_score?: number; status?: string };
      if (!response.ok) throw new Error(body.detail ?? 'Could not submit aptitude answers.');
      setAptitudeScore(body.aptitude_score ?? null);
      setAssessment((current) => current ? { ...current, aptitude_completed: true, status: body.status ?? current.status } : current);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not submit aptitude answers.');
    } finally {
      setSubmitting(false);
    }
  };

  const finishAssessment = async () => {
    setFinishing(true);
    setError('');
    try {
      const response = await fetch(`${API_BASE}/api/integrations/v1/assessment-links/${encodeURIComponent(id)}/complete`, {
        method: 'POST',
        headers: await authHeaders(),
      });
      const body = await response.json() as { detail?: string; score?: number; status?: string };
      if (!response.ok) throw new Error(body.detail ?? 'Sign in through the coding section before finishing this assessment.');
      setFinalScore(body.score ?? null);
      setAssessment((current) => current ? { ...current, status: body.status ?? 'completed' } : current);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not finish assessment.');
    } finally {
      setFinishing(false);
    }
  };

  if (loading) return <Loader fullScreen label="Loading assessment…" />;
  if (!assessment) return <main className="min-h-screen flex items-center justify-center text-text-base">{error || 'Assessment not found.'}</main>;

  const codingLink = assessment.problem_ids[0]
    ? `/problem/${assessment.problem_ids[0]}?assessment_id=${encodeURIComponent(id)}`
    : undefined;

  return (
    <main className="min-h-screen bg-bg-base text-text-base px-4 py-10">
      <section className="mx-auto max-w-3xl rounded-2xl border border-border-muted bg-bg-panel p-6 sm:p-9">
        <p className="text-sm text-text-muted">PlayLogix coding assessment</p>
        <h1 className="mt-1 text-2xl font-bold">Hello {assessment.candidate_name}</h1>
        {assessment.status === 'completed' ? (
          <p className="mt-6 rounded-xl bg-emerald-500/10 p-4 text-emerald-500">Assessment completed{finalScore === null ? '' : ` with a score of ${finalScore}/100`}. You can close this page.</p>
        ) : (
          <>
            {assessment.aptitude && !assessment.aptitude_completed && (
              <div className="mt-7 space-y-6">
                <div>
                  <h2 className="text-lg font-semibold">Aptitude section</h2>
                  <p className="mt-1 text-sm text-text-muted">Answer each question, then submit once. Answers cannot be changed after submission.</p>
                </div>
                {questions.map((question, questionIndex) => (
                  <fieldset key={question.prompt} className="space-y-3 rounded-xl border border-border-muted p-4">
                    <legend className="px-1 font-medium">{questionIndex + 1}. {question.prompt}</legend>
                    {question.options.map((option, optionIndex) => (
                      <label key={option} className="flex cursor-pointer items-center gap-3 text-sm">
                        <input
                          type="radio"
                          name={`question-${questionIndex}`}
                          checked={answers[questionIndex] === optionIndex}
                          onChange={() => setAnswers((current) => current.map((answer, index) => index === questionIndex ? optionIndex : answer))}
                        />
                        {option}
                      </label>
                    ))}
                  </fieldset>
                ))}
                <button
                  type="button"
                  disabled={submitting || answers.some((answer) => answer < 0)}
                  onClick={() => void submitAptitude()}
                  className="rounded-lg bg-accent-primary px-4 py-2 font-semibold text-white disabled:opacity-50"
                >
                  {submitting ? 'Submitting…' : 'Submit aptitude answers'}
                </button>
              </div>
            )}

            {aptitudeScore !== null && <p className="mt-5 text-sm text-text-muted">Aptitude score recorded: {aptitudeScore}/100.</p>}

            {codingLink && (
              <div className="mt-8 border-t border-border-muted pt-6">
                <h2 className="font-semibold">Coding section</h2>
                <p className="mt-1 text-sm text-text-muted">Complete all {assessment.problem_ids.length} assigned problems to finish the assessment.</p>
                <Link to={codingLink} className="mt-4 inline-flex rounded-lg bg-accent-primary px-4 py-2 font-semibold text-white no-underline">
                  Continue to coding problems
                </Link>
              </div>
            )}
            <button
              type="button"
              disabled={finishing || (assessment.aptitude && !assessment.aptitude_completed)}
              onClick={() => void finishAssessment()}
              className="mt-6 rounded-lg border border-border-muted px-4 py-2 font-semibold disabled:opacity-50"
            >
              {finishing ? 'Finishing…' : 'Finish assessment'}
            </button>
            {assessment.aptitude && !assessment.aptitude_completed && <p className="mt-2 text-sm text-text-muted">Submit the aptitude section before finishing.</p>}
          </>
        )}
        {error && <p role="alert" className="mt-4 text-sm text-rose-500">{error}</p>}
      </section>
    </main>
  );
}
