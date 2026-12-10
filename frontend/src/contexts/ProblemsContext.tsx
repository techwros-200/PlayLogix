import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import type { Problem } from '../types';
import { API_BASE, authHeaders } from '../lib/api';
import { useAuth } from './AuthContext';

interface ProblemsValue {
  problems: Problem[];
  /** True only until the first load finishes; a later refetch updates the list silently. */
  loading: boolean;
  error: string | null;
  refetch: () => Promise<void>;
  /** Ids of problems the signed-in user has fully solved. */
  solvedIds: number[];
  refreshSolved: () => Promise<void>;
}

const ProblemsContext = createContext<ProblemsValue | null>(null);

const parseList = (v: unknown, fallback: unknown) => (typeof v === 'string' ? JSON.parse(v || JSON.stringify(fallback)) : (v ?? fallback));

// Problems are fetched once for the whole app, so moving between pages never starts from an empty list.
export function ProblemsProvider({ children }: { children: ReactNode }) {
  const [problems, setProblems] = useState<Problem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [solvedIds, setSolvedIds] = useState<number[]>([]);
  const { isAuthenticated, loading: authLoading } = useAuth();

  const refetch = useCallback(async () => {
    try {
      // The backend requires a signed-in user for the problem list.
      const res = await fetch(`${API_BASE}/api/problems`, { headers: await authHeaders() });
      if (!res.ok) throw new Error('Failed to fetch problems');
      const data = (await res.json()) as Record<string, unknown>[];
      setProblems(
        data.map((p) => ({
          ...p,
          tags: parseList(p.tags, []),
          companies: parseList(p.companies, []),
          collections: parseList(p.collections, []),
          examples: parseList(p.examples, []),
          constraints: parseList(p.constraints, []),
          starterCode: parseList(p.starter_code, {}),
          solutionCode: parseList(p.solution_code, {}),
        })) as unknown as Problem[],
      );
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to fetch problems');
    } finally {
      setLoading(false);
    }
  }, []);

  const refreshSolved = useCallback(async () => {
    try {
      const headers = await authHeaders();
      if (!headers.Authorization) return setSolvedIds([]);
      const res = await fetch(`${API_BASE}/api/me/solved`, { headers });
      if (res.ok) setSolvedIds(((await res.json()) as { problem_ids: number[] }).problem_ids);
    } catch {
      // progress ticks are a nicety; the app works without them
    }
  }, []);

  // Fetch once auth has settled, and again after sign-in/out (the list needs a token).
  useEffect(() => {
    if (authLoading) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (isAuthenticated) void refetch();
    else setLoading(false);
  }, [authLoading, isAuthenticated, refetch]);

  // Reload progress whenever someone signs in or out.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (isAuthenticated) void refreshSolved();
    else setSolvedIds([]);
  }, [isAuthenticated, refreshSolved]);

  return <ProblemsContext.Provider value={{ problems, loading, error, refetch, solvedIds, refreshSolved }}>{children}</ProblemsContext.Provider>;
}

export function useProblems(): ProblemsValue {
  const ctx = useContext(ProblemsContext);
  if (!ctx) throw new Error('useProblems must be used inside ProblemsProvider');
  return ctx;
}
