import React, { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { AlertCircle, Eye, EyeOff } from 'lucide-react';
import { AppleButton } from '../../components/ui/AppleButton';
import { GlassCard } from '../../components/liquid-glass';
import { supabase } from '../../lib/supabase';
import { useAuth } from '../../contexts/AuthContext';
import { InteractiveBackground } from '../../components/ui/InteractiveBackground';

export const AuthPage: React.FC = () => {
  const { isAuthenticated } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const requestedRedirect = new URLSearchParams(location.search).get('redirect');
  const isPasswordRecovery = new URLSearchParams(location.search).get('mode') === 'reset-password';
  const safeAssessmentRedirect = requestedRedirect?.startsWith('/assessment/') && !requestedRedirect.startsWith('//')
    ? requestedRedirect
    : null;
  const priorLocation = (location.state as { from?: { pathname?: string; search?: string; hash?: string } } | null)?.from;
  const returnTo = safeAssessmentRedirect
    ?? (priorLocation ? `${priorLocation.pathname ?? '/'}${priorLocation.search ?? ''}${priorLocation.hash ?? ''}` : '/dashboard');

  const [isLogin, setIsLogin] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [isResetRequest, setIsResetRequest] = useState(false);
  const [firstName, setFirstName] = useState('');
  const [surname, setSurname] = useState('');
  const [photoFile, setPhotoFile] = useState<File | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const compressImage = (file: File): Promise<string> => {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.readAsDataURL(file);
      reader.onload = (event) => {
        const img = new Image();
        img.src = event.target?.result as string;
        img.onload = () => {
          const canvas = document.createElement('canvas');
          const ctx = canvas.getContext('2d');
          const MAX_WIDTH = 400;
          const MAX_HEIGHT = 400;
          let width = img.width;
          let height = img.height;

          if (width > height) {
            if (width > MAX_WIDTH) {
              height *= MAX_WIDTH / width;
              width = MAX_WIDTH;
            }
          } else {
            if (height > MAX_HEIGHT) {
              width *= MAX_HEIGHT / height;
              height = MAX_HEIGHT;
            }
          }
          canvas.width = width;
          canvas.height = height;
          ctx?.drawImage(img, 0, 0, width, height);
          resolve(canvas.toDataURL('image/jpeg', 0.7)); // reduce quality for optimized storage
        };
      };
      reader.onerror = err => reject(err);
    });
  };

  const dataURLToBlob = (dataUrl: string) => {
    const arr = dataUrl.split(',');
    const mime = arr[0].match(/:(.*?);/)![1];
    const bstr = atob(arr[1]);
    let n = bstr.length;
    const u8arr = new Uint8Array(n);
    while (n--) {
      u8arr[n] = bstr.charCodeAt(n);
    }
    return new Blob([u8arr], { type: mime });
  };

  useEffect(() => {
    if (isAuthenticated && !isPasswordRecovery) {
      navigate(returnTo, { replace: true });
    }
  }, [isAuthenticated, isPasswordRecovery, returnTo, navigate]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);

    try {
      if (isPasswordRecovery) {
        if (password !== confirmPassword) throw new Error('Passwords do not match.');
        const { error: updateError } = await supabase.auth.updateUser({ password });
        if (updateError) throw updateError;
        setPassword('');
        setConfirmPassword('');
        setSuccessMsg('Your password has been reset. You can now continue to PlayLogix.');
      } else if (isResetRequest) {
        const { error: resetError } = await supabase.auth.resetPasswordForEmail(email, {
          redirectTo: `${window.location.origin}/auth?mode=reset-password&redirect=${encodeURIComponent(returnTo)}`,
        });
        if (resetError) throw resetError;
        setSuccessMsg('If an account exists for that email, a password reset link has been sent.');
      } else if (isLogin) {
        const { error: signInError } = await supabase.auth.signInWithPassword({
          email,
          password,
        });
        if (signInError) throw signInError;
      } else {
        let finalPhotoUrl = '';
        if (photoFile) {
          try {
            const compressedDataUrl = await compressImage(photoFile);
            const blob = dataURLToBlob(compressedDataUrl);
            const fileName = `${Date.now()}_${photoFile.name}`;
            
            const { error: uploadError } = await supabase.storage
              .from('avatars')
              .upload(fileName, blob, { contentType: 'image/jpeg' });
              
            if (uploadError) throw uploadError;
            
            const { data: publicUrlData } = supabase.storage
              .from('avatars')
              .getPublicUrl(fileName);
              
            finalPhotoUrl = publicUrlData.publicUrl;
          } catch (uploadErr) {
            console.error("Failed to upload photo", uploadErr);
            throw new Error("Failed to upload profile photo. Make sure the 'avatars' bucket exists and is public.");
          }
        }

        const { data, error: signUpError } = await supabase.auth.signUp({
          email,
          password,
          options: {
            // Send the confirmation link back to the site the user signed up on (not the Supabase project's
            // default Site URL, which is localhost). This origin must be in Supabase's Redirect URLs list.
            emailRedirectTo: `${window.location.origin}/auth?redirect=${encodeURIComponent(returnTo)}`,
            data: {
              full_name: `${firstName} ${surname}`.trim(),
              photo_url: finalPhotoUrl
            }
          }
        });

        if (signUpError) throw signUpError;

        if (!data.session) {
          setSuccessMsg("Account created! Please check your email to verify your account.");
        }
      }
    } catch (err: unknown) {
      const error = err as Error;
      setError(error.message || 'An error occurred during authentication.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="relative w-full h-screen bg-black overflow-hidden flex items-center justify-center font-sans text-white">
      
      <InteractiveBackground />

      {/* Sleek Dark Auth Card */}
      <GlassCard live tint={0.55} className="z-10 relative w-full max-w-md px-10 py-12 flex flex-col items-center">
        
        <div className="mb-8 text-center w-full">
          <Link to="/" aria-label="PlayLogix home" className="w-16 h-16 mx-auto mb-5 rounded-2xl bg-gradient-to-br from-orange-400/20 to-orange-900/20 flex items-center justify-center border border-orange-500/30 shadow-inner">
            <img src="/logo.svg" className="w-10 h-10 object-contain" alt="PlayLogix Logo" />
          </Link>
          <h1 className="text-3xl font-black tracking-tight mb-2 text-white">
            Play<span className="text-orange-400">Logix</span>
          </h1>
          <p className="text-sm text-zinc-400 font-medium">
            {isPasswordRecovery ? 'Choose a new password' : isResetRequest ? 'Reset your password by email' : isLogin ? 'Sign in to the Workspace' : 'Create your Hackathon Account'}
          </p>
        </div>

        <div className="w-full">
          <form onSubmit={handleSubmit} className="flex flex-col gap-4">
            
            {error && (
              <div className="bg-red-500/10 border border-red-500/20 text-red-400 text-sm p-3 rounded-xl flex items-start gap-2.5">
                <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
                <p>{error}</p>
              </div>
            )}

            {successMsg && (
              <div className="bg-emerald-500/10 border border-emerald-500/20 text-emerald-400 text-sm p-3 rounded-xl flex items-start gap-2.5">
                <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
                <div>
                  <p>{successMsg}</p>
                  {isPasswordRecovery && <button type="button" onClick={() => navigate(returnTo, { replace: true })} className="mt-2 font-semibold text-emerald-300 hover:text-emerald-200">Continue to PlayLogix</button>}
                </div>
              </div>
            )}

            {!isLogin && !isResetRequest && !isPasswordRecovery && (
              <>
                <div className="flex gap-3">
                  <div className="flex flex-col gap-1.5 flex-1">
                    <label className="text-sm font-medium text-zinc-400 ml-1">First Name</label>
                    <input 
                      type="text" 
                      value={firstName}
                      onChange={(e) => setFirstName(e.target.value)}
                      className="w-full bg-[#18181b] border border-[#27272a] focus:border-orange-400 focus:ring-1 focus:ring-orange-400 outline-none rounded-xl px-4 py-3 text-white transition-all placeholder:text-zinc-600"
                      placeholder="John"
                      required={!isLogin}
                    />
                  </div>
                  <div className="flex flex-col gap-1.5 flex-1">
                    <label className="text-sm font-medium text-zinc-400 ml-1">Surname</label>
                    <input 
                      type="text" 
                      value={surname}
                      onChange={(e) => setSurname(e.target.value)}
                      className="w-full bg-[#18181b] border border-[#27272a] focus:border-orange-400 focus:ring-1 focus:ring-orange-400 outline-none rounded-xl px-4 py-3 text-white transition-all placeholder:text-zinc-600"
                      placeholder="Doe"
                      required={!isLogin}
                    />
                  </div>
                </div>
                
                <div className="flex flex-col gap-1.5">
                  <label className="text-sm font-medium text-zinc-400 ml-1">Profile Photo</label>
                  <input 
                    type="file" 
                    accept="image/*"
                    onChange={(e) => setPhotoFile(e.target.files?.[0] || null)}
                    className="w-full bg-[#18181b] border border-[#27272a] focus:border-orange-400 focus:ring-1 focus:ring-orange-400 outline-none rounded-xl px-4 py-2.5 text-white transition-all file:mr-4 file:py-1.5 file:px-4 file:rounded-lg file:border-0 file:text-sm file:font-semibold file:bg-orange-400/10 file:text-orange-400 hover:file:bg-orange-400/20"
                  />
                </div>
              </>
            )}

            {!isPasswordRecovery && <div className="flex flex-col gap-1.5">
              <label className="text-sm font-medium text-zinc-400 ml-1">Email Address</label>
              <input 
                type="email" 
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full bg-[#18181b] border border-[#27272a] focus:border-orange-400 focus:ring-1 focus:ring-orange-400 outline-none rounded-xl px-4 py-3 text-white transition-all placeholder:text-zinc-600"
                placeholder="you@example.com"
                required
              />
            </div>}

            {!isResetRequest && <>
              <div className="flex flex-col gap-1.5">
                <label htmlFor="auth-password" className="text-sm font-medium text-zinc-400 ml-1">{isPasswordRecovery ? 'New password' : 'Password'}</label>
                <div className="relative">
                  <input
                    id="auth-password"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete={isPasswordRecovery || !isLogin ? 'new-password' : 'current-password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="w-full bg-[#18181b] border border-[#27272a] focus:border-orange-400 focus:ring-1 focus:ring-orange-400 outline-none rounded-xl px-4 py-3 pr-12 text-white transition-all placeholder:text-zinc-600"
                    placeholder="••••••••"
                    required
                  />
                  <button type="button" onClick={() => setShowPassword((visible) => !visible)} aria-label={showPassword ? 'Hide password' : 'Show password'} aria-pressed={showPassword} className="absolute inset-y-0 right-0 flex items-center px-4 text-zinc-400 hover:text-white">
                    {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                  </button>
                </div>
              </div>

              {isPasswordRecovery && <div className="flex flex-col gap-1.5">
                <label htmlFor="auth-confirm-password" className="text-sm font-medium text-zinc-400 ml-1">Confirm new password</label>
                <div className="relative">
                  <input
                    id="auth-confirm-password"
                    type={showConfirmPassword ? 'text' : 'password'}
                    autoComplete="new-password"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    className="w-full bg-[#18181b] border border-[#27272a] focus:border-orange-400 focus:ring-1 focus:ring-orange-400 outline-none rounded-xl px-4 py-3 pr-12 text-white transition-all placeholder:text-zinc-600"
                    placeholder="••••••••"
                    required
                  />
                  <button type="button" onClick={() => setShowConfirmPassword((visible) => !visible)} aria-label={showConfirmPassword ? 'Hide confirm password' : 'Show confirm password'} aria-pressed={showConfirmPassword} className="absolute inset-y-0 right-0 flex items-center px-4 text-zinc-400 hover:text-white">
                    {showConfirmPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                  </button>
                </div>
              </div>}
            </>}

            <AppleButton
              type="submit"
              size="lg"
              disabled={loading}
              className="mt-2 w-full"
            >
              {loading ? 'Processing...' : isPasswordRecovery ? 'Update Password' : isResetRequest ? 'Send Reset Link' : isLogin ? 'Sign In' : 'Create Account'}
            </AppleButton>
          </form>

          {!isPasswordRecovery && <div className="mt-6 text-center text-sm text-zinc-500">
            {isResetRequest ? 'Remember your password?' : isLogin ? "Don't have an account?" : 'Already have an account?'}
            <button
              type="button"
              onClick={() => {
                setIsResetRequest(false);
                setIsLogin(isResetRequest || !isLogin);
                setError(null);
                setSuccessMsg(null);
              }}
              className="ml-2 text-orange-400 hover:text-orange-300 font-semibold transition-colors"
            >
              {isResetRequest || !isLogin ? 'Log in' : 'Sign up'}
            </button>
            {isLogin && !isResetRequest && <button type="button" onClick={() => { setIsResetRequest(true); setError(null); setSuccessMsg(null); }} className="mt-3 block w-full font-semibold text-orange-400 hover:text-orange-300">Forgot password?</button>}
          </div>}
        </div>

      </GlassCard>
    </div>
  );
};
