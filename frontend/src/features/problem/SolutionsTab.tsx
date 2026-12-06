import { useEffect, useState } from 'react';
import Editor from '@monaco-editor/react';
import { Lock, Code2, ChevronDown } from 'lucide-react';
import type { Problem, Submission } from '../../types';
import { useTheme } from '../../contexts/ThemeContext';
import { API_BASE, authHeaders } from '../../lib/api';

interface Props {
  problem: Problem;
  submissions: Submission[];
}

const LANGUAGE_LABELS: Record<string, string> = {
  javascript: 'JavaScript',
  python3: 'Python 3',
  java: 'Java',
  cpp: 'C++',
  c: 'C'
};

export function SolutionsTab({ problem, submissions }: Props) {
  const { theme } = useTheme();
  const [language, setLanguage] = useState<string>('javascript');
  const [solutionCodes, setSolutionCodes] = useState<Record<string, string>>({});
  const [loadingSolution, setLoadingSolution] = useState(false);
  
  const hasAccepted = submissions.some(s => s.status === 'Accepted');
  const isUnlocked = submissions.length >= 3 || hasAccepted;

  useEffect(() => {
    if (!isUnlocked) return;
    let cancelled = false;
    setLoadingSolution(true);
    void (async () => {
      try {
        const response = await fetch(`${API_BASE}/api/problems/${problem.id}/solution`, { headers: await authHeaders() });
        if (!response.ok) throw new Error('Solution unavailable');
        const body = await response.json() as { solution_code: Record<string, string> };
        if (!cancelled) setSolutionCodes(body.solution_code);
      } catch {
        if (!cancelled) setSolutionCodes({});
      } finally {
        if (!cancelled) setLoadingSolution(false);
      }
    })();
    return () => { cancelled = true; };
  }, [isUnlocked, problem.id]);
  
  if (!isUnlocked) {
    return (
      <div className="flex flex-col items-center justify-center h-full p-8 text-center" style={{ minHeight: '300px' }}>
        <div className="w-16 h-16 rounded-2xl bg-[var(--bg-input)] flex items-center justify-center mb-4 border border-[var(--border-subtle)] shadow-sm">
          <Lock size={28} className="text-[var(--text-dim)]" />
        </div>
        <h3 className="text-[15px] font-semibold text-[var(--text-accent)] mb-2">Solutions Locked</h3>
        <p className="text-[13px] text-[var(--text-muted)] max-w-[280px] leading-relaxed">
          Please attempt the problem at least 3 times or submit a correct solution to unlock the official solutions.
        </p>
        <div className="mt-6 flex items-center gap-2 text-[12px] font-medium text-[var(--text-dim)] bg-[var(--bg-input)] px-4 py-2 rounded-full border border-[var(--border-subtle)]">
          <span className="text-[var(--accent-primary)] font-bold">{submissions.length}</span> / 3 Attempts
        </div>
      </div>
    );
  }

  const solutionCode = loadingSolution ? 'Loading solution…' : solutionCodes[language] || '// Solution not available in this language';

  return (
    <div className="flex flex-col h-full bg-[var(--bg-panel)] relative">
      <div className="flex items-center gap-2 px-4 py-2.5 border-b border-[var(--border-subtle)] shrink-0 bg-[var(--bg-toolbar)]">
        <div className="relative">
          <select
            value={language}
            onChange={(e) => setLanguage(e.target.value)}
            className="appearance-none flex items-center gap-1.5 pl-8 pr-8 py-1.5 rounded-md text-[var(--text-accent)] text-[12px] font-medium transition-all border border-[var(--border-muted)] hover:border-[var(--border-accent)] hover:bg-[rgba(var(--accent-primary-rgb),0.08)] cursor-pointer outline-none bg-[var(--bg-input)]"
          >
            {Object.keys(LANGUAGE_LABELS).map(lang => (
              <option key={lang} value={lang} className="bg-[var(--bg-panel)] text-[var(--text-base)]">
                {LANGUAGE_LABELS[lang]}
              </option>
            ))}
          </select>
          <Code2 size={12} className="text-[var(--accent-primary)] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <ChevronDown size={11} className="text-[var(--text-dim)] absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
        </div>
        <div className="text-[11px] text-[var(--text-dim)] ml-auto italic">
          Official Solution
        </div>
      </div>
      
      <div className="flex-1 min-h-0 relative">
        <Editor
          height="100%"
          theme={theme.monacoTheme}
          language={language === 'python3' ? 'python' : language}
          value={solutionCode}
          options={{
            readOnly: true,
            minimap: { enabled: false },
            fontSize: 13,
            fontFamily: "'JetBrains Mono', 'Fira Code', monospace",
            lineHeight: 22,
            padding: { top: 16, bottom: 16 },
            scrollBeyondLastLine: false,
            renderLineHighlight: 'none',
            wordWrap: 'on'
          }}
        />
      </div>
    </div>
  );
}
