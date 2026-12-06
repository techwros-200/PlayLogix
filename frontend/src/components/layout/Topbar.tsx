import { useRef, useCallback } from 'react';
import gsap from 'gsap';
import { Link, useNavigate } from 'react-router-dom';
import {
  Play, RotateCcw, ChevronLeft, ChevronRight, CheckCircle2,
  Shuffle, List, Settings, Loader2, LayoutDashboard, Trophy,
} from 'lucide-react';
import { Button } from '../ui/Button';
import { IconButton } from '../ui/IconButton';
import { ThemePicker } from '../ui/ThemePicker';
import { AppleButton } from '../ui/AppleButton';
import { useNow } from '../../hooks/useNow';
import { formatDuration } from '../../lib/hackathonApi';

interface Props {
  loading: boolean;
  onRun: () => void;
  onReset: () => void;
  onSubmit: () => void;
  onPrev?: () => void;
  onNext?: () => void;
  onOpenProblemList?: () => void;
  /** Set when the problem is being solved as part of a hackathon. */
  contest?: { id: number; title: string; endsAt: number };
}

export function Topbar({ loading, onRun, onReset, onSubmit, onPrev, onNext, onOpenProblemList, contest }: Props) {
  const navigate = useNavigate();
  const now = useNow();
  const runBtnRef   = useRef<HTMLButtonElement>(null);

  const handleRun = useCallback(() => {
    if (loading || !runBtnRef.current) return;
    gsap.timeline()
      .to(runBtnRef.current, { scale: 0.88, duration: 0.1, ease: 'power2.in' })
      .to(runBtnRef.current, { scale: 1,    duration: 0.5, ease: 'elastic.out(1, 0.45)' });
    onRun();
  }, [loading, onRun]);

  return (
    <header
      className="h-11 shrink-0 flex items-center justify-between px-3 gap-2 border-b z-50"
      style={{
        background: 'linear-gradient(180deg, var(--topbar-bg-from) 0%, var(--topbar-bg-to) 100%)',
        borderColor: 'var(--topbar-border)',
      }}
    >
      <div className="flex items-center gap-2 flex-1">
        <Link to="/" className="flex items-center gap-1.5 cursor-pointer select-none no-underline">
          <img src="/logo.svg" alt="PlayLogix Logo" className="w-[18px] h-auto object-contain logo-glow" />
          <span className="font-bold text-[14px] tracking-tight gradient-text">PlayLogix</span>
        </Link>
        <div className="w-px h-4 bg-[var(--border-subtle)] mx-1.5" />
        <nav className="flex items-center gap-1.5">
          <AppleButton variant="glass" size="sm" icon={<LayoutDashboard />} iconPosition="start" onClick={() => navigate('/dashboard')}>
            <span className="hidden sm:inline">Dashboard</span>
          </AppleButton>
          {contest && (
            <Link
              to={`/hackathon/${contest.id}`}
              title="Back to the hackathon"
              className="flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[12.5px] font-semibold no-underline text-text-accent"
              style={{ backgroundColor: 'rgba(var(--accent-primary-rgb),0.12)' }}
            >
              <Trophy size={13} />
              <span className="hidden md:inline max-w-[160px] truncate">{contest.title}</span>
              <span className="tabular-nums">{contest.endsAt > now ? formatDuration(contest.endsAt - now) : 'Ended'}</span>
            </Link>
          )}
        </nav>
      </div>

      <div className="flex items-center gap-1">
        <IconButton title="Previous" onClick={onPrev} disabled={!onPrev}><ChevronLeft size={15} /></IconButton>
        <IconButton title="Next" onClick={onNext} disabled={!onNext}><ChevronRight size={15} /></IconButton>
        {onOpenProblemList && (
          <button
            onClick={onOpenProblemList}
            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border text-[12px] font-medium transition-all border-border-muted text-text-muted hover:border-border-accent hover:text-text-accent"
            style={{ background: 'var(--bg-input)' }}
            onMouseEnter={(e) => {
              e.currentTarget.style.backgroundColor = 'rgba(var(--accent-primary-rgb),0.08)';
            }}
            onMouseLeave={(e) => {
              e.currentTarget.style.backgroundColor = 'var(--bg-input)';
            }}
          >
            <List size={12} /><span className="hidden sm:inline">Problem List</span>
          </button>
        )}
        <div className="hidden sm:flex">
          <IconButton title="Random"><Shuffle size={13} /></IconButton>
        </div>
      </div>

      <div className="flex items-center gap-1.5 flex-1 justify-end">
        <IconButton onClick={onReset} title="Reset code"><RotateCcw size={13} /></IconButton>

        <button
          ref={runBtnRef}
          id="run-code-btn"
          onClick={handleRun}
          disabled={loading}
          className="flex items-center gap-1.5 px-2.5 sm:px-3.5 py-1.5 rounded-lg text-[12px] font-semibold text-white disabled:opacity-50 disabled:cursor-not-allowed btn-violet"
        >
          {loading ? <Loader2 size={12} className="spin" /> : <Play size={12} className="fill-current" />}
          <span className="hidden sm:inline">{loading ? 'Running…' : 'Run'}</span>
        </button>

        <Button id="submit-btn" variant="cyan" onClick={onSubmit} disabled={loading}>
          <CheckCircle2 size={12} /><span className="hidden sm:inline">Submit</span>
        </Button>

        <div className="w-px h-4 bg-[var(--border-subtle)] mx-1" />
        <div className="hidden sm:flex items-center gap-1.5">
          <ThemePicker />
          <IconButton><Settings size={14} /></IconButton>
        </div>

        <div
          className="w-7 h-7 rounded-full flex items-center justify-center text-white text-[11px] font-bold cursor-pointer select-none ml-1 shrink-0"
          style={{ background: 'linear-gradient(135deg, var(--avatar-from), var(--avatar-to))' }}
        >
          R
        </div>
      </div>
    </header>
  );
}
