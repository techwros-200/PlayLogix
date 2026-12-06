import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowLeft, Plus, Code2, CheckCircle2, ChevronRight, KeyRound } from 'lucide-react';
import './AdminProblemsPage.css';
import { API_BASE, authHeaders } from '../../lib/api';
import { GenerateProblemsPanel } from './GenerateProblemsPanel';
import { useProblems } from '../../hooks/useProblems';

interface TestCaseInput {
  inputs: string;
  expected: string;
}

interface ProblemSummary {
  id: number;
  problem_key: string;
  title: string;
  target_function: string;
  test_cases_count: number;
  status?: string;
  companies?: string;
  description?: string;
}

export const AdminProblemsPage: React.FC = () => {
  const navigate = useNavigate();
  const { refetch: refreshPublicProblems } = useProblems();
  const [problems, setProblems] = useState<ProblemSummary[]>([]);
  const [selectedProblem, setSelectedProblem] = useState<ProblemSummary | null>(null);
  const [isCreating, setIsCreating] = useState(true);

  // Form states
  const [problemKey, setProblemKey] = useState('');
  const [title, setTitle] = useState('');
  const [targetFunction, setTargetFunction] = useState('');
  const [description, setDescription] = useState('');
  const [difficulty, setDifficulty] = useState('Easy');
  const [tags, setTags] = useState('[]');
  const [examples, setExamples] = useState('[]');
  const [constraints, setConstraints] = useState('[]');
  const DEFAULT_TEMPLATE = `{
  "python3": "def solution():\\n    # Write your code here\\n    pass",
  "javascript": "function solution() {\\n    // Write your code here\\n}",
  "cpp": "class Solution {\\npublic:\\n    void solution() {\\n        // Write your code here\\n    }\\n};",
  "java": "class Solution {\\n    public void solution() {\\n        // Write your code here\\n    }\\n}",
  "c": "void solution() {\\n    // Write your code here\\n}"
}`;

  const [starterCode, setStarterCode] = useState(DEFAULT_TEMPLATE);
  const [solutionCode, setSolutionCode] = useState(DEFAULT_TEMPLATE);
  const [testCases, setTestCases] = useState<TestCaseInput[]>([{ inputs: '', expected: '' }]);
  const [status, setStatus] = useState<{ type: 'success' | 'error', message: string } | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const fetchProblems = async () => {
    void refreshPublicProblems();
    try {
      const res = await fetch(`${API_BASE}/api/admin/problems`, { headers: await authHeaders() });
      if (res.ok) {
        const data = await res.json();
        setProblems(data);
      }
    } catch (e) {
      console.error("Failed to fetch problems", e);
    }
  };

  useEffect(() => {
    fetchProblems();
  }, []);

  const handleSelectProblem = (problem: ProblemSummary) => {
    setSelectedProblem(problem);
    setIsCreating(false);
    setStatus(null);
  };

  const handleNewProblem = () => {
    setSelectedProblem(null);
    setIsCreating(true);
    setStatus(null);
    setProblemKey('');
    setTitle('');
    setTargetFunction('');
    setDescription('');
    setDifficulty('Easy');
    setTags('[]');
    setExamples('[]');
    setConstraints('[]');
    setStarterCode('{"javascript": "function solution() {\\n\\n}"}');
    setSolutionCode('{"javascript": "function solution() {\\n\\n}"}');
    setTestCases([{ inputs: '', expected: '' }]);
  };

  const handleAddTestCase = () => {
    setTestCases([...testCases, { inputs: '', expected: '' }]);
  };

  const handleRemoveTestCase = (index: number) => {
    setTestCases(testCases.filter((_, i) => i !== index));
  };

  const handleTestCaseChange = (index: number, field: keyof TestCaseInput, value: string) => {
    const updatedTestCases = [...testCases];
    updatedTestCases[index][field] = value;
    setTestCases(updatedTestCases);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSubmitting(true);
    setStatus(null);

    const payload = {
      problem_key: problemKey,
      title: title,
      target_function: targetFunction,
      test_cases: testCases,
      description,
      difficulty,
      tags,
      examples,
      constraints,
      starter_code: starterCode,
      solution_code: solutionCode
    };

    try {
      const response = await fetch(`${API_BASE}/api/problems`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(await authHeaders()),
        },
        body: JSON.stringify(payload),
      });

      const data = await response.json();

      if (response.ok) {
        setStatus({ type: 'success', message: `Success! Problem created with ID: ${data.problem_id}` });
        setProblemKey('');
        setTitle('');
        setTargetFunction('');
        setDescription('');
        setDifficulty('Easy');
        setTags('[]');
        setExamples('[]');
        setConstraints('[]');
        setStarterCode('{"javascript": "function solution() {\\n\\n}"}');
        setSolutionCode('{"javascript": "function solution() {\\n\\n}"}');
        setTestCases([{ inputs: '', expected: '' }]);
        fetchProblems(); // Refresh the list
      } else {
        setStatus({ type: 'error', message: data.detail || 'Failed to create problem' });
      }
    } catch (error) {
      console.error('Error submitting problem:', error);
      setStatus({ type: 'error', message: 'Network error occurred while submitting.' });
    } finally {
      setIsSubmitting(false);
    }
  };

  const handlePublish = async (id: number) => {
    try {
      const response = await fetch(`${API_BASE}/api/admin/problems/${id}/publish`, {
        method: 'POST',
        headers: await authHeaders(),
      });
      if (!response.ok) {
        const data = await response.json();
        setStatus({ type: 'error', message: data.detail || 'Failed to publish.' });
        return;
      }
      setStatus({ type: 'success', message: 'Problem published.' });
      setSelectedProblem(null);
      setIsCreating(true);
      fetchProblems();
    } catch {
      setStatus({ type: 'error', message: 'Network error occurred while publishing.' });
    }
  };

  const handleDeleteProblem = async (id: number) => {
    if (!window.confirm('Are you sure you want to delete this problem? This action cannot be undone.')) {
      return;
    }

    try {
      const response = await fetch(`${API_BASE}/api/problems/${id}`, {
        method: 'DELETE',
        headers: await authHeaders(),
      });

      if (response.ok) {
        setStatus({ type: 'success', message: 'Problem deleted successfully.' });
        setSelectedProblem(null);
        setIsCreating(true);
        fetchProblems();
      } else {
        const data = await response.json();
        setStatus({ type: 'error', message: data.detail || 'Failed to delete problem' });
      }
    } catch (error) {
      console.error('Error deleting problem:', error);
      setStatus({ type: 'error', message: 'Network error occurred while deleting.' });
    }
  };

  return (
    <div className="admin-page-container bg-bg-base text-text-base flex h-screen overflow-hidden font-sans">
      
      {/* Left Sidebar */}
      <div className="admin-sidebar w-80 bg-bg-surface border-r border-border-muted flex flex-col">
        <div className="p-4 border-b border-border-muted flex items-center justify-between">
          <button 
            onClick={() => navigate('/dashboard')}
            className="flex items-center gap-2 text-text-muted hover:text-text-base transition-colors font-medium text-sm"
          >
            <ArrowLeft className="w-4 h-4" /> Dashboard
          </button>
        </div>
        
        <div className="p-4 border-b border-border-muted">
          <button
            onClick={() => navigate('/admin/tokens')}
            className="w-full flex items-center justify-center gap-2 py-2.5 mb-3 rounded-lg bg-bg-panel border border-border-subtle text-text-base hover:border-accent-primary/50 hover:text-accent-primary transition-all"
          >
            <KeyRound className="w-4 h-4" /> Partner API Tokens
          </button>
          <button 
            onClick={handleNewProblem}
            className={`w-full flex items-center justify-center gap-2 py-2.5 rounded-lg font-medium transition-all ${isCreating ? 'bg-accent-primary text-white shadow-md' : 'bg-bg-panel border border-border-subtle text-text-base hover:border-accent-primary/50 hover:text-accent-primary'}`}
          >
            <Plus className="w-5 h-5" /> New Problem
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-2 hide-scrollbar">
          <h3 className="text-xs font-semibold text-text-muted uppercase tracking-wider mb-4 ml-1">Database Problems</h3>
          
          {problems.map((p) => (
            <div 
              key={p.id}
              onClick={() => handleSelectProblem(p)}
              className={`p-3 rounded-xl border cursor-pointer transition-all flex items-center justify-between group ${selectedProblem?.id === p.id && !isCreating ? 'bg-accent-primary/10 border-accent-primary/30' : 'bg-bg-panel border-transparent hover:border-border-muted hover:bg-bg-hover'}`}
            >
              <div className="flex items-center gap-3">
                <div className={`p-2 rounded-lg ${selectedProblem?.id === p.id && !isCreating ? 'bg-accent-primary/20 text-accent-primary' : 'bg-bg-input text-text-muted group-hover:text-text-base'}`}>
                  <Code2 className="w-4 h-4" />
                </div>
                <div>
                  <div className="font-medium text-sm text-text-base">{p.title}{p.status === 'draft' && <span className="ml-2 text-[10px] uppercase tracking-wide bg-amber-500/15 text-amber-500 px-1.5 py-0.5 rounded">Draft</span>}</div>
                  <div className="text-xs text-text-muted mt-0.5">{p.problem_key}</div>
                </div>
              </div>
              <ChevronRight className={`w-4 h-4 transition-transform ${selectedProblem?.id === p.id && !isCreating ? 'text-accent-primary translate-x-1' : 'text-transparent group-hover:text-text-muted'}`} />
            </div>
          ))}

          {problems.length === 0 && (
            <div className="text-center py-8 text-text-muted text-sm">
              No problems found in database.
            </div>
          )}
        </div>
      </div>

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col bg-bg-base overflow-y-auto hide-scrollbar">
        <div className="max-w-4xl w-full mx-auto p-8 lg:p-12">
          
          {isCreating ? (
            <div className="add-problem-view animate-fade-in">
              <div className="mb-8">
                <h1 className="text-3xl font-bold bg-gradient-to-r from-accent-primary to-accent-secondary bg-clip-text text-transparent">Create Problem</h1>
                <p className="text-text-muted mt-2">Design a new coding challenge and add test cases directly to the database.</p>
              </div>

              <GenerateProblemsPanel onDone={fetchProblems} />

              {status && (
                <div className={`p-4 rounded-xl mb-6 font-medium flex items-center gap-3 ${status.type === 'success' ? 'bg-emerald-500/10 text-emerald-500 border border-emerald-500/20' : 'bg-rose-500/10 text-rose-500 border border-rose-500/20'}`}>
                  {status.type === 'success' && <CheckCircle2 className="w-5 h-5" />}
                  {status.message}
                </div>
              )}

              <form onSubmit={handleSubmit} className="space-y-6">
                <div className="bg-bg-panel border border-border-muted rounded-2xl p-6 shadow-sm space-y-5">
                  <h2 className="text-lg font-semibold text-text-base mb-2">Basic Details</h2>
                  
                  <div className="form-group">
                    <label className="block text-sm font-medium text-text-base mb-1.5" htmlFor="problemKey">Problem Key <span className="text-text-muted font-normal">(Unique ID, e.g. "two_sum")</span></label>
                    <input
                      id="problemKey"
                      type="text"
                      className="w-full bg-bg-input border border-border-subtle rounded-xl px-4 py-2.5 text-text-base focus:outline-none focus:border-accent-primary focus:ring-1 focus:ring-accent-primary transition-all"
                      value={problemKey}
                      onChange={(e) => setProblemKey(e.target.value)}
                      required
                      placeholder="e.g. two_sum"
                    />
                  </div>

                  <div className="form-group">
                    <label className="block text-sm font-medium text-text-base mb-1.5" htmlFor="title">Title</label>
                    <input
                      id="title"
                      type="text"
                      className="w-full bg-bg-input border border-border-subtle rounded-xl px-4 py-2.5 text-text-base focus:outline-none focus:border-accent-primary focus:ring-1 focus:ring-accent-primary transition-all"
                      value={title}
                      onChange={(e) => setTitle(e.target.value)}
                      required
                      placeholder="e.g. Two Sum Challenge"
                    />
                  </div>

                  <div className="form-group">
                    <label className="block text-sm font-medium text-text-base mb-1.5" htmlFor="targetFunction">Target Function Name</label>
                    <input
                      id="targetFunction"
                      type="text"
                      className="w-full bg-bg-input border border-border-subtle rounded-xl px-4 py-2.5 text-text-base focus:outline-none focus:border-accent-primary focus:ring-1 focus:ring-accent-primary transition-all"
                      value={targetFunction}
                      onChange={(e) => setTargetFunction(e.target.value)}
                      required
                      placeholder="e.g. twoSum"
                    />
                  </div>
                  
                  <div className="form-group">
                    <label className="block text-sm font-medium text-text-base mb-1.5" htmlFor="difficulty">Difficulty</label>
                    <select
                      id="difficulty"
                      className="w-full bg-bg-input border border-border-subtle rounded-xl px-4 py-2.5 text-text-base focus:outline-none focus:border-accent-primary focus:ring-1 focus:ring-accent-primary transition-all"
                      value={difficulty}
                      onChange={(e) => setDifficulty(e.target.value)}
                    >
                      <option value="Easy">Easy</option>
                      <option value="Medium">Medium</option>
                      <option value="Hard">Hard</option>
                    </select>
                  </div>

                  <div className="form-group">
                    <label className="block text-sm font-medium text-text-base mb-1.5" htmlFor="description">Description</label>
                    <textarea
                      id="description"
                      className="w-full bg-bg-input border border-border-subtle rounded-xl px-4 py-2.5 text-text-base focus:outline-none focus:border-accent-primary focus:ring-1 focus:ring-accent-primary transition-all min-h-[120px]"
                      value={description}
                      onChange={(e) => setDescription(e.target.value)}
                      required
                      placeholder="Enter the problem description in markdown..."
                    />
                  </div>
                </div>

                <div className="bg-bg-panel border border-border-muted rounded-2xl p-6 shadow-sm space-y-5">
                  <h2 className="text-lg font-semibold text-text-base mb-2">Extended Details</h2>

                  <div className="form-group">
                    <label className="block text-sm font-medium text-text-base mb-1.5" htmlFor="tags">Tags (JSON string array)</label>
                    <input
                      id="tags"
                      type="text"
                      className="w-full bg-bg-input border border-border-subtle rounded-xl px-4 py-2.5 text-text-base font-mono focus:outline-none focus:border-accent-primary focus:ring-1 focus:ring-accent-primary transition-all"
                      value={tags}
                      onChange={(e) => setTags(e.target.value)}
                      placeholder='e.g. ["Array", "Hash Table"]'
                    />
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                    <div className="form-group">
                      <label className="block text-sm font-medium text-text-base mb-1.5" htmlFor="examples">Examples (JSON array)</label>
                      <textarea
                        id="examples"
                        className="w-full bg-bg-input border border-border-subtle rounded-xl px-4 py-2.5 text-text-base font-mono focus:outline-none focus:border-accent-primary focus:ring-1 focus:ring-accent-primary transition-all"
                        value={examples}
                        onChange={(e) => setExamples(e.target.value)}
                        rows={4}
                        placeholder='[{"input":"n = 5","output":"10"}]'
                      />
                    </div>

                    <div className="form-group">
                      <label className="block text-sm font-medium text-text-base mb-1.5" htmlFor="constraints">Constraints (JSON array)</label>
                      <textarea
                        id="constraints"
                        className="w-full bg-bg-input border border-border-subtle rounded-xl px-4 py-2.5 text-text-base font-mono focus:outline-none focus:border-accent-primary focus:ring-1 focus:ring-accent-primary transition-all"
                        value={constraints}
                        onChange={(e) => setConstraints(e.target.value)}
                        rows={4}
                        placeholder='["-1000 <= n <= 1000"]'
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                    <div className="form-group">
                      <label className="block text-sm font-medium text-text-base mb-1.5" htmlFor="starterCode">Starter Code (JSON map)</label>
                      <textarea
                        id="starterCode"
                        className="w-full bg-bg-input border border-border-subtle rounded-xl px-4 py-2.5 text-text-base font-mono focus:outline-none focus:border-accent-primary focus:ring-1 focus:ring-accent-primary transition-all"
                        value={starterCode}
                        onChange={(e) => setStarterCode(e.target.value)}
                        rows={6}
                        placeholder='{"javascript":"function solve(){}"}'
                      />
                    </div>

                    <div className="form-group">
                      <label className="block text-sm font-medium text-text-base mb-1.5" htmlFor="solutionCode">Solution Code (JSON map)</label>
                      <textarea
                        id="solutionCode"
                        className="w-full bg-bg-input border border-border-subtle rounded-xl px-4 py-2.5 text-text-base font-mono focus:outline-none focus:border-accent-primary focus:ring-1 focus:ring-accent-primary transition-all"
                        value={solutionCode}
                        onChange={(e) => setSolutionCode(e.target.value)}
                        rows={6}
                        placeholder='{"javascript":"function solve(){ return 1; }"}'
                      />
                    </div>
                  </div>
                </div>

                <div className="bg-bg-panel border border-border-muted rounded-2xl p-6 shadow-sm">
                  <div className="flex justify-between items-center mb-6">
                    <h2 className="text-lg font-semibold text-text-base">Test Cases</h2>
                    <button type="button" onClick={handleAddTestCase} className="text-sm font-medium text-accent-primary hover:text-accent-secondary bg-accent-primary/10 px-3 py-1.5 rounded-lg transition-colors flex items-center gap-1.5">
                      <Plus className="w-4 h-4" /> Add Case
                    </button>
                  </div>

                  <div className="space-y-4">
                    {testCases.map((tc, index) => (
                      <div key={index} className="bg-bg-base border border-border-subtle rounded-xl p-5 relative group">
                        <div className="flex justify-between items-center mb-4">
                          <h3 className="text-sm font-semibold text-text-muted">Test Case {index + 1}</h3>
                          {testCases.length > 1 && (
                            <button
                              type="button"
                              onClick={() => handleRemoveTestCase(index)}
                              className="text-xs text-rose-500 hover:text-rose-400 bg-rose-500/10 hover:bg-rose-500/20 px-2 py-1 rounded transition-colors"
                            >
                              Remove
                            </button>
                          )}
                        </div>
                        
                        <div className="space-y-4">
                          <div>
                            <label className="block text-xs font-medium text-text-muted mb-1.5">Inputs (JSON string)</label>
                            <textarea
                              className="w-full bg-bg-input border border-border-subtle rounded-lg px-3 py-2 text-sm text-text-base focus:outline-none focus:border-accent-primary font-mono transition-colors"
                              value={tc.inputs}
                              onChange={(e) => handleTestCaseChange(index, 'inputs', e.target.value)}
                              required
                              rows={2}
                              placeholder='e.g. [[2,7,11,15], 9]'
                            />
                          </div>
                          <div>
                            <label className="block text-xs font-medium text-text-muted mb-1.5">Expected Output (Raw string)</label>
                            <textarea
                              className="w-full bg-bg-input border border-border-subtle rounded-lg px-3 py-2 text-sm text-text-base focus:outline-none focus:border-accent-primary font-mono transition-colors"
                              value={tc.expected}
                              onChange={(e) => handleTestCaseChange(index, 'expected', e.target.value)}
                              required
                              rows={2}
                              placeholder='e.g. [0,1]'
                            />
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="flex justify-end pt-2">
                  <button type="submit" disabled={isSubmitting} className="bg-gradient-to-r from-accent-primary to-accent-secondary text-white font-semibold py-3 px-8 rounded-xl shadow-lg shadow-accent-primary/25 hover:shadow-accent-primary/40 transition-all hover:-translate-y-0.5 disabled:opacity-50 disabled:transform-none disabled:shadow-none">
                    {isSubmitting ? 'Saving...' : 'Save Problem to Database'}
                  </button>
                </div>
              </form>
            </div>
          ) : (
            selectedProblem && (
              <div className="view-problem-view animate-fade-in">
                <div className="mb-8">
                  <h1 className="text-3xl font-bold text-text-base">{selectedProblem.title}</h1>
                  <p className="text-text-muted mt-2 text-lg">Problem details from database</p>
                </div>

                <div className="bg-bg-panel border border-border-muted rounded-2xl p-8 shadow-sm">
                  <div className="grid grid-cols-2 gap-8">
                    <div>
                      <div className="text-sm text-text-muted mb-1">Problem Key</div>
                      <div className="font-mono text-text-base bg-bg-input px-3 py-1.5 rounded-lg inline-block border border-border-subtle">{selectedProblem.problem_key}</div>
                    </div>
                    <div>
                      <div className="text-sm text-text-muted mb-1">Target Function</div>
                      <div className="font-mono text-text-base bg-bg-input px-3 py-1.5 rounded-lg inline-block border border-border-subtle">{selectedProblem.target_function}</div>
                    </div>
                    <div>
                      <div className="text-sm text-text-muted mb-1">Database ID</div>
                      <div className="text-text-base font-medium">{selectedProblem.id}</div>
                    </div>
                    <div>
                      <div className="text-sm text-text-muted mb-1">Total Test Cases</div>
                      <div className="text-text-base font-medium flex items-center gap-2">
                        <span className="bg-accent-primary/10 text-accent-primary px-2 py-0.5 rounded-md font-bold">{selectedProblem.test_cases_count}</span>
                        cases
                      </div>
                    </div>
                  </div>
                  
                  {selectedProblem.description && (
                    <div className="mt-8">
                      <div className="text-sm text-text-muted mb-1">Description</div>
                      <p className="text-text-base text-sm whitespace-pre-wrap m-0">{selectedProblem.description}</p>
                    </div>
                  )}

                  {selectedProblem.status === 'draft' && (
                    <div className="mt-8 flex items-center gap-4 p-4 rounded-xl bg-amber-500/10 border border-amber-500/20">
                      <p className="text-sm text-amber-500 font-medium m-0 flex-1">This AI-generated problem is a draft and hidden from users. Review it, then publish.</p>
                      <button onClick={() => handlePublish(selectedProblem.id)} className="px-5 py-2 rounded-lg bg-accent-primary text-white font-semibold text-sm cursor-pointer">Publish</button>
                    </div>
                  )}

                  <div className="mt-12 flex justify-between items-center">
                    <div className="p-4 bg-amber-500/10 border border-amber-500/20 rounded-xl flex gap-3 text-amber-500 flex-1 mr-4">
                      <Code2 className="w-5 h-5 flex-shrink-0" />
                      <p className="text-sm font-medium">Viewing details only. Editing existing problems requires additional backend endpoints.</p>
                    </div>
                    <button
                      onClick={() => handleDeleteProblem(selectedProblem.id)}
                      className="px-6 py-3 bg-rose-500/10 text-rose-500 border border-rose-500/30 rounded-xl hover:bg-rose-500/20 transition-colors font-semibold shadow-sm"
                    >
                      Delete Problem
                    </button>
                  </div>
                </div>
              </div>
            )
          )}
          
        </div>
      </div>

    </div>
  );
};
