import React from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { useAuth } from '../../contexts/AuthContext';
import { Loader } from '../ui/Loader';

export const RequireAuth: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { isAuthenticated, loading } = useAuth();
  const location = useLocation();

  // Wait for the saved session to be restored, otherwise a refresh would bounce to /auth.
  if (loading) return <Loader fullScreen label="Signing you in…" />;

  if (!isAuthenticated) {
    // Redirect to auth page but save the location they were trying to go to
    const returnTo = `${location.pathname}${location.search}${location.hash}`;
    return <Navigate to={`/auth?redirect=${encodeURIComponent(returnTo)}`} state={{ from: location }} replace />;
  }

  return <>{children}</>;
};
