import { useState, useCallback } from 'react';
import axios from 'axios';
import type { EvalResult } from '../types';
import { supabase } from '../lib/supabase';

import { API_BASE } from '../lib/api';

export function useEvaluate() {
  const [loading, setLoading] = useState(false);
  const [testResults, setTestResults] = useState<EvalResult | null>(null);

  const evaluate = useCallback(async (problemKey: string, code: string, language: string, hackathonId?: number, assessmentId?: string) => {
    setLoading(true);
    setTestResults(null);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const token = session?.access_token;

      if (!token) {
        throw new Error("You must be logged in to submit code.");
      }

      const fd = new FormData();
      fd.append('problem_key', problemKey);
      fd.append('user_code', code);
      fd.append('language', language);
      if (hackathonId !== undefined) fd.append('hackathon_id', String(hackathonId));
      if (assessmentId) fd.append('assessment_id', assessmentId);
      const res = await axios.post(`${API_BASE}/api/evaluate`, fd, {
        headers: { 
          'Content-Type': 'multipart/form-data',
          'Authorization': `Bearer ${token}`
        },
      });
      setTestResults(res.data);
    } catch (err: unknown) {
      const axErr = err as { response?: { data?: { detail?: string } } };
      setTestResults({
        error: axErr.response?.data?.detail ?? 'Could not connect to the evaluation server.',
      });
    } finally {
      setLoading(false);
    }
  }, []);

  const reset = useCallback(() => setTestResults(null), []);

  return { loading, testResults, evaluate, reset };
}
