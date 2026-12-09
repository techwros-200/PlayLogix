import { BrowserRouter, Routes, Route, Navigate, useLocation } from 'react-router-dom';
import { useEffect, useState } from 'react';
import { ThemeProvider } from './contexts/ThemeContext';
import { AuthProvider } from './contexts/AuthContext';
import { ProblemsProvider } from './contexts/ProblemsContext';
import { LandingPage } from './features/landing/LandingPage';
import { DashboardLayout } from './features/dashboard/DashboardLayout';
import { MainDashboardView } from './features/dashboard/MainDashboardView';
import { ProblemsView } from './features/dashboard/ProblemsView';
import { StatsView } from './features/dashboard/StatsView';
import { SavedView } from './features/dashboard/SavedView';
import { ListsView } from './features/dashboard/ListsView';
import { HackathonView } from './features/dashboard/HackathonView';
import { HackathonDetail } from './features/dashboard/HackathonDetail';
import { Workspace } from './features/workspace/Workspace';
import { AdminProblemsPage } from './features/admin/AdminProblemsPage';
import { AdminTokensPage } from './features/admin/AdminTokensPage';
import { AuthPage } from './features/auth/AuthPage';
import { RequireAuth } from './components/auth/RequireAuth';
import { AssessmentPage } from './features/assessment/AssessmentPage';
import { ApiDocsPage } from './features/docs/ApiDocsPage';

import './App.css';

export default function App() {
  return (
    <ThemeProvider>
      <BrowserRouter>
      <AuthProvider>
        <Routes>
          <Route path="/assessment/:id" element={<RequireAuth><AssessmentPage /></RequireAuth>} />
          <Route path="/auth" element={<AuthPage />} />
          <Route path="/api-docs" element={<ApiDocsPage />} />
          <Route path="/*" element={<ProblemsProvider><StandardRoutes /></ProblemsProvider>} />
        </Routes>
      </AuthProvider>
      </BrowserRouter>
    </ThemeProvider>
  );
}

function StandardRoutes() {
  const location = useLocation();
  const [activeAssessment, setActiveAssessment] = useState(() => {
    try { return localStorage.getItem('playlogix-active-assessment'); } catch { return null; }
  });

  useEffect(() => {
    const sync = () => {
      try { setActiveAssessment(localStorage.getItem('playlogix-active-assessment')); } catch { setActiveAssessment(null); }
    };
    window.addEventListener('storage', sync);
    window.addEventListener('playlogix-assessment-lock-change', sync);
    return () => {
      window.removeEventListener('storage', sync);
      window.removeEventListener('playlogix-assessment-lock-change', sync);
    };
  }, []);

  if (activeAssessment && location.pathname !== '/auth') {
    return <Navigate to={`/assessment/${encodeURIComponent(activeAssessment)}`} replace />;
  }

  return (
    <Routes>
      <Route path="/" element={<LandingPage />} />
      <Route element={<RequireAuth><DashboardLayout /></RequireAuth>}>
        <Route path="/dashboard" element={<MainDashboardView />} />
        <Route path="/problems" element={<ProblemsView />} />
        <Route path="/stats" element={<StatsView />} />
        <Route path="/saved" element={<SavedView />} />
        <Route path="/lists" element={<ListsView />} />
        <Route path="/hackathon" element={<HackathonView />} />
        <Route path="/hackathon/:id" element={<HackathonDetail />} />
      </Route>
      <Route path="/problem/:id" element={<RequireAuth><Workspace /></RequireAuth>} />
      <Route path="/admin" element={<RequireAuth><AdminProblemsPage /></RequireAuth>} />
      <Route path="/admin/tokens" element={<RequireAuth><AdminTokensPage /></RequireAuth>} />
    </Routes>
  );
}
