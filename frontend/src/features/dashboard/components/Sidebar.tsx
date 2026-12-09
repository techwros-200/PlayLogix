import { Code2, PanelLeft, Trophy, BarChart3, Bookmark, Settings, FileCode, LayoutDashboard, ListChecks, BookOpen } from 'lucide-react';
import { useState } from 'react';
import { NavLink, Link, useLocation } from 'react-router-dom';
import { useProfile } from '../../../hooks/useProfile';

interface SidebarProps {
  isOpen?: boolean;
  onClose?: () => void;
  onOpenSettings?: () => void;
}

export function Sidebar({ isOpen, onClose, onOpenSettings }: SidebarProps) {
  const location = useLocation();
  const [collapsed, setCollapsed] = useState(() => {
    try { return localStorage.getItem('playlogix-sidebar-collapsed') === '1'; } catch { return false; }
  });
  const toggleCollapsed = () => {
    setCollapsed((c) => {
      try { localStorage.setItem('playlogix-sidebar-collapsed', c ? '0' : '1'); } catch { /* ignore */ }
      return !c;
    });
  };
  const hide = collapsed ? 'md:hidden' : '';

  const navItems = [
    { icon: LayoutDashboard, label: 'Dashboard', path: '/dashboard' },
    { icon: Code2, label: 'Solve Problems', path: '/problems' },
    { icon: ListChecks, label: 'Lists', path: '/lists' },
    { icon: Trophy, label: 'Hackathon', path: '/hackathon' },
    { icon: BarChart3, label: 'Stats', path: '/stats' },
  ];

  const { profile } = useProfile();
  const bottomItems = [
    { icon: Bookmark, label: 'Saved', path: '/saved' },
    { icon: BookOpen, label: 'API Docs', path: '/api-docs' },
    { icon: Settings, label: 'Setting', onClick: onOpenSettings },
    ...(profile?.role === 'admin' ? [{ icon: Code2, label: 'Admin Panel', path: '/admin' }] : []),
  ];

  return (
    <>
      {}
      {isOpen && (
        <div 
          className="fixed inset-0 bg-black/50 z-40 md:hidden" 
          onClick={onClose}
        />
      )}
      <div className={`
        fixed md:static inset-y-0 left-0 z-50
        w-64 ${collapsed ? 'md:w-[72px]' : 'md:w-64'} h-screen bg-bg-panel border-r border-border-muted 
        flex flex-col text-text-muted font-sans flex-shrink-0 hide-scrollbar overflow-y-auto
        transform transition-all duration-300 ease-in-out
        ${isOpen ? 'translate-x-0' : '-translate-x-full md:translate-x-0'}
      `}>
      <div className={`p-6 flex items-center gap-3 shrink-0 ${collapsed ? 'md:justify-center md:px-0' : ''}`}>
        <button
          type="button"
          onClick={toggleCollapsed}
          aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          className="hidden md:block text-text-base cursor-pointer hover:text-accent-primary transition-colors"
        >
          <PanelLeft className="w-5 h-5" />
        </button>
        <Link to="/" title="PlayLogix home" className="flex items-center gap-2 cursor-pointer no-underline hover:opacity-80 transition-opacity">
          <img src="/logo.svg" alt="PlayLogix Logo" className="w-6 h-auto object-contain" />
          <span className={`${hide} text-text-base font-bold text-xl tracking-tight`}>PlayLogix</span>
        </Link>
      </div>

      <div className="flex-1 py-2 shrink-0">
        <div className="space-y-1">
          {navItems.map((item, idx) => (
            <div key={idx}>
              <NavLink
                to={item.path}
                title={item.label}
                className={() => {
                  const isActive = location.pathname === item.path;
                  return `flex items-center gap-3 px-6 ${collapsed ? 'md:justify-center md:px-0' : ''} py-3 text-sm font-medium transition-colors hover:text-text-base ${isActive ? 'text-accent-primary bg-bg-hover border-l-2 border-accent-primary' : ''}`;
                }}
              >
                <item.icon className={`w-5 h-5 ${location.pathname === item.path ? 'text-accent-primary' : ''}`} />
                <span className={hide}>{item.label}</span>
              </NavLink>
            </div>
          ))}
        </div>
        
        <div className={`mt-8 px-6 mb-2 ${hide}`}>
          <h3 className="text-xs font-semibold text-text-dim uppercase tracking-wider">Recent Problems</h3>
        </div>
        <div className={`space-y-1 pb-4 ${hide}`}>
          {(() => {
            let recent: { id: number, title: string }[] = [];
            try {
              const saved = localStorage.getItem('playlogix-recent-problems');
              if (saved) recent = JSON.parse(saved);
            } catch (e) {
               // ignore error
            }
            if (recent.length === 0) {
               return <div className="px-6 py-2 text-xs text-text-dim italic">No recent problems</div>;
            }
            return recent.map((prob) => (
              <NavLink
                key={prob.id}
                to={`/problem/${prob.id}`}
                className="flex items-center gap-3 px-6 py-2 text-[13px] text-text-muted hover:text-text-base hover:bg-bg-hover transition-colors truncate"
              >
                <FileCode className="w-4 h-4 shrink-0 text-text-dim" />
                <span className="truncate">{prob.title}</span>
              </NavLink>
            ));
          })()}
        </div>
      </div>

      <div className="p-4 space-y-1 border-t border-border-muted shrink-0 mt-auto">
        {bottomItems.map((item, idx) => {
          const cls = `${collapsed ? 'md:justify-center ' : ''}flex w-full items-center gap-3 px-2 py-3 text-sm font-medium transition-colors hover:text-text-base text-text-muted no-underline`;
          return item.path ? (
            <Link key={idx} to={item.path} title={item.label} className={cls}>
              <item.icon className="w-5 h-5" />
              <span className={hide}>{item.label}</span>
            </Link>
          ) : (
            <button key={idx} type="button" onClick={() => { onClose?.(); item.onClick?.(); }} title={item.label} className={`${cls} cursor-pointer`}>
              <item.icon className="w-5 h-5" />
              <span className={hide}>{item.label}</span>
            </button>
          );
        })}
      </div>
    </div>
    </>
  );
}
